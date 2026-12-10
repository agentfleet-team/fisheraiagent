import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { test } from 'node:test';
import { createAuth, createOidcClient } from '../src/auth.js';
import { createDiscordApi } from '../src/discord/deliver.js';
import { COPY_WORKING_LINE, copyFailedLine } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { createPosterService } from '../src/poster/service.js';
import { loadTenantsFile, parseTenantsJson } from '../src/poster/tenants.js';
import { fakeImageProviderFetch, fakeProviderFetch, type FakeCall } from './fakes-poster.js';
import { cookiePair, FakeOidcProvider, freePort } from './fakes.js';
import { TEST_PICTURE_B64 } from './poster-image-helpers.js';
import type { Provider } from '../src/poster/contract.js';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/poster/${name}`, import.meta.url), 'utf8');
const GOOD = fixture('draft-good.json');
const BRIEF = fixture('brief.txt').trim();
const BRAND_A = fixture('brand.txt');
const BRAND_B = 'Riverbend Tools forges garden shears in river steel.';
const TOKEN_A = 'test-poster-tenant-a-token';
const TOKEN_B = 'test-poster-tenant-b-token';
const KEY_A = 'SEED-TENANT-A-GEMINI-key';
const KEY_B = 'SEED-TENANT-B-GEMINI-key';
const SHARED_KEY = 'SEED-SHARED-GEMINI-key';
const DELIVER_TOKEN = 'test-poster-deliverer-token';
const GUILD = '1111111111111111111';
const CHAN = '2222222222222222222';
const THREAD = '3333333333333333333';
const OUTSIDE = '4444444444444444444';
const MODELS: Record<Provider, string> = { gemini: 'gem-model', openai: 'oai-model', xai: 'xai-model' };
const SHARED_KEY_NAME = 'GEMINI_API_KEY';
const sha256 = (token: string): string => createHash('sha256').update(token).digest('hex');

interface DiscordPost {
  channelId: string;
  payload: { content?: string; allowed_mentions?: { parse?: string[] } };
  file?: { name: string; data: string; type: string };
  at: number;
}

class FakeDiscord {
  readonly posts: DiscordPost[] = [];
  readonly channels = new Map<string, { id: string; guild_id?: string; parent_id?: string; type?: number }>();
  failPost?: number;

  readonly fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = init?.headers;
    const authorization =
      headers instanceof Headers
        ? headers.get('authorization')
        : ((headers ?? {}) as Record<string, string>).authorization;
    if (typeof authorization !== 'string' || !/^Bot \S/.test(authorization)) {
      return new Response('unauthorized', { status: 401 });
    }
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = new URL(url).pathname;
    const postMatch = /^\/api\/v10\/channels\/([^/]+)\/messages$/.exec(path);
    if (postMatch) {
      if (method !== 'POST') return new Response('method not allowed', { status: 405 });
      if (this.failPost !== undefined) return new Response('server error', { status: this.failPost });
      const form = init?.body instanceof FormData ? init.body : undefined;
      const raw = form?.get('payload_json');
      if (typeof raw !== 'string') return new Response('payload_json required', { status: 400 });
      let payload: DiscordPost['payload'];
      try {
        payload = JSON.parse(raw);
      } catch {
        return new Response('invalid payload_json', { status: 400 });
      }
      const mentions = payload.allowed_mentions?.parse;
      if (!Array.isArray(mentions) || mentions.length !== 0) {
        return new Response('mentions must be disabled', { status: 400 });
      }
      if ([...(payload.content ?? '')].length > 2000) {
        return new Response('content must be 2000 or fewer in length', { status: 400 });
      }
      const upload = form?.get('files[0]');
      if ((payload.content ?? '') === '' && !(upload instanceof File)) {
        return new Response('cannot send an empty message', { status: 400 });
      }
      const file =
        upload instanceof File
          ? { name: upload.name, data: await upload.text(), type: upload.type }
          : undefined;
      this.posts.push({
        channelId: decodeURIComponent(postMatch[1]),
        payload,
        file,
        at: Date.now(),
      });
      return new Response(JSON.stringify({ id: `discord-msg-${this.posts.length}` }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    const chanMatch = /^\/api\/v10\/channels\/([^/]+)$/.exec(path);
    if (chanMatch) {
      if (method !== 'GET') return new Response('method not allowed', { status: 405 });
      const channel = this.channels.get(decodeURIComponent(chanMatch[1]));
      return channel === undefined
        ? new Response('not found', { status: 404 })
        : new Response(JSON.stringify(channel), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  };
}

function tenantDoc(
  posterB: unknown,
  env: { keyA: string; keyB: string; deliver: string },
  posterA: unknown = { provider: 'gemini', brand_profile: { name: 'Northpine Studio', story: BRAND_A } },
): string {
  return JSON.stringify({
    tenants: [
      {
        id: 'northpine',
        discord_guild_id: GUILD,
        discord_channel_ids: [CHAN],
        caller: { token_sha256: sha256(TOKEN_A) },
        gemini_key_env: env.keyA,
        discord_delivery: { token_env: env.deliver },
        poster: posterA,
      },
      {
        id: 'riverbend',
        discord_guild_id: GUILD,
        discord_channel_ids: [CHAN],
        caller: { token_sha256: sha256(TOKEN_B) },
        gemini_key_env: env.keyB,
        poster: posterB,
      },
    ],
  });
}

function leakHits(lines: string[], needles: string[]): string[] {
  return lines.filter((line) => needles.some((n) => line.includes(n)));
}

function discordViewHtml(title: string, posts: DiscordPost[]): string {
  const cards = posts
    .map((p) => {
      const file = p.file === undefined ? '' : `<div class="file">${escapeHtml(p.file.name)}</div><pre>${escapeHtml(p.file.data)}</pre>`;
      return `<article class="msg"><div class="meta">#${escapeHtml(p.channelId)}</div><p>${escapeHtml(p.payload.content ?? '')}</p>${file}</article>`;
    })
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
body{margin:0;background:#313338;color:#dbdee1;font:16px/1.4 ui-sans-serif,system-ui}
header{padding:16px 24px;background:#2b2d31;border-bottom:1px solid #1e1f22}
.msg{margin:16px 24px;padding:12px 16px;background:#2b2d31;border-radius:8px}
.meta{color:#949ba4;font-size:12px}
.file{margin-top:8px;color:#00a8fc}
pre{white-space:pre-wrap;background:#1e1f22;padding:8px;border-radius:4px}
</style></head><body><header><strong>Fake Discord</strong> · ${escapeHtml(title)}</header>${cards}</body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

interface Harness {
  base: string;
  logs: string[];
  calls: FakeCall[];
  discord: FakeDiscord;
  usedKeys: string[];
  texts: string[];
  env: { keyA: string; keyB: string; deliver: string; shared: string };
  envReads: string[];
  keyEnv: NodeJS.Dict<string>;
  holdReplyRepair: () => { entered: () => boolean; release: () => void };
  failWriterStatuses?: (number | undefined)[];
  invited: Set<string>;
  oidc: FakeOidcProvider;
  close: () => Promise<void>;
}

async function startHarness(
  posterB: unknown = { provider: 'gemini', brand_profile: { story: BRAND_B } },
  posterA?: unknown,
): Promise<Harness> {
  const oidc = new FakeOidcProvider();
  await oidc.start();
  const port = await freePort();
  const logs: string[] = [];
  const calls: FakeCall[] = [];
  const discord = new FakeDiscord();
  discord.channels.set(CHAN, { id: CHAN, guild_id: GUILD, type: 0 });
  discord.channels.set(THREAD, { id: THREAD, guild_id: GUILD, parent_id: CHAN, type: 11 });
  discord.channels.set(OUTSIDE, { id: OUTSIDE, guild_id: GUILD, type: 0 });
  const stamp = randomUUID().replace(/-/g, '').slice(0, 12);
  const env = {
    keyA: `POSTER_TEST_TENANT_A_GEMINI_${stamp}`,
    keyB: `POSTER_TEST_TENANT_B_GEMINI_${stamp}`,
    deliver: `POSTER_TEST_TENANT_A_DELIVER_${stamp}`,
    shared: SHARED_KEY_NAME,
  };
  process.env[env.keyA] = KEY_A;
  process.env[env.keyB] = KEY_B;
  process.env[env.deliver] = DELIVER_TOKEN;
  const envReads: string[] = [];
  const keyEnv: NodeJS.Dict<string> = {
    [env.keyA]: KEY_A,
    [env.keyB]: KEY_B,
    [env.shared]: SHARED_KEY,
  };
  const envLookup = new Proxy(keyEnv, {
    get(target, prop, receiver) {
      if (typeof prop === 'string') envReads.push(prop);
      return Reflect.get(target, prop, receiver);
    },
  });
  const usedKeys: string[] = [];
  const invited = new Set(['alice@example.com']);
  const texts = [GOOD];
  const harnessState: { failWriterStatuses?: (number | undefined)[]; gate?: { entered: boolean; open: Promise<void> } } = {};
  const auth = createAuth({
    client: createOidcClient({
      clientId: oidc.clientId,
      clientSecret: oidc.clientSecret,
      issuer: oidc.issuer,
      redirectUri: `http://127.0.0.1:${port}/auth/callback`,
    }),
    sessionSecret: 'test-session-secret-0123456789',
  });
  const tenantsJson = tenantDoc(posterB, env, posterA);
  const server: Server = createPosterService({
    auth,
    invited: () => invited,
    models: MODELS,
    imageModels: MODELS,
    tenantsJson,
    env: envLookup,
    discord: (token) => createDiscordApi({ token, fetchImpl: discord.fetchImpl }),
    modelFactory: (provider, apiKey) => {
      usedKeys.push(apiKey);
      const fake = fakeProviderFetch(
        {
          provider,
          apiKey: KEY_A,
          texts,
          calls,
          ...(harnessState.failWriterStatuses === undefined ? {} : { failWriterStatuses: harnessState.failWriterStatuses }),
        },
        MODELS[provider],
      );
      const gated: typeof fetch = async (input, init) => {
        const gate = harnessState.gate;
        if (gate !== undefined && typeof init?.body === 'string' && init.body.includes('<reply>')) {
          gate.entered = true;
          await gate.open;
        }
        return fake(input, init);
      };
      return createCopyModel({ provider, apiKey, model: MODELS[provider], fetchImpl: gated });
    },
    imageModelFactory: (provider, apiKey) =>
      createImageModel({
        provider,
        apiKey,
        model: MODELS[provider],
        fetchImpl: fakeImageProviderFetch({ provider, apiKey: KEY_A, images: [TEST_PICTURE_B64], calls: [] }, MODELS[provider]),
      }),
    logSink: (line) => logs.push(line),
    commit: 'test-commit',
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    base: `http://127.0.0.1:${port}`,
    logs,
    calls,
    discord,
    usedKeys,
    texts,
    env,
    envReads,
    keyEnv: envLookup,
    holdReplyRepair: () => {
      let release!: () => void;
      const open = new Promise<void>((resolve) => {
        release = resolve;
      });
      const gate = { entered: false, open };
      harnessState.gate = gate;
      return { entered: () => gate.entered, release };
    },
    invited,
    oidc,
    get failWriterStatuses() {
      return harnessState.failWriterStatuses;
    },
    set failWriterStatuses(value) {
      harnessState.failWriterStatuses = value;
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await oidc.stop();
      delete process.env[env.keyA];
      delete process.env[env.keyB];
      delete process.env[env.deliver];
      assert.deepEqual(leakHits(logs, NEEDLES), [], 'a harness log line holds a seeded value');
    },
  };
}

async function sessionFor(h: Harness, email: string): Promise<string> {
  h.oidc.email = email;
  const login = await fetch(`${h.base}/auth/login`, { redirect: 'manual' });
  const loginCookie = login.headers.get('set-cookie') ?? '';
  const authorize = await fetch(login.headers.get('location') ?? '', { redirect: 'manual' });
  const callback = await fetch(authorize.headers.get('location') ?? '', {
    redirect: 'manual',
    headers: { cookie: cookiePair(loginCookie) },
  });
  const cookie = callback.headers.getSetCookie().find((c) => c.startsWith('af_session='));
  assert.ok(cookie);
  return cookiePair(cookie);
}

async function postBearer(
  h: Harness,
  opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${opts.token ?? TOKEN_A}`,
    ...opts.headers,
  };
  const res = await fetch(`${h.base}/v1/copy-jobs`, {
    method: 'POST',
    headers,
    body: JSON.stringify(opts.body ?? { brief: BRIEF, deliver_to: THREAD }),
  });
  return { status: res.status, body: await res.json() };
}

async function pollBearer(h: Harness, id: string, token = TOKEN_A): Promise<any> {
  for (let i = 0; i < 800; i++) {
    const res = await fetch(`${h.base}/v1/copy-jobs/${id}`, { headers: { authorization: `Bearer ${token}` } });
    const body: any = await res.json();
    if (res.status !== 200) return { http: res.status, ...body };
    if (body.status === 'done' || body.status === 'failed') return body;
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.fail('job did not finish in time');
}

const NEEDLES = [BRIEF, BRAND_A, BRAND_B, TOKEN_A, TOKEN_B, KEY_A, KEY_B, SHARED_KEY, DELIVER_TOKEN];

test('fake Discord rejects an empty message, a missing auth header, and mentions not disabled', async () => {
  const discord = new FakeDiscord();
  discord.channels.set(CHAN, { id: CHAN, guild_id: GUILD, type: 0 });
  const url = `https://discord.com/api/v10/channels/${CHAN}/messages`;
  const empty = await discord.fetchImpl(url, {
    method: 'POST',
    headers: { authorization: `Bot ${DELIVER_TOKEN}` },
    body: (() => {
      const form = new FormData();
      form.set('payload_json', JSON.stringify({ content: '', allowed_mentions: { parse: [] } }));
      return form;
    })(),
  });
  assert.equal(empty.status, 400);
  const noAuth = await discord.fetchImpl(url, {
    method: 'POST',
    body: (() => {
      const form = new FormData();
      form.set('payload_json', JSON.stringify({ content: 'hi', allowed_mentions: { parse: [] } }));
      return form;
    })(),
  });
  assert.equal(noAuth.status, 401);
  const mentions = await discord.fetchImpl(url, {
    method: 'POST',
    headers: { authorization: `Bot ${DELIVER_TOKEN}` },
    body: (() => {
      const form = new FormData();
      form.set('payload_json', JSON.stringify({ content: 'hi', allowed_mentions: { parse: ['users'] } }));
      return form;
    })(),
  });
  assert.equal(mentions.status, 400);
});

test('fake Discord enforces the 2000 code point message limit at its boundary', async () => {
  const discord = new FakeDiscord();
  discord.channels.set(CHAN, { id: CHAN, guild_id: GUILD, type: 0 });
  const url = `https://discord.com/api/v10/channels/${CHAN}/messages`;
  const send = async (content: string): Promise<number> => {
    const form = new FormData();
    form.set('payload_json', JSON.stringify({ content, allowed_mentions: { parse: [] } }));
    return (await discord.fetchImpl(url, { method: 'POST', headers: { authorization: `Bot ${DELIVER_TOKEN}` }, body: form })).status;
  };
  assert.equal(await send('x'.repeat(2000)), 200);
  assert.equal(await send('x'.repeat(2001)), 400);
  assert.equal(await send('\u{1F600}'.repeat(2000)), 200);
  assert.equal(await send('\u{1F600}'.repeat(2001)), 400);
});

test('log scan first proves it can fail: a seeded brief, brand and token are caught', () => {
  const seeded = JSON.stringify({ event: 'leaked', brief: BRIEF, brand: BRAND_A, token: TOKEN_A });
  assert.ok(leakHits([seeded], NEEDLES).length > 0);
});

test('1: good bearer + deliver_to posts working line then summary with copy.md', async () => {
  const h = await startHarness();
  try {
    const submitted = await postBearer(h);
    assert.equal(submitted.status, 202);
    assert.equal(typeof submitted.body.job_id, 'string');
    const job = await pollBearer(h, submitted.body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(job.delivery.status, 'sent');
    assert.equal(h.discord.posts.length, 2);
    assert.deepEqual(h.discord.posts.map((p) => p.channelId), [THREAD, THREAD]);
    assert.equal(h.discord.posts[0]?.payload.content, COPY_WORKING_LINE);
    assert.ok((h.discord.posts[0]?.at ?? 0) <= (h.discord.posts[1]?.at ?? 0));
    const versions: Array<{ headline: string; cta: string }> = job.result.versions;
    assert.equal(versions.length, 3);
    assert.equal(
      h.discord.posts[1]?.payload.content,
      versions.map((v, i) => `${i + 1}. ${v.headline} — ${v.cta}`).join('\n'),
    );
    assert.equal(h.discord.posts[1]?.file?.name, 'copy.md');
    const md = h.discord.posts[1]?.file?.data ?? '';
    assert.ok(md.includes('A mug made slowly'));
    assert.equal((md.match(/^## /gm) ?? []).length, 3);
    assert.ok(h.usedKeys.length > 0 && h.usedKeys.every((k) => k === KEY_A));
    writeReview('case-1', h.discord.posts);
  } finally {
    await h.close();
  }
});

test('2: unknown bearer is 403 tenant_forbidden, no job, no post', async () => {
  const h = await startHarness();
  try {
    const submitted = await postBearer(h, { token: 'unknown-token' });
    assert.equal(submitted.status, 403);
    assert.equal(submitted.body.error.code, 'tenant_forbidden');
    assert.equal(h.discord.posts.length, 0);
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

test('3: bearer plus any provider key header is 400 on POST and GET and makes no model call', async () => {
  const h = await startHarness();
  try {
    const job = await pollBearer(h, (await postBearer(h)).body.job_id);
    assert.equal(job.status, 'done');
    const before = h.calls.length;
    const posts = h.discord.posts.length;
    const observed: number[][] = [];
    for (const name of ['x-gemini-key', 'x-openai-key', 'x-xai-key']) {
      const headers = { [name]: KEY_A };
      const post = await postBearer(h, { headers });
      const get = await fetch(`${h.base}/v1/copy-jobs/${job.job_id}`, {
        headers: { authorization: `Bearer ${TOKEN_A}`, ...headers },
      });
      observed.push([post.status, get.status]);
    }
    assert.deepEqual(observed, [[400, 400], [400, 400], [400, 400]]);
    assert.equal(h.calls.length, before);
    assert.equal(h.discord.posts.length, posts);
  } finally {
    await h.close();
  }
});

test('4: a bad poster block disables only that tenant; others and cookie members keep working', async () => {
  const badBlocks: unknown[] = [
    { provider: 'openai', brand_profile: { story: BRAND_B } },
    { provider: 'gemini' },
  ];
  for (const posterB of badBlocks) {
    const h = await startHarness(posterB);
    try {
      parseTenantsJson(tenantDoc(posterB, h.env), 'test');
      const denied = await postBearer(h, { token: TOKEN_B, body: { brief: BRIEF, deliver_to: THREAD } });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.error.code, 'tenant_forbidden');
      const ok = await postBearer(h);
      assert.equal(ok.status, 202);
      const job = await pollBearer(h, ok.body.job_id);
      assert.equal(job.status, 'done');
      assert.equal(job.delivery.status, 'sent');
      const cookie = await sessionFor(h, 'alice@example.com');
      const member = await fetch(`${h.base}/v1/copy-jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie, 'x-gemini-key': KEY_A },
        body: JSON.stringify({ brief: BRIEF, brand_text: BRAND_A, provider: 'gemini' }),
      });
      assert.equal(member.status, 202);
      const memberBody: any = await member.json();
      let final: any;
      for (let i = 0; i < 800; i++) {
        const res = await fetch(`${h.base}/v1/copy-jobs/${memberBody.job_id}`, { headers: { cookie } });
        final = await res.json();
        if (final.status === 'done' || final.status === 'failed') break;
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(final.status, 'done');
    } finally {
      await h.close();
    }
  }
});

test('5: a target outside the tenant channels is refused, nothing posted, copy still returns', async () => {
  const h = await startHarness();
  try {
    const submitted = await postBearer(h, { body: { brief: BRIEF, deliver_to: OUTSIDE } });
    assert.equal(submitted.status, 202);
    const job = await pollBearer(h, submitted.body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(job.delivery.status, 'refused');
    assert.ok(job.result.versions.length >= 1);
    assert.equal(h.discord.posts.length, 0);
  } finally {
    await h.close();
  }
});

test('6: no deliver_to returns copy, posts nothing, delivery none', async () => {
  const h = await startHarness();
  try {
    const submitted = await postBearer(h, { body: { brief: BRIEF } });
    assert.equal(submitted.status, 202);
    const job = await pollBearer(h, submitted.body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(job.delivery.status, 'none');
    assert.ok(job.result.versions.length >= 1);
    assert.equal(h.discord.posts.length, 0);
  } finally {
    await h.close();
  }
});

test('7: working line first; no summary is posted until the reply settles', async () => {
  const h = await startHarness();
  try {
    const badReply = 'As an AI I cannot taste the tea.';
    h.texts.splice(0, h.texts.length, JSON.stringify({ ...JSON.parse(GOOD), reply: badReply }), JSON.stringify({ reply: badReply }));
    const hold = h.holdReplyRepair();
    const submitted = await postBearer(h);
    assert.equal(submitted.status, 202);
    for (let i = 0; i < 800 && !hold.entered(); i++) await new Promise((r) => setTimeout(r, 15));
    assert.ok(hold.entered(), 'the reply repair call was never made');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(h.discord.posts.map((p) => p.payload.content), [COPY_WORKING_LINE]);
    const pending = await fetch(`${h.base}/v1/copy-jobs/${submitted.body.job_id}`, { headers: { authorization: `Bearer ${TOKEN_A}` } });
    const pendingBody = (await pending.json()) as any;
    assert.notEqual(pendingBody.status, 'done', 'a bearer job waits for its reply and delivery receipt');
    hold.release();
    const job = await pollBearer(h, submitted.body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(job.result.versions.length, 3);
    assert.equal(job.delivery.status, 'sent');
    assert.equal(job.delivery.message_id, 'discord-msg-2', 'the first done reply carries the summary receipt');
    const later = await fetch(`${h.base}/v1/copy-jobs/${submitted.body.job_id}`, { headers: { authorization: `Bearer ${TOKEN_A}` } });
    const laterBody = (await later.json()) as any;
    assert.equal(laterBody.status, 'done');
    assert.deepEqual([job.result.reply, job.delivery], [laterBody.result.reply, laterBody.delivery]);
    assert.equal(h.discord.posts.length, 2);
    assert.equal(h.discord.posts[0]?.payload.content, COPY_WORKING_LINE);
    assert.equal(h.discord.posts[1]?.file?.name, 'copy.md');
  } finally {
    await h.close();
  }
});

test('8: a long copy is bounded to 2000 code points; copy.md holds all three versions', async () => {
  const h = await startHarness();
  try {
    const long = JSON.parse(GOOD) as { versions: Array<{ headline: string; cta: string }> };
    const padH = BRAND_A.replace(/\s+/g, ' ').trim().slice(0, 120);
    const padC = 'Orders ship from the studio.';
    for (const v of long.versions) {
      v.headline = padH;
      v.cta = padC;
    }
    h.texts.splice(0, h.texts.length, JSON.stringify(long));
    const submitted = await postBearer(h);
    const job = await pollBearer(h, submitted.body.job_id);
    assert.equal(job.status, 'done');
    const content = h.discord.posts[1]?.payload.content ?? '';
    assert.ok([...content].length <= 2000);
    const md = h.discord.posts[1]?.file?.data ?? '';
    assert.equal((md.match(/^## /gm) ?? []).length, 3);
    writeReview('case-8', h.discord.posts);
  } finally {
    await h.close();
  }
});

test('9: a model failure posts one fixed-code line and no remote text', async () => {
  const h = await startHarness();
  try {
    h.failWriterStatuses = [500, 500];
    const submitted = await postBearer(h);
    const job = await pollBearer(h, submitted.body.job_id);
    assert.equal(job.status, 'failed');
    assert.equal(h.discord.posts.length, 2);
    assert.equal(h.discord.posts[0]?.payload.content, COPY_WORKING_LINE);
    assert.equal(h.discord.posts[1]?.payload.content, copyFailedLine(job.error.code));
    assert.equal(h.discord.posts[1]?.file, undefined);
    const remote = h.discord.posts.map((p) => p.payload.content ?? '').join('\n');
    assert.equal(remote.includes('A mug made slowly'), false);
    assert.match(h.discord.posts[1]?.payload.content ?? '', /^Copy failed: [a-z_]+$/);
  } finally {
    await h.close();
  }
});

test("10: tenant A's job reads only A's key reference, never B's or the shared GEMINI_API_KEY", async () => {
  const h = await startHarness();
  try {
    assert.equal(h.keyEnv[SHARED_KEY_NAME], SHARED_KEY);
    assert.deepEqual(h.envReads, [SHARED_KEY_NAME]);
    h.envReads.length = 0;
    const header = await postBearer(h, { headers: { 'x-gemini-key': SHARED_KEY } });
    assert.equal(header.status, 400);
    const submitted = await postBearer(h);
    const job = await pollBearer(h, submitted.body.job_id);
    assert.equal(job.status, 'done');
    assert.ok(h.envReads.length > 0);
    assert.deepEqual([...new Set(h.envReads)], [h.env.keyA]);
    assert.ok(h.usedKeys.length > 0 && h.usedKeys.every((k) => k === KEY_A));
    assert.ok(h.calls.every((c) => !c.body.includes(SHARED_KEY) && !JSON.stringify(c.headers).includes(SHARED_KEY)));
  } finally {
    await h.close();
  }
  const bare = await startHarness();
  try {
    delete bare.keyEnv[bare.env.keyA];
    bare.envReads.length = 0;
    const denied = await postBearer(bare);
    assert.equal(denied.status, 400);
    assert.equal(denied.body.error.code, 'missing_key');
    assert.deepEqual([...new Set(bare.envReads)], [bare.env.keyA]);
    assert.equal(bare.usedKeys.length, 0);
    assert.equal(bare.calls.length, 0);
  } finally {
    await bare.close();
  }
});

test('11: log scan over successful and failed tenant jobs holds no brief, brand, token or key', async () => {
  const h = await startHarness();
  try {
    const seeded = JSON.stringify({ event: 'leaked', brief: BRIEF, brand: BRAND_A, token: TOKEN_A, key: KEY_A });
    assert.ok(leakHits([seeded], NEEDLES).length > 0);
    await pollBearer(h, (await postBearer(h)).body.job_id);
    h.failWriterStatuses = [500, 500, 500, 500, 500, 500];
    const failed = await pollBearer(h, (await postBearer(h)).body.job_id);
    assert.equal(failed.status, 'failed');
    assert.ok(h.logs.some((l) => l.includes('job_failed')));
    assert.deepEqual(leakHits(h.logs, NEEDLES), []);
  } finally {
    await h.close();
  }
});

// --- stored free-text industry (#266) -----------------------------------------

const NORTHPINE_NAME = 'Northpine Shears Atelier';
const posterWith = (extra: Record<string, unknown>) => ({
  provider: 'gemini',
  brand_profile: { name: NORTHPINE_NAME, story: BRAND_A, ...extra },
});
const linesOf = (logs: string[], event: string): any[] =>
  logs.map((l) => JSON.parse(l)).filter((l) => l.event === event);
// A line scan that proves it can fail first: a seeded value must be caught.
function mustNotHold(logs: string[], needle: string): void {
  assert.equal(logs.filter((l) => l.includes(needle)).length, 0, `a log line holds ${needle}`);
}
function assertScanCanFail(): void {
  const seeded = [JSON.stringify({ event: 'x', note: 'SEED-NEEDLE-266' })];
  assert.throws(() => mustNotHold(seeded, 'SEED-NEEDLE-266'));
}

test('266 A1: a bearer job for a tenant whose stored industry is software is accepted with its brand name', async () => {
  const h = await startHarness(undefined, posterWith({ industry: 'software' }));
  try {
    const submitted = await postBearer(h, { body: { brief: BRIEF } });
    assert.equal(submitted.status, 202);
    const job = await pollBearer(h, submitted.body.job_id);
    assert.equal(job.status, 'done', JSON.stringify(job));
    assert.ok(h.calls.some((c) => c.body.includes(NORTHPINE_NAME)), 'the stored brand name never reached the provider prompt');
    const mapped = linesOf(h.logs, 'tenant_industry_mapped');
    assert.equal(mapped.length, 1);
    assert.equal(mapped[0].industry, 'professional-services');
  } finally {
    await h.close();
  }
});

test('266 A3: one submit and ten polls of a non-id industry give exactly one tenant_industry_mapped line', async () => {
  const raw = '\t餐飲\n';
  const h = await startHarness(undefined, posterWith({ industry: raw }));
  try {
    const submitted = await postBearer(h, { body: { brief: BRIEF } });
    assert.equal(submitted.status, 202);
    for (let i = 0; i < 10; i++) {
      const res = await fetch(`${h.base}/v1/copy-jobs/${submitted.body.job_id}`, { headers: { authorization: `Bearer ${TOKEN_A}` } });
      assert.equal(res.status, 200);
    }
    const mapped = linesOf(h.logs, 'tenant_industry_mapped');
    assert.equal(mapped.length, 1);
    assert.deepEqual(mapped[0], { event: 'tenant_industry_mapped', tenant: 'northpine', industry: 'food', raw_industry: JSON.stringify(raw) });
    assert.ok(!h.logs.some((l) => l.includes('\n')), 'a log line holds a raw newline');
  } finally {
    await h.close();
  }
});

test('266 A3: a long raw value is capped at 120 characters and never reaches code or frames', async () => {
  const h = await startHarness(undefined, posterWith({ industry: 'x'.repeat(500) }));
  try {
    assert.equal((await postBearer(h, { body: { brief: BRIEF } })).status, 202);
    const [line] = linesOf(h.logs, 'tenant_industry_mapped');
    assert.equal(line.industry, 'general');
    assert.equal(Array.from(line.raw_industry).length, 120);
    assert.equal(line.code, undefined);
    assert.equal(line.frames, undefined);
  } finally {
    await h.close();
  }
});

test('266 A3: an exact industry id and an absent industry write no mapped line', async () => {
  for (const extra of [{ industry: 'food' }, {}]) {
    const h = await startHarness(undefined, posterWith(extra));
    try {
      assert.equal((await postBearer(h, { body: { brief: BRIEF } })).status, 202);
      assert.deepEqual(linesOf(h.logs, 'tenant_industry_mapped'), []);
    } finally {
      await h.close();
    }
  }
});

test('266 A4: a non-id industry with a bad colour stays 403, logs one drop line naming the path, and no mapped line', async () => {
  assertScanCanFail();
  const h = await startHarness(undefined, posterWith({ industry: 'software', colours: ['SEED-NOT-A-COLOUR'] }));
  try {
    for (let i = 0; i < 3; i++) {
      const denied = await postBearer(h, { body: { brief: BRIEF } });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.error.code, 'tenant_forbidden');
    }
    const dropped = linesOf(h.logs, 'tenant_profile_dropped');
    assert.deepEqual(dropped, [{ event: 'tenant_profile_dropped', tenant: 'northpine', paths: 'colours.0' }]);
    assert.deepEqual(linesOf(h.logs, 'tenant_industry_mapped'), []);
    mustNotHold(h.logs, 'SEED-NOT-A-COLOUR');
  } finally {
    await h.close();
  }
});

function writeReview(name: string, posts: DiscordPost[]): void {
  const dir = process.env.POSTER_REVIEW_MEDIA?.trim();
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}.html`, discordViewHtml(name, posts));
}


test('poster tenant hook preserves missing, valid and malformed blocks for inline and file loads', () => {
  const valid = { provider: 'gemini', brand_profile: {} };
  const bad = [null, 7, [], { provider: 'openai', brand_profile: {} },
    { provider: 'gemini' }, { provider: 'gemini', brand_profile: null },
    { provider: 'gemini', brand_profile: [] }];
  const text = JSON.stringify({ tenants: [
    { id: 'missing' },
    { id: 'valid', poster: valid },
    ...bad.map((poster, i) => ({ id: `bad-${i}`, poster })),
    { id: 'last', poster: valid },
  ] });
  const dir = mkdtempSync(join(tmpdir(), 'poster-tenant-hook-'));
  try {
    const path = join(dir, 'tenants.json');
    writeFileSync(path, text);
    const inline = parseTenantsJson(text, 'test');
    const file = loadTenantsFile(path);
    assert.deepEqual(file, inline);
    assert.equal(Object.hasOwn(inline[0], 'poster'), false);
    assert.deepEqual(inline.map((tenant) => tenant.poster), [
      undefined, valid, ...bad.map(() => ({ invalid: true })), valid,
    ]);
    assert.equal(inline.at(-1)?.id, 'last');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
