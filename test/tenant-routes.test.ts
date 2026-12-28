import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createDiscordApi } from '../src/discord/deliver.js';
import { createService } from '../src/service.js';
import { callerAuthorizedFor, parseTenantsJson, TENANT_ROUTES } from '../src/tenants.js';
import { isXReadLink, type XReadCall, type XReadClient } from '../src/x-read.js';

const MUSE_TOKEN = 'fixture-routes-muse-secret';
const PLAIN_TOKEN = 'fixture-routes-plain-secret';
const UNKNOWN_TOKEN = 'fixture-routes-unknown-secret';
const GUILD = '1563234143804981340';
const CHANNEL = '1567766696058421400';
const GEMINI_ENV = 'FA_TENANT_ROUTES_TEST_GEMINI';
const BOT_ENV = 'FA_TENANT_ROUTES_TEST_BOT';
const LINK = 'https://x.com/acct/status/1003';
const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const base = {
  discord_guild_id: GUILD,
  discord_channel_ids: [CHANNEL],
  gemini_key_env: GEMINI_ENV,
  discord_delivery: { token_env: BOT_ENV },
};
const muse = { ...base, id: 'muse', caller: { token_sha256: digest(MUSE_TOKEN) }, routes: ['x_read'] };
const plain = { ...base, id: 'plain', caller: { token_sha256: digest(PLAIN_TOKEN) }, discord_channel_ids: ['1567766696058421401'] };

// Producer shape copied from test/x-read.test.ts xReadSuccess (itself copied
// from wwplus/agentfleet tools/x_follow/read_service.py).
function xReadSuccess() {
  return {
    status: 'ok',
    route: 'aws',
    cached: false,
    cost_usd: 0.005,
    day_reads: 1,
    day_limit: 20,
    post: {
      id: '1003',
      url: LINK,
      author: { id: '42', handle: 'acct', name: 'Account Name' },
      created_at: '2026-12-08T10:00:00.000Z',
      title: null,
      text: 'Post text.\n',
      body_source: 'text',
      extent: 'full',
      extent_reason: null,
      metrics: {
        repost_count: 1,
        like_count: 3,
        reply_count: 0,
        quote_count: 0,
        bookmark_count: 0,
        impression_count: 2500,
      },
      links: [],
    },
  };
}

// The stub rejects every shape the lambda invocation would reject (same rule
// as test/x-read.test.ts StubXReadClient).
class StubXReadClient implements XReadClient {
  readonly calls: XReadCall[] = [];
  async read(input: XReadCall): Promise<unknown> {
    const keys = typeof input === 'object' && input !== null ? Object.keys(input) : [];
    if (
      typeof input !== 'object' || input === null || Array.isArray(input) ||
      keys.some((key) => key !== 'link' && key !== 'caller') ||
      typeof input.link !== 'string' || !isXReadLink(input.link) ||
      typeof input.caller !== 'string' || !/^[A-Za-z0-9._:-]{1,64}$/.test(input.caller)
    ) {
      throw new Error('stub refusal: not a lambda x-read invocation');
    }
    this.calls.push({ link: input.link, caller: input.caller });
    return structuredClone(xReadSuccess());
  }
}

async function fixture(t: import('node:test').TestContext, tenants: unknown[]) {
  process.env[GEMINI_ENV] = 'fixture-gemini-secret';
  process.env[BOT_ENV] = 'fixture-bot-secret';
  const xRead = new StubXReadClient();
  const modelCalls: string[] = [];
  const discordRequests: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    discordRequests.push(`${init?.method ?? 'GET'} ${url}`);
    const match = /^https:\/\/discord.com\/api\/v10\/channels\/(\d{17,20})(\/messages)?$/.exec(url);
    if (!match || new Headers(init?.headers).get('authorization') !== 'Bot fixture-bot-secret') {
      return new Response(null, { status: 400 });
    }
    if (!match[2]) return Response.json({ id: match[1], guild_id: GUILD });
    return Response.json({ id: '1567766696058421499' });
  };
  const server = createService({
    model: 'fixture',
    maxBlockSeconds: 8,
    cacheDir: '.',
    callerFactory: () => async () => {
      modelCalls.push('model');
      throw new Error('fixture: no model in this test');
    },
    tenantsJson: JSON.stringify({ tenants }),
    xReadClient: xRead,
    discordApi: (token) => createDiscordApi({ token, fetchImpl }),
    log: () => undefined,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    delete process.env[GEMINI_ENV];
    delete process.env[BOT_ENV];
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (path: string, body: unknown, token: string | null) => {
    const response = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };
  return {
    xRead,
    modelCalls,
    discordRequests,
    xReadPost: (token: string, body: unknown = { link: LINK }) => send('/v1/x/read', body, token),
    messagesPost: (token: string, tenant: string) =>
      send('/v1/messages', { tenant, deliver_to: CHANNEL, content: 'fixture text', idempotency_key: 'fixture_key' }, token),
    jobsPost: (token: string, extra: Record<string, unknown>) => send('/v1/jobs', { url: VIDEO, ...extra }, token),
  };
}

test('A1: a tenant that names only x_read gets a normal result on the X read route', async (t) => {
  const f = await fixture(t, [muse, plain]);
  const result = await f.xReadPost(MUSE_TOKEN);
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.text), xReadSuccess());
  assert.deepEqual(f.xRead.calls, [{ link: LINK, caller: 'muse' }]);
  const claimed = await f.xReadPost(MUSE_TOKEN, { tenant: 'muse', link: LINK });
  assert.equal(claimed.status, 200);
  assert.equal(f.xRead.calls.length, 2);
});

