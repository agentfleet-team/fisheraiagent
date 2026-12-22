import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createTranscriptDeliverer } from '../src/deliver.js';
import { parseChannelId } from '../src/ids.js';
import { parseTenantsJson } from '../src/tenants.js';
import { createService } from '../src/service.js';
import { createDiscordApi } from '../src/discord/deliver.js';

const CHANNEL = '1567766696058421400';
const OTHER = '1567766696058421401';
const GUILD = '1563234143804981340';
const TOKEN = 'fixture-text-caller-secret';
const CONTENT = 'fixture-private-text @everyone';
const NONCE = 'fixture_private_key';
const ENV = 'FA_TEXT_ROUTE_TEST_BOT';
const tenant = {
  id: 'text', discord_guild_id: GUILD, discord_channel_ids: [CHANNEL],
  caller: { token_sha256: createHash('sha256').update(TOKEN).digest('hex') },
  discord_delivery: { token_env: ENV },
};
const body = { tenant: 'text', deliver_to: CHANNEL, content: CONTENT, idempotency_key: NONCE };

async function fixture(t: import('node:test').TestContext, tenants: unknown[] = [tenant]) {
  process.env[ENV] = 'fixture-bot-secret';
  const logs: string[] = [];
  const payloads: string[] = [];
  const requests: string[] = [];
  let time = 0;
  let failure: number | undefined;
  let unreachable = false;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    requests.push(url);
    const match = /^https:\/\/discord.com\/api\/v10\/channels\/(\d{17,20})(\/messages)?$/.exec(url);
    if (!match || new Headers(init?.headers).get('authorization') !== 'Bot fixture-bot-secret' || init?.redirect !== 'manual') {
      return new Response(null, { status: 400 });
    }
    if (unreachable) throw new Error('fixture transport failure');
    if (!match[2] && (init?.method ?? 'GET') === 'GET') {
      return Response.json({ id: match[1], guild_id: GUILD });
    }
    if (init?.method !== 'POST' || !(init.body instanceof FormData)) return new Response(null, { status: 400 });
    const raw = init.body.get('payload_json');
    if (typeof raw !== 'string') return new Response(null, { status: 400 });
    const payload = JSON.parse(raw);
    if (Object.keys(payload).some((key) => !['content', 'allowed_mentions', 'nonce', 'enforce_nonce'].includes(key)) ||
        typeof payload.content !== 'string' || !payload.content.trim() || payload.content.length > 2000 ||
        JSON.stringify(payload.allowed_mentions) !== '{"parse":[]}' ||
        (payload.nonce !== undefined && (typeof payload.nonce !== 'string' || !/^[A-Za-z0-9_-]{1,25}$/.test(payload.nonce))) ||
        (payload.enforce_nonce !== undefined && typeof payload.enforce_nonce !== 'boolean')) {
      return new Response(null, { status: 400 });
    }
    payloads.push(raw);
    if (failure !== undefined) return new Response(null, { status: failure });
    return Response.json({ id: '1567766696058421499' });
  };
  const server = createService({
    model: 'fixture', maxBlockSeconds: 8, cacheDir: '.',
    callerFactory: () => async () => { throw new Error('text route must never call a model'); },
    tenantsJson: JSON.stringify({ tenants }),
    discordApi: (token) => createDiscordApi({ token, fetchImpl }),
    now: () => new Date(time), log: (line) => logs.push(line),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    delete process.env[ENV];
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    client: createDiscordApi({ token: 'fixture-bot-secret', fetchImpl }),
    logs, payloads, requests, advance: (ms: number) => { time += ms; },
    fail: (status: number) => { failure = status; }, disconnect: () => { unreachable = true; },
    post: async (value: unknown = body, token: string | null = TOKEN) => {
      const response = await fetch(`${base}/v1/messages`, {
        method: 'POST', headers: { 'content-type': 'application/json', ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
        body: JSON.stringify(value),
      });
      return { status: response.status, body: await response.json() };
    },
  };
}

test('text caller-check and same-answer', async (t) => {
  const f = await fixture(t, [tenant, { ...tenant, id: 'unclaimed', caller: undefined }]);
  const denied = await f.post(body, 'wrong');
  assert.equal(denied.status, 401);
  assert.equal(denied.body.error.code, 'unauthorized');
  assert.deepEqual(await f.post(body, ''), denied);
  assert.deepEqual(await f.post(body, null), denied);
  assert.deepEqual(await f.post({ ...body, tenant: 'unknown' }), denied);
  assert.deepEqual(await f.post({ ...body, tenant: 'unclaimed' }), denied);
  assert.equal(f.requests.length, 0);
  assert.equal((await f.post()).status, 200);
});

test('text allow-list and invalid-config', async (t) => {
  const f = await fixture(t, [tenant, { ...tenant, id: 'no-delivery', discord_delivery: undefined }]);
  assert.deepEqual(await f.post({ ...body, deliver_to: OTHER }), { status: 403, body: { status: 'failed', code: 'delivery_refused' } });
  assert.equal(f.payloads.length, 0);
  assert.deepEqual(await f.post({ ...body, tenant: 'no-delivery' }), { status: 500, body: { status: 'failed', code: 'invalid_config' } });
  delete process.env[ENV];
  assert.equal((await f.post()).status, 500);
  assert.equal(f.requests.length, 1);
});

test('text content-bound and nonce', async (t) => {
  const f = await fixture(t);
  for (const content of ['', '  ', 'x'.repeat(2001), '😀'.repeat(1001), 42]) {
    assert.equal((await f.post({ ...body, content })).status, 400);
  }
  for (const idempotency_key of [undefined, '', 'a'.repeat(26), 'bad key', 'é', 12]) {
    assert.equal((await f.post({ ...body, idempotency_key })).status, 400);
  }
  assert.equal((await f.post({ ...body, deliver_to: 'bad' })).status, 400);
  assert.equal(f.requests.length, 0);
  const content = ` ${'😀'.repeat(999)} `;
  assert.deepEqual(await f.post({ ...body, content }), { status: 200, body: { status: 'sent', message_id: '1567766696058421499' } });
  assert.deepEqual(JSON.parse(f.payloads[0]), { content, allowed_mentions: { parse: [] }, nonce: NONCE, enforce_nonce: true });
});

test('text discord-status without retry', async (t) => {
  const f = await fixture(t);
  for (const status of [400, 403, 413, 429, 500]) {
    f.fail(status);
    assert.deepEqual(await f.post(), { status: 502, body: { status: 'failed', code: 'delivery_failed', discord_status: status } });
  }
  assert.equal(f.payloads.length, 5);
  f.disconnect();
  assert.deepEqual(await f.post(), { status: 502, body: { status: 'failed', code: 'delivery_failed' } });
});

test('text rate-limit is tenant-scoped sliding hour after caller-check', async (t) => {
  const f = await fixture(t, [tenant, { ...tenant, id: 'second' }]);
  for (let n = 0; n < 121; n++) assert.equal((await f.post(body, 'wrong')).status, 401);
  for (let n = 0; n < 120; n++) assert.equal((await f.post()).status, 200);
  assert.equal((await f.post()).status, 429);
  assert.equal((await f.post({ ...body, tenant: 'second' })).status, 200);
  f.advance(3_599_999);
  assert.equal((await f.post()).status, 429);
  f.advance(1);
  assert.equal((await f.post()).status, 200);
});

function leaks(lines: string[]): boolean {
  return [CONTENT, TOKEN, NONCE].some((secret) => lines.join('\n').includes(secret));
}

test('text no-log includes a seeded leak control', async (t) => {
  const f = await fixture(t);
  for (const secret of [CONTENT, TOKEN, NONCE]) assert.equal(leaks([secret]), true);
  await f.post();
  await f.post(body, 'wrong');
  assert.equal(leaks(f.logs), false);
  assert.equal(f.logs.length, 2);
  for (const line of f.logs) assert.equal(line, 'http_request route=POST /v1/messages');
});

test('text client keeps job payload byte-identical without nonce', async (t) => {
  const f = await fixture(t);
  await f.client.postMessage(CHANNEL, CONTENT);
  assert.equal(f.payloads[0], JSON.stringify({ content: CONTENT, allowed_mentions: { parse: [] } }));
});

test('text job delivery payload byte-identical through the job deliverer', async (t) => {
  const f = await fixture(t);
  const tenants = parseTenantsJson(JSON.stringify({ tenants: [tenant] }), 'test');
  const deliver = createTranscriptDeliverer({
    loadTenants: () => tenants,
    discord: () => f.client,
    log: () => {},
  });
  const target = parseChannelId(CHANNEL);
  assert.ok(target !== undefined);
  assert.deepEqual(
    await deliver({ kind: 'discord', guild_id: GUILD, channel_id: CHANNEL }, target, {}),
    { status: 'sent', message_id: '1567766696058421499' },
  );
  assert.deepEqual(f.payloads, [JSON.stringify({
    content: 'Transcript failed: internal_error', allowed_mentions: { parse: [] },
  })]);
});
