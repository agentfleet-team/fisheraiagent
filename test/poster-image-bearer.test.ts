import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { test } from 'node:test';
import { createAuth, createOidcClient } from '../src/auth.js';
import { createDiscordApi, deliverToTenant, MAX_ATTACHMENT_BYTES } from '../src/discord/deliver.js';
import { approvedCopyHash, type Provider } from '../src/poster/contract.js';
import { IMAGE_READY_LINE, IMAGE_WORKING_LINE } from '../src/poster/imagejobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { readQr } from '../src/poster/qrcheck.js';
import { createPosterService } from '../src/poster/service.js';
import { fakeImageProviderFetch, fakeProviderFetch, type FakeImageCall } from './fakes-poster.js';
import { cookiePair, FakeOidcProvider, freePort } from './fakes.js';
import { TEST_PICTURE_B64 } from './poster-image-helpers.js';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/poster/${name}`, import.meta.url), 'utf8');
const GOOD = fixture('draft-good.json');
const BRIEF = fixture('brief.txt').trim();
const BRAND_A = fixture('brand.txt');
const BRAND_B = 'Riverbend Tools forges garden shears in river steel.';
const TOKEN_A = 'test-image-tenant-a-token';
const TOKEN_B = 'test-image-tenant-b-token';
const KEY_A = 'SEED-IMAGE-TENANT-A-GEMINI-key';
const KEY_B = 'SEED-IMAGE-TENANT-B-GEMINI-key';
const DELIVER_TOKEN = 'test-image-deliverer-token';
const JOIN_LINK = 'https://line.example.test/join/northpine';
const GUILD = '1111111111111111111';
const OTHER_GUILD = '9999999999999999999';
const CHAN = '2222222222222222222';
const THREAD = '3333333333333333333';
const OUTSIDE = '4444444444444444444';
const ORPHAN = '5555555555555555555';
const FOREIGN = '6666666666666666666';
const MODELS: Record<Provider, string> = { gemini: 'gem-model', openai: 'oai-model', xai: 'xai-model' };
const sha256 = (token: string): string => createHash('sha256').update(token).digest('hex');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const HOUR_MS = 60 * 60 * 1000;

interface DiscordPost {
  channelId: string;
  content: string;
  file?: { name: string; type: string; bytes: Buffer };
}

// Answers like Discord: a bot token, mentions disabled, a message of 1 to
// 2000 code points, an upload under 10 MiB (else 413), and an unknown channel
// as 404 with code 10003. The upload is read with arrayBuffer, so a byte
// change in transit is visible.
class FakeDiscord {
  readonly posts: DiscordPost[] = [];
  readonly channels = new Map<string, { id: string; guild_id?: string; parent_id?: string; type?: number }>();
  forceStatus?: number;

  readonly fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (!/^Bot \S/.test(headers.authorization ?? '')) return new Response('unauthorized', { status: 401 });
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = new URL(url).pathname;
    const postMatch = /^\/api\/v10\/channels\/([^/]+)\/messages$/.exec(path);
    if (postMatch) {
      if (method !== 'POST') return new Response('method not allowed', { status: 405 });
      if (this.forceStatus !== undefined) return new Response('forced', { status: this.forceStatus });
      const form = init?.body instanceof FormData ? init.body : undefined;
      const raw = form?.get('payload_json');
      if (typeof raw !== 'string') return new Response('payload_json required', { status: 400 });
      const payload = JSON.parse(raw) as { content?: string; allowed_mentions?: { parse?: string[] } };
      const mentions = payload.allowed_mentions?.parse;
      if (!Array.isArray(mentions) || mentions.length !== 0) return new Response('mentions must be disabled', { status: 400 });
      if ([...(payload.content ?? '')].length > 2000) return new Response('content too long', { status: 400 });
      const upload = form?.get('files[0]');
      if ((payload.content ?? '') === '' && !(upload instanceof File)) return new Response('empty message', { status: 400 });
      let file: DiscordPost['file'];
      if (upload instanceof File) {
        if (upload.size > MAX_ATTACHMENT_BYTES) return new Response('too large', { status: 413 });
        file = { name: upload.name, type: upload.type, bytes: Buffer.from(await upload.arrayBuffer()) };
      }
      this.posts.push({ channelId: decodeURIComponent(postMatch[1] ?? ''), content: payload.content ?? '', ...(file === undefined ? {} : { file }) });
      return new Response(JSON.stringify({ id: `discord-msg-${this.posts.length}` }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const chanMatch = /^\/api\/v10\/channels\/([^/]+)$/.exec(path);
    if (chanMatch) {
      const channel = this.channels.get(decodeURIComponent(chanMatch[1] ?? ''));
      return channel === undefined
        ? new Response(JSON.stringify({ code: 10003, message: 'Unknown Channel' }), { status: 404, headers: { 'content-type': 'application/json' } })
        : new Response(JSON.stringify(channel), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  };
}

interface Harness {
  base: string;
  logs: string[];
  discord: FakeDiscord;
  textCalls: number;
  imageCalls: FakeImageCall[];
  keyEnv: NodeJS.Dict<string>;
  clock: { now: number };
  hold: { release: () => void } | undefined;
  holdImages: () => void;
  holdCopy: () => () => void;
  failCopy: () => void;
  invited: Set<string>;
  oidc: FakeOidcProvider;
  close: () => Promise<void>;
}

interface Options {
  joinLink?: string | undefined;
}

async function startHarness(options: Options = {}): Promise<Harness> {
  const oidc = new FakeOidcProvider();
  await oidc.start();
  const port = await freePort();
  const logs: string[] = [];
  const imageCalls: FakeImageCall[] = [];
  const discord = new FakeDiscord();
  discord.channels.set(CHAN, { id: CHAN, guild_id: GUILD, type: 0 });
  discord.channels.set(THREAD, { id: THREAD, guild_id: GUILD, parent_id: CHAN, type: 11 });
  discord.channels.set(OUTSIDE, { id: OUTSIDE, guild_id: GUILD, parent_id: '7777777777777777777', type: 11 });
  discord.channels.set(ORPHAN, { id: ORPHAN, guild_id: GUILD, type: 11 });
  discord.channels.set(FOREIGN, { id: FOREIGN, guild_id: OTHER_GUILD, parent_id: CHAN, type: 11 });
  const stamp = randomUUID().replace(/-/g, '').slice(0, 12);
  const envA = `POSTER_IMG_TEST_A_GEMINI_${stamp}`;
  const envB = `POSTER_IMG_TEST_B_GEMINI_${stamp}`;
  const envDeliver = `POSTER_IMG_TEST_A_DELIVER_${stamp}`;
  process.env[envDeliver] = DELIVER_TOKEN;
  const keyEnv: NodeJS.Dict<string> = { [envA]: KEY_A, [envB]: KEY_B };
  const state: { textCalls: number; gate?: { open: Promise<void>; release: () => void }; textGate?: Promise<void>; failText?: boolean } = { textCalls: 0 };
  const invited = new Set(['alice@example.com']);
  const clock = { now: Date.now() };
  const auth = createAuth({
    client: createOidcClient({
      clientId: oidc.clientId,
      clientSecret: oidc.clientSecret,
      issuer: oidc.issuer,
      redirectUri: `http://127.0.0.1:${port}/auth/callback`,
    }),
    sessionSecret: 'test-session-secret-0123456789',
  });
  const profile = (story: string, extra: Record<string, unknown> = {}) => ({
    provider: 'gemini',
    brand_profile: { name: 'Fixture Studio', story, ...extra },
  });
  const tenantsJson = JSON.stringify({
    tenants: [
      {
        id: 'northpine',
        discord_guild_id: GUILD,
        discord_channel_ids: [CHAN],
        caller: { token_sha256: sha256(TOKEN_A) },
        gemini_key_env: envA,
        discord_delivery: { token_env: envDeliver },
        poster: profile(BRAND_A, options.joinLink === undefined ? {} : { join_link: options.joinLink }),
      },
      {
        id: 'riverbend',
        discord_guild_id: GUILD,
        discord_channel_ids: [CHAN],
        caller: { token_sha256: sha256(TOKEN_B) },
        gemini_key_env: envB,
        poster: profile(BRAND_B),
      },
    ],
  });
  const server: Server = createPosterService({
    auth,
    invited: () => invited,
    models: MODELS,
    imageModels: MODELS,
    tenantsJson,
    env: keyEnv,
    now: () => clock.now,
    discord: (token) => createDiscordApi({ token, fetchImpl: discord.fetchImpl }),
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: MODELS[provider],
        fetchImpl: (async (input, init) => {
          state.textCalls += 1;
          await state.textGate;
          return fakeProviderFetch(
            { provider, apiKey, texts: [GOOD], calls: [], ...(state.failText === true ? { failWriterStatuses: [500, 500, 500, 500, 500, 500] } : {}) },
            MODELS[provider],
          )(input, init);
        }) as typeof fetch,
      }),
    imageModelFactory: (provider, apiKey) => {
      const fake = fakeImageProviderFetch({ provider, apiKey, images: [TEST_PICTURE_B64], calls: imageCalls }, MODELS[provider]);
      return createImageModel({
        provider,
        apiKey,
        model: MODELS[provider],
        fetchImpl: (async (input, init) => {
          await state.gate?.open;
          return fake(input, init);
        }) as typeof fetch,
      });
    },
    // The vision node is never reached: no photo carries a contents description.
    visionModelFactory: () => async () => {
      assert.fail('the vision model must not be called');
    },
    logSink: (line) => logs.push(line),
    commit: 'test-commit',
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const harness: Harness = {
    base: `http://127.0.0.1:${port}`,
    logs,
    discord,
    get textCalls() {
      return state.textCalls;
    },
    imageCalls,
    keyEnv,
    clock,
    hold: undefined,
    holdImages: () => {
      let release!: () => void;
      const open = new Promise<void>((resolve) => {
        release = resolve;
      });
      state.gate = { open, release };
      harness.hold = { release };
    },
    holdCopy: () => {
      let release!: () => void;
      state.textGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
    failCopy: () => {
      state.failText = true;
    },
    invited,
    oidc,
    close: async () => {
      state.gate?.release();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await oidc.stop();
      delete process.env[envDeliver];
    },
  };
  return harness;
}