test('A2: the same token on the text and job routes gets what an unknown token gets', async (t) => {
  const f = await fixture(t, [muse, plain]);

  // Text delivery route: the Muse token and an unknown token, same body.
  const textUnknown = await f.messagesPost(UNKNOWN_TOKEN, 'muse');
  const textMuse = await f.messagesPost(MUSE_TOKEN, 'muse');
  assert.equal(textUnknown.status, 401);
  assert.deepEqual(textMuse, textUnknown);
  // A token that no tenant has claiming an id that no tenant has: same reply too.
  assert.deepEqual(await f.messagesPost(MUSE_TOKEN, 'nobody'), textUnknown);
  assert.equal(f.discordRequests.length, 0);

  // Job route: each request shape a tenant token can ride on. The tenant holds
  // a Gemini key in its environment, and without routes its verified caller
  // would spend it; with routes the reply must be the unknown-token reply.
  const shapes: Record<string, unknown>[] = [
    {},
    { tenant: 'muse' },
    { tenant: 'nobody' },
    { origin: { kind: 'discord', guild_id: GUILD, channel_id: CHANNEL } },
    { tenant: 'muse', origin: { kind: 'discord', guild_id: GUILD, channel_id: CHANNEL }, deliver_to: CHANNEL },
  ];
  for (const shape of shapes) {
    const unknown = await f.jobsPost(UNKNOWN_TOKEN, shape);
    const limited = await f.jobsPost(MUSE_TOKEN, shape);
    assert.equal(unknown.status, 400, JSON.stringify(shape));
    assert.deepEqual(JSON.parse(unknown.text).error.code, 'missing_key');
    assert.deepEqual(limited, unknown, JSON.stringify(shape));
  }
  assert.equal(f.modelCalls.length, 0);
  assert.equal(f.xRead.calls.length, 0);
  assert.equal(f.discordRequests.length, 0);
});

test('A2 control: the comparison can fail, a tenant without routes is not answered like an unknown token', async (t) => {
  const f = await fixture(t, [muse, plain]);
  // The plain tenant's token on the text route reaches the delivery client.
  const delivered = await f.messagesPost(PLAIN_TOKEN, 'plain');
  assert.notDeepEqual(delivered, await f.messagesPost(UNKNOWN_TOKEN, 'plain'));
  assert.ok(f.discordRequests.length > 0, 'the delivery client was reached');
  // The plain tenant's verified caller spends its tenant key on the job route.
  const job = await f.jobsPost(PLAIN_TOKEN, { tenant: 'plain' });
  assert.equal(job.status, 202);
  assert.notDeepEqual(job, await f.jobsPost(UNKNOWN_TOKEN, { tenant: 'plain' }));
});

test('A3: a tenant without routes passes all three routes', async (t) => {
  const open = { ...base, id: 'open', caller: { token_sha256: digest(PLAIN_TOKEN) } };
  const f = await fixture(t, [open]);
  assert.equal((await f.xReadPost(PLAIN_TOKEN)).status, 200);
  assert.equal((await f.messagesPost(PLAIN_TOKEN, 'open')).status, 200);
  assert.equal((await f.jobsPost(PLAIN_TOKEN, { tenant: 'open' })).status, 202);
});

test('A3: a tenant that names all three routes passes all three routes', async (t) => {
  const all = { ...base, id: 'all', caller: { token_sha256: digest(PLAIN_TOKEN) }, routes: ['jobs', 'messages', 'x_read'] };
  const f = await fixture(t, [all]);
  assert.equal((await f.xReadPost(PLAIN_TOKEN)).status, 200);
  assert.equal((await f.messagesPost(PLAIN_TOKEN, 'all')).status, 200);
  assert.equal((await f.jobsPost(PLAIN_TOKEN, { tenant: 'all' })).status, 202);
});