async function sessionFor(h: Harness, email: string): Promise<string> {
  h.oidc.email = email;
  const login = await fetch(`${h.base}/auth/login`, { redirect: 'manual' });
  const loginCookie = login.headers.get('set-cookie') ?? '';
  const authorize = await fetch(login.headers.get('location') ?? '', { redirect: 'manual' });
  const callback = await fetch(authorize.headers.get('location') ?? '', { redirect: 'manual', headers: { cookie: cookiePair(loginCookie) } });
  const cookie = callback.headers.getSetCookie().find((c) => c.startsWith('af_session='));
  assert.ok(cookie);
  return cookiePair(cookie);
}

async function call(h: Harness, method: string, path: string, opts: { token?: string | null; body?: unknown; headers?: Record<string, string> } = {}): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { ...(opts.body === undefined ? {} : { 'content-type': 'application/json' }), ...opts.headers };
  if (opts.token !== null) headers.authorization = `Bearer ${opts.token ?? TOKEN_A}`;
  const res = await fetch(`${h.base}${path}`, { method, headers, ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }) });
  return { status: res.status, body: await res.json() };
}

async function poll(h: Harness, kind: 'copy' | 'image', id: string, token = TOKEN_A): Promise<any> {
  for (let i = 0; i < 1500; i++) {
    const res = await call(h, 'GET', `/v1/${kind}-jobs/${id}`, { token });
    if (res.status !== 200) return { http: res.status, ...res.body };
    if (res.body.status === 'done' || res.body.status === 'failed') return res.body;
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.fail('job did not finish in time');
}

async function doneCopy(h: Harness, token = TOKEN_A): Promise<{ id: string; versions: any[] }> {
  const submitted = await call(h, 'POST', '/v1/copy-jobs', { token, body: { brief: BRIEF } });
  assert.equal(submitted.status, 202);
  const job = await poll(h, 'copy', submitted.body.job_id, token);
  assert.equal(job.status, 'done');
  return { id: submitted.body.job_id, versions: job.result.versions };
}

const postImage = (h: Harness, body: unknown, opts: { token?: string | null; headers?: Record<string, string> } = {}) =>
  call(h, 'POST', '/v1/image-jobs', { body, ...opts });

const NEEDLES = [BRIEF, BRAND_A, BRAND_B, TOKEN_A, TOKEN_B, KEY_A, KEY_B, DELIVER_TOKEN];
const leakHits = (lines: string[], needles: string[]): string[] => lines.filter((line) => needles.some((n) => line.includes(n)));

function writeReview(name: string, posts: DiscordPost[]): void {
  const dir = process.env.POSTER_REVIEW_MEDIA?.trim();
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const cards = posts
    .map((p) => {
      const img = p.file?.type === 'image/png' ? `<img alt="${p.file.name}" style="max-width:360px;display:block;margin-top:8px" src="data:image/png;base64,${p.file.bytes.toString('base64')}">` : '';
      return `<article class="msg"><div class="meta">#${p.channelId}</div><p>${p.content.replace(/[&<>]/g, '')}</p>${p.file === undefined ? '' : `<div class="file">${p.file.name} · ${p.file.bytes.length} bytes</div>`}${img}</article>`;
    })
    .join('');
  writeFileSync(
    `${dir}/${name}.html`,
    `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#313338;color:#dbdee1;font:16px system-ui}header{padding:16px 24px;background:#2b2d31}.msg{margin:16px 24px;padding:12px 16px;background:#2b2d31;border-radius:8px}.meta{color:#949ba4;font-size:12px}.file{color:#00a8fc}</style></head><body><header><strong>Fake Discord</strong> · ${name}</header>${cards}</body></html>`,
  );
}

test('fake Discord rejects what Discord rejects: no auth, empty message, 10 MiB upload, unknown channel', async () => {
  const discord = new FakeDiscord();
  discord.channels.set(CHAN, { id: CHAN, guild_id: GUILD, type: 0 });
  const url = `https://discord.com/api/v10/channels/${CHAN}/messages`;
  const form = (content: string, file?: Uint8Array): FormData => {
    const f = new FormData();
    f.set('payload_json', JSON.stringify({ content, allowed_mentions: { parse: [] } }));
    if (file !== undefined) f.set('files[0]', new Blob([file], { type: 'image/png' }), 'poster.png');
    return f;
  };
  const auth = { authorization: `Bot ${DELIVER_TOKEN}` };
  assert.equal((await discord.fetchImpl(url, { method: 'POST', body: form('hi') })).status, 401);
  assert.equal((await discord.fetchImpl(url, { method: 'POST', headers: auth, body: form('') })).status, 400);
  assert.equal((await discord.fetchImpl(url, { method: 'POST', headers: auth, body: form('hi', new Uint8Array(MAX_ATTACHMENT_BYTES + 1)) })).status, 413);
  assert.equal((await discord.fetchImpl(url, { method: 'POST', headers: auth, body: form('hi', new Uint8Array(MAX_ATTACHMENT_BYTES)) })).status, 200);
  const missing = await discord.fetchImpl('https://discord.com/api/v10/channels/123', { headers: auth });
  assert.equal(missing.status, 404);
  assert.equal(((await missing.json()) as { code: number }).code, 10003);
  // The fake keeps the bytes: a UTF-8 round trip would change them.
  const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00, 0x80]);
  await discord.fetchImpl(url, { method: 'POST', headers: auth, body: form('hi', bytes) });
  assert.ok(discord.posts.at(-1)?.file?.bytes.equals(Buffer.from(bytes)));
});

test('leak scan first proves it can fail: a seeded brief, brand, token and key are caught', () => {
  const seeded = JSON.stringify({ event: 'leaked', brief: BRIEF, brand: BRAND_A, token: TOKEN_A, key: KEY_A, deliver: DELIVER_TOKEN });
  assert.ok(leakHits([seeded], NEEDLES).length > 0);
  for (const needle of NEEDLES) assert.ok(leakHits([`x ${needle} y`], NEEDLES).length > 0, needle);
});

test('A1: a bearer image job posts the working line, then the poster bytes; the GET view has no picture', async () => {
  const h = await startHarness();
  try {
    const copy = await doneCopy(h);
    h.discord.posts.length = 0;
    const submitted = await postImage(h, { copy_job_id: copy.id, deliver_to: THREAD });
    assert.equal(submitted.status, 202);
    const job = await poll(h, 'image', submitted.body.job_id);
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    assert.equal(job.delivery.status, 'sent');
    assert.equal('picture' in job.result, false);
    assert.equal(typeof job.result.png, 'string');
    assert.equal(h.discord.posts.length, 2);
    assert.deepEqual(h.discord.posts.map((p) => p.channelId), [THREAD, THREAD]);
    assert.equal(h.discord.posts[0]?.content, IMAGE_WORKING_LINE);
    assert.equal(h.discord.posts[0]?.file, undefined);
    assert.equal(h.discord.posts[1]?.content, IMAGE_READY_LINE);
    const file = h.discord.posts[1]?.file;
    assert.equal(file?.name, 'poster.png');
    assert.equal(file?.type, 'image/png');
    const png = Buffer.from(job.result.png, 'base64');
    assert.ok(png.subarray(0, 8).equals(PNG_MAGIC));
    assert.ok(file?.bytes.equals(png), 'the uploaded bytes differ from result.png');
    writeReview('A1-poster-in-thread', h.discord.posts);
    assert.deepEqual(leakHits(h.logs, NEEDLES), []);
  } finally {
    await h.close();
  }
});