test('A4: two tenants with different tokens resolve to their own tenant and their own limit', async (t) => {
  const f = await fixture(t, [muse, { ...plain, discord_channel_ids: undefined }]);
  assert.equal((await f.xReadPost(MUSE_TOKEN)).status, 200);
  assert.equal((await f.xReadPost(PLAIN_TOKEN)).status, 200);
  assert.deepEqual(f.xRead.calls.map((call) => call.caller), ['muse', 'plain']);
  for (let n = 1; n < 20; n++) assert.equal((await f.xReadPost(MUSE_TOKEN)).status, 200);
  assert.equal((await f.xReadPost(MUSE_TOKEN)).status, 429);
  // The other tenant's own count is untouched by the first one's limit.
  assert.equal((await f.xReadPost(PLAIN_TOKEN)).status, 200);
  assert.equal(f.xRead.calls.filter((call) => call.caller === 'plain').length, 2);
});

test('A4: a shared token resolves one tenant only among the tenants that name the route', async (t) => {
  const shared = { token_sha256: digest(MUSE_TOKEN) };
  const f = await fixture(t, [
    { id: 'jobs-only', caller: shared, routes: ['jobs'] },
    { id: 'reader', caller: shared, routes: ['x_read'] },
  ]);
  assert.equal((await f.xReadPost(MUSE_TOKEN)).status, 200);
  assert.deepEqual(f.xRead.calls, [{ link: LINK, caller: 'reader' }]);
  const refused = await f.xReadPost(MUSE_TOKEN, { tenant: 'jobs-only', link: LINK });
  assert.equal(refused.status, 401);
  assert.equal(f.xRead.calls.length, 1);
});

test('A5: each wrong shape of routes is refused at load', () => {
  const doc = (routes: unknown) =>
    JSON.stringify({ tenants: [{ id: 'muse', caller: { token_sha256: digest(MUSE_TOKEN) }, routes }] });
  const wrong: [string, unknown][] = [
    ['a string', 'x_read'],
    ['an object', { x_read: true }],
    ['a number', 1],
    ['null', null],
    ['an empty list', []],
    ['an unknown name', ['x_read', 'transcripts']],
    ['a name with other case', ['X_READ']],
    ['a name with a space', [' x_read']],
    ['a name twice', ['x_read', 'x_read']],
    ['a non-string member', ['x_read', 7]],
    ['a null member', [null]],
    ['a list in a list', [['x_read']]],
  ];
  for (const [label, routes] of wrong) {
    assert.throws(
      () => parseTenantsJson(doc(routes), 'test'),
      (err: unknown) =>
        err instanceof Error && 'code' in err && err.code === 'invalid_config' && /tenants\[0\]: routes must be/.test(err.message),
      label,
    );
  }
  const [parsed] = parseTenantsJson(doc(['x_read', 'jobs', 'messages']), 'test');
  assert.deepEqual(parsed.routes, ['x_read', 'jobs', 'messages']);
  assert.deepEqual([...TENANT_ROUTES], ['messages', 'x_read', 'jobs']);
  const [open] = parseTenantsJson(JSON.stringify({ tenants: [{ id: 'open' }] }), 'test');
  assert.equal('routes' in open, false);
});

test('A5: an invalid routes value makes the bearer routes answer invalid_config as an invalid document does', async (t) => {
  const f = await fixture(t, [{ ...muse, routes: [] }]);
  const text = await f.messagesPost(MUSE_TOKEN, 'muse');
  assert.equal(text.status, 500);
  assert.equal(JSON.parse(text.text).error.code, 'invalid_config');
  const read = await f.xReadPost(MUSE_TOKEN);
  assert.equal(read.status, 500);
  assert.equal(JSON.parse(read.text).error.code, 'invalid_config');
  const job = await f.jobsPost(MUSE_TOKEN, {});
  assert.equal(job.status, 500);
  assert.equal(f.xRead.calls.length, 0);
});

test('the shared rule: credential and route together, route name as the parameter', () => {
  const [limited, open] = parseTenantsJson(
    JSON.stringify({
      tenants: [
        { id: 'limited', caller: { token_sha256: digest(MUSE_TOKEN) }, routes: ['x_read'] },
        { id: 'open', caller: { token_sha256: digest(MUSE_TOKEN) } },
      ],
    }),
    'test',
  );
  assert.deepEqual(TENANT_ROUTES.map((route) => callerAuthorizedFor(limited, route, MUSE_TOKEN)), [false, true, false]);
  assert.deepEqual(TENANT_ROUTES.map((route) => callerAuthorizedFor(open, route, MUSE_TOKEN)), [true, true, true]);
  assert.deepEqual(TENANT_ROUTES.map((route) => callerAuthorizedFor(limited, route, UNKNOWN_TOKEN)), [false, false, false]);
  assert.deepEqual(TENANT_ROUTES.map((route) => callerAuthorizedFor(limited, route, undefined)), [false, false, false]);
});