test('A2: the version named is the version drawn; it matches the cookie route with that version', async () => {
  const h = await startHarness();
  try {
    const copy = await doneCopy(h);
    assert.equal(copy.versions.length, 3);
    const run = async (version?: number): Promise<Buffer> => {
      const submitted = await postImage(h, { copy_job_id: copy.id, ...(version === undefined ? {} : { version }) });
      assert.equal(submitted.status, 202);
      const job = await poll(h, 'image', submitted.body.job_id);
      assert.equal(job.status, 'done');
      return Buffer.from(job.result.png, 'base64');
    };
    const first = await run();
    const explicitFirst = await run(1);
    const third = await run(3);
    assert.ok(first.equals(explicitFirst), 'no version means version 1');
    assert.ok(!first.equals(third), 'version 3 drew the same poster as version 1');
    const v = copy.versions[2];
    const approved = { headline: v.headline, sub: v.sub, body: v.body, selling_points: v.selling_points, cta: v.cta };
    const cookie = await sessionFor(h, 'alice@example.com');
    const cookieRes = await fetch(`${h.base}/v1/image-jobs`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-gemini-key': KEY_A },
      body: JSON.stringify({ copy: approved, approved_hash: approvedCopyHash(approved), brand_text: BRAND_A, provider: 'gemini', brand_profile: { name: 'Fixture Studio', story: BRAND_A } }),
    });
    assert.equal(cookieRes.status, 202);
    const id = ((await cookieRes.json()) as { job_id: string }).job_id;
    let cookieJob: any;
    for (let i = 0; i < 1500; i++) {
      cookieJob = await (await fetch(`${h.base}/v1/image-jobs/${id}`, { headers: { cookie } })).json();
      if (cookieJob.status === 'done' || cookieJob.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(cookieJob.status, 'done');
    assert.ok(Buffer.from(cookieJob.result.png, 'base64').equals(third), 'the bearer poster differs from the cookie poster of version 3');
    assert.equal('delivery' in cookieJob, false, 'the cookie view gains no delivery field');
  } finally {
    await h.close();
  }
});

test('A3: version 0, above versions.length or 1.5 is 400 with no job, no post, no model call', async () => {
  const h = await startHarness();
  try {
    const copy = await doneCopy(h);
    h.discord.posts.length = 0;
    const calls = h.imageCalls.length;
    for (const version of [0, 4, 1.5, -1, '2']) {
      const res = await postImage(h, { copy_job_id: copy.id, version, deliver_to: THREAD });
      assert.equal(res.status, 400, `version ${String(version)}`);
      assert.equal(res.body.error.code, 'invalid_request');
    }
    assert.equal(h.discord.posts.length, 0);
    assert.equal(h.imageCalls.length, calls);
    assert.equal(h.logs.filter((l) => l.includes('job_submitted')).length, 1, 'only the copy job exists');
  } finally {
    await h.close();
  }
});

test('A4: unknown, expired and foreign copy job ids give the same 404 not_found body; no job', async () => {
  const h = await startHarness();
  try {
    const own = await doneCopy(h);
    const foreign = await doneCopy(h, TOKEN_B);
    const bodies: unknown[] = [];
    const unknown = await postImage(h, { copy_job_id: randomUUID() });
    const other = await postImage(h, { copy_job_id: foreign.id });
    assert.equal(unknown.status, 404);
    assert.equal(other.status, 404);
    bodies.push(unknown.body, other.body);
    h.clock.now += HOUR_MS + 1000;
    const expired = await postImage(h, { copy_job_id: own.id });
    assert.equal(expired.status, 404);
    bodies.push(expired.body);
    for (const b of bodies) assert.deepEqual(b, unknown.body);
    assert.equal(unknown.body.error.code, 'not_found');
    assert.equal(h.logs.filter((l) => l.includes('job_submitted')).length, 2, 'two copy jobs, no image job');
    assert.equal(h.imageCalls.length, 0);
  } finally {
    await h.close();
  }
});

test('A5: a running copy job is 409 copy_not_ready; a failed copy job is 409 copy_failed; no job', async () => {
  const h = await startHarness();
  try {
    const release = h.holdCopy();
    const submitted = await call(h, 'POST', '/v1/copy-jobs', { body: { brief: BRIEF } });
    assert.equal(submitted.status, 202);
    const running = await postImage(h, { copy_job_id: submitted.body.job_id });
    assert.equal(running.status, 409);
    assert.equal(running.body.error.code, 'copy_not_ready');
    release();
    assert.equal((await poll(h, 'copy', submitted.body.job_id)).status, 'done');
    h.failCopy();
    const bad = await call(h, 'POST', '/v1/copy-jobs', { body: { brief: BRIEF } });
    const badJob = await poll(h, 'copy', bad.body.job_id);
    assert.equal(badJob.status, 'failed');
    const failed = await postImage(h, { copy_job_id: bad.body.job_id });
    assert.equal(failed.status, 409);
    assert.equal(failed.body.error.code, 'copy_failed');
    assert.equal(h.imageCalls.length, 0);
    assert.equal(h.logs.filter((l) => l.includes('job_submitted')).length, 2, 'two copy jobs, no image job');
  } finally {
    await h.close();
  }
});

test('A6: an unknown bearer is 403 tenant_forbidden; any provider key header is 400; no model call', async () => {
  const h = await startHarness();
  try {
    const copy = await doneCopy(h);
    const unknown = await postImage(h, { copy_job_id: copy.id }, { token: 'unknown-token' });
    assert.equal(unknown.status, 403);
    assert.equal(unknown.body.error.code, 'tenant_forbidden');
    const done = await postImage(h, { copy_job_id: copy.id });
    const job = await poll(h, 'image', done.body.job_id);
    const before = h.imageCalls.length;
    for (const name of ['x-gemini-key', 'x-openai-key', 'x-xai-key']) {
      const post = await postImage(h, { copy_job_id: copy.id }, { headers: { [name]: KEY_A } });
      const get = await call(h, 'GET', `/v1/image-jobs/${job.job_id}`, { headers: { [name]: KEY_A } });
      assert.deepEqual([post.status, get.status], [400, 400], name);
    }
    const noAuth = await call(h, 'GET', `/v1/image-jobs/${job.job_id}`, { token: 'unknown-token' });
    assert.equal(noAuth.status, 403);
    assert.equal(h.imageCalls.length, before);
  } finally {
    await h.close();
  }
});

test('A6b: another tenant cannot read an image job by id', async () => {
  const h = await startHarness();
  try {
    const copy = await doneCopy(h);
    const done = await postImage(h, { copy_job_id: copy.id });
    await poll(h, 'image', done.body.job_id);
    const other = await call(h, 'GET', `/v1/image-jobs/${done.body.job_id}`, { token: TOKEN_B });
    assert.equal(other.status, 404);
  } finally {
    await h.close();
  }
});

test('A7: a body that carries copy, approved_hash, brand_text, logo, photos, join_link or brand_profile is 400', async () => {
  const h = await startHarness();
  try {
    const copy = await doneCopy(h);
    const extras: Record<string, unknown> = {
      copy: { headline: 'x' },
      approved_hash: 'a'.repeat(64),
      brand_text: 'Own brand text',
      logo: { mime_type: 'image/png', data: 'AAAA' },
      photos: [],
      join_link: 'https://evil.example.test/',
      brand_profile: { name: 'Other' },
      provider: 'openai',
    };
    const calls = h.imageCalls.length;
    for (const [key, value] of Object.entries(extras)) {
      const res = await postImage(h, { copy_job_id: copy.id, [key]: value });
      assert.equal(res.status, 400, key);
      assert.equal(res.body.error.code, 'invalid_request', key);
    }
    for (const body of [{}, { copy_job_id: 'not-a-uuid' }, { copy_job_id: copy.id, deliver_to: '12' }, { copy_job_id: copy.id, template: 'nope' }, { copy_job_id: copy.id, format: 'nope' }]) {
      assert.equal((await postImage(h, body)).status, 400, JSON.stringify(body));
    }
    assert.equal(h.imageCalls.length, calls);
  } finally {
    await h.close();
  }
});

test('A8: a tenant without a gemini key value gets 400 missing_key and no model call', async () => {
  const h = await startHarness();
  try {
    const copy = await doneCopy(h);
    for (const name of Object.keys(h.keyEnv)) delete h.keyEnv[name];
    const res = await postImage(h, { copy_job_id: copy.id });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'missing_key');
    assert.equal(h.imageCalls.length, 0);
  } finally {
    await h.close();
  }
});

test('A9: a target outside the tenant guild or with an unlisted parent is refused; the PNG stays in the GET result', async () => {
  const h = await startHarness();
  try {
    const copy = await doneCopy(h);
    for (const target of [FOREIGN, OUTSIDE, ORPHAN, '8888888888888888888']) {
      h.discord.posts.length = 0;
      const submitted = await postImage(h, { copy_job_id: copy.id, deliver_to: target });
      assert.equal(submitted.status, 202, target);
      const job = await poll(h, 'image', submitted.body.job_id);
      assert.equal(job.status, 'done', target);
      assert.equal(job.delivery.status, 'refused', target);
      assert.equal(h.discord.posts.length, 0, target);
      assert.ok(Buffer.from(job.result.png, 'base64').subarray(0, 8).equals(PNG_MAGIC));
    }
    writeReview('A9-refused-no-post', h.discord.posts);
    const none = await postImage(h, { copy_job_id: copy.id });
    const noneJob = await poll(h, 'image', none.body.job_id);
    assert.equal(noneJob.delivery.status, 'none');
    assert.equal(h.discord.posts.length, 0);
  } finally {
    await h.close();
  }
});

test('A10: a QR template needs the tenant join link; with one the QR in result.png decodes to it', async () => {
  const without = await startHarness();
  try {
    const copy = await doneCopy(without);
    const calls = without.imageCalls.length;
    const res = await postImage(without, { copy_job_id: copy.id, template: 'split-panel-join-qr' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'join_link_required');
    assert.equal(without.imageCalls.length, calls);
    assert.equal(without.logs.filter((l) => l.includes('job_submitted')).length, 1);
  } finally {
    await without.close();
  }
  const withLink = await startHarness({ joinLink: JOIN_LINK });
  try {
    const copy = await doneCopy(withLink);
    const submitted = await postImage(withLink, { copy_job_id: copy.id, template: 'split-panel-join-qr' });
    assert.equal(submitted.status, 202);
    const job = await poll(withLink, 'image', submitted.body.job_id);
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    assert.ok(!job.result.gaps.includes('join_link'));
    assert.deepEqual(await readQr(Buffer.from(job.result.png, 'base64')), [JOIN_LINK]);
  } finally {
    await withLink.close();
  }
});

test('A11: a Discord 413, and a PNG above 10 MiB, end with the image job done and a fixed delivery failure code', async () => {
  const h = await startHarness();
  try {
    const copy = await doneCopy(h);
    h.discord.forceStatus = 413;
    const submitted = await postImage(h, { copy_job_id: copy.id, deliver_to: THREAD });
    const job = await poll(h, 'image', submitted.body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(job.delivery.status, 'failed');
    assert.equal(job.delivery.code, 'attachment_too_large');
    assert.ok(job.result.png.length > 0);
    h.discord.forceStatus = 500;
    const second = await poll(h, 'image', (await postImage(h, { copy_job_id: copy.id, deliver_to: THREAD })).body.job_id);
    assert.equal(second.status, 'done');
    assert.equal(second.delivery.status, 'failed');
    assert.equal(second.delivery.code, 'delivery_failed');
  } finally {
    await h.close();
  }
  // The size gate runs before the post: a 10 MiB + 1 B attachment never reaches Discord.
  const discord = new FakeDiscord();
  discord.channels.set(THREAD, { id: THREAD, guild_id: GUILD, parent_id: CHAN, type: 11 });
  const envName = `POSTER_IMG_SIZE_${randomUUID().replace(/-/g, '').slice(0, 8)}`;
  process.env[envName] = DELIVER_TOKEN;
  try {
    const tenant = { discord_guild_id: GUILD, discord_channel_ids: [CHAN], discord_delivery: { token_env: envName } };
    const deps = { discord: (token: string) => createDiscordApi({ token, fetchImpl: discord.fetchImpl }) };
    const big = await deliverToTenant(tenant, THREAD, { content: 'x', attachment: { name: 'poster.png', data: new Uint8Array(MAX_ATTACHMENT_BYTES + 1), mimeType: 'image/png' } }, deps);
    assert.deepEqual(big, { status: 'failed', code: 'attachment_too_large' });
    assert.equal(discord.posts.length, 0);
    const edge = await deliverToTenant(tenant, THREAD, { content: 'x', attachment: { name: 'poster.png', data: new Uint8Array(MAX_ATTACHMENT_BYTES), mimeType: 'image/png' } }, deps);
    assert.equal(edge.status, 'sent');
  } finally {
    delete process.env[envName];
  }
});

test('A12: the third concurrent bearer image job of a tenant gets 429 too_many_jobs', async () => {
  const h = await startHarness();
  try {
    const copy = await doneCopy(h);
    h.holdImages();
    const first = await postImage(h, { copy_job_id: copy.id });
    const second = await postImage(h, { copy_job_id: copy.id });
    const third = await postImage(h, { copy_job_id: copy.id });
    assert.deepEqual([first.status, second.status, third.status], [202, 202, 429]);
    assert.equal(third.body.error.code, 'too_many_jobs');
    h.hold?.release();
    assert.equal((await poll(h, 'image', first.body.job_id)).status, 'done');
    assert.equal((await poll(h, 'image', second.body.job_id)).status, 'done');
  } finally {
    await h.close();
  }
});

test('A14: logs, GET views and posts hold no token, key, brief or brand text', async () => {
  const h = await startHarness({ joinLink: JOIN_LINK });
  try {
    const copy = await doneCopy(h);
    h.discord.posts.length = 0;
    const submitted = await postImage(h, { copy_job_id: copy.id, deliver_to: THREAD, template: 'split-panel-join-qr' });
    const job = await poll(h, 'image', submitted.body.job_id);
    assert.equal(job.status, 'done');
    const failed = await poll(h, 'image', (await postImage(h, { copy_job_id: copy.id, deliver_to: OUTSIDE })).body.job_id);
    const rows = [
      ...h.logs,
      JSON.stringify({ ...job, result: { ...job.result, png: '' } }),
      JSON.stringify({ ...failed, result: { ...failed.result, png: '' } }),
      ...h.discord.posts.map((p) => p.content),
      ...h.discord.posts.map((p) => p.file?.name ?? ''),
    ];
    assert.deepEqual(leakHits(rows, NEEDLES), []);
    assert.ok(rows.length > 4);
  } finally {
    await h.close();
  }
});
