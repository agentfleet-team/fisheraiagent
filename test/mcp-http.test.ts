import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { X_READ_LINK_MAX } from '../src/mcp-x-read.js';
import { createService } from '../src/service.js';
import {
  isXReadLink,
  X_READ_FAILURE_HTTP_STATUS,
  X_READ_HOURLY_LIMIT,
  type XReadCall,
  type XReadClient,
} from '../src/x-read.js';

const TOKEN = 'fixture-mcp-http-caller-secret';
const OTHER_TOKEN = 'fixture-mcp-http-other-secret';
const MESSAGES_TOKEN = 'fixture-mcp-http-messages-secret';
const LINK = 'https://x.com/acct/status/1003';
const SECRET_TEXT = 'fixture-mcp-http-secret-text';

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const tenant = { id: 'reader', caller: { token_sha256: digest(TOKEN) } };
const otherTenant = { id: 'other', caller: { token_sha256: digest(OTHER_TOKEN) } };
const messagesOnly = { id: 'messages-only', caller: { token_sha256: digest(MESSAGES_TOKEN) }, routes: ['messages'] };

// Producer shape copied from test/x-read.test.ts xReadSuccess (itself copied
// from wwplus/agentfleet tools/x_follow/read_service.py _post_view lines 67-81
// and the ok result in _admitted_read lines 298-299).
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
      url: 'https://x.com/acct/status/1003',
      author: { id: '42', handle: 'acct', name: 'Account Name' },
      created_at: '2026-12-08T10:00:00.000Z',
      title: 'Article title',
      text: 'Article full text.\nSecond article line.\n',
      body_source: 'article',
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
      links: ['https://example.com/source'],
    },
  };
}

// Same refusals as the stub of test/x-read.test.ts: any call shape that the
// real Lambda client would reject throws.
class StubXReadClient implements XReadClient {
  readonly calls: XReadCall[] = [];
  result: unknown = xReadSuccess();
  failWith: unknown;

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
    if (this.failWith !== undefined) throw this.failWith;
    return structuredClone(this.result);
  }
}

async function fixture(
  t: import('node:test').TestContext,
  tenants: unknown[] = [tenant, otherTenant, messagesOnly],
  tenantsJson?: string,
) {
  const logs: string[] = [];
  let time = 0;
  const client = new StubXReadClient();
  const server = createService({
    model: 'fixture',
    maxBlockSeconds: 8,
    cacheDir: '.',
    callerFactory: () => async () => { throw new Error('mcp-http must never call a model'); },
    tenantsJson: tenantsJson ?? JSON.stringify({ tenants }),
    xReadClient: client,
    now: () => new Date(time),
    log: (line) => logs.push(line),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const clients: Client[] = [];
  t.after(async () => {
    for (const c of clients) await c.close().catch(() => undefined);
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return {
    client,
    logs,
    base,
    advance: (ms: number) => { time += ms; },
    // The client transport of the same package, as a Muse seat would use it.
    connect: async (token: string = TOKEN): Promise<Client> => {
      const mcp = new Client({ name: 'test-seat', version: '0.0.0' });
      await mcp.connect(
        new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        }),
      );
      clients.push(mcp);
      return mcp;
    },
    route: async (value: unknown = { link: LINK }, token: string = TOKEN) => {
      const response = await fetch(`${base}/v1/x/read`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(value),
      });
      return { status: response.status, body: await response.json() };
    },
    rawMcp: (method: string, headers: Record<string, string>, body?: string) =>
      fetch(`${base}/mcp`, { method, headers, body }),
  };
}

interface ToolText {
  isError: boolean;
  json: any;
}

async function callTool(mcp: Client, args: Record<string, unknown>): Promise<ToolText> {
  const result = await mcp.callTool({ name: 'read_x_post', arguments: args });
  const content = result.content as { type: string; text: string }[];
  assert.equal(content.length, 1);
  assert.equal(content[0].type, 'text');
  return { isError: result.isError === true, json: JSON.parse(content[0].text) };
}

const INIT_BODY = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'raw', version: '0' } },
});
const MCP_HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

test('A1: a tenant token lists exactly read_x_post and the call answers as the route does', async (t) => {
  const f = await fixture(t);
  const mcp = await f.connect();
  const tools = await mcp.listTools();
  assert.deepEqual(tools.tools.map((tool) => tool.name), ['read_x_post']);
  assert.deepEqual(Object.keys((tools.tools[0].inputSchema as { properties: object }).properties), ['link']);

  const viaTool = await callTool(mcp, { link: LINK });
  assert.equal(viaTool.isError, false);
  assert.deepEqual(f.client.calls, [{ link: LINK, caller: 'reader' }]);

  const viaRoute = await f.route();
  assert.equal(viaRoute.status, 200);
  assert.deepEqual(viaTool.json, viaRoute.body);
  assert.deepEqual(viaTool.json, xReadSuccess());
});

test('A1 entry: the service handler answers a bare post id and the stateless exchange sets no session id', async (t) => {
  const f = await fixture(t);
  const response = await f.rawMcp('POST', { ...MCP_HEADERS, authorization: `Bearer ${TOKEN}` }, INIT_BODY);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('mcp-session-id'), null);
  assert.match(response.headers.get('content-type') ?? '', /application\/json/);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  const mcp = await f.connect();
  const bare = await callTool(mcp, { link: '1003' });
  assert.equal(bare.isError, false);
  assert.deepEqual(f.client.calls, [{ link: '1003', caller: 'reader' }]);
});

test('A2: no bearer, an unknown token and a token without the x_read route get 401 and no read', async (t) => {
  const f = await fixture(t);
  const rows: { name: string; headers: Record<string, string> }[] = [
    { name: 'no bearer', headers: {} },
    { name: 'empty bearer', headers: { authorization: 'Bearer ' } },
    { name: 'not a bearer scheme', headers: { authorization: `Basic ${TOKEN}` } },
    { name: 'unknown token', headers: { authorization: 'Bearer unknown-token' } },
    { name: 'tenant routes name only messages', headers: { authorization: `Bearer ${MESSAGES_TOKEN}` } },
  ];
  for (const row of rows) {
    const response = await f.rawMcp('POST', { ...MCP_HEADERS, ...row.headers }, INIT_BODY);
    assert.equal(response.status, 401, row.name);
    assert.equal(response.headers.get('www-authenticate'), 'Bearer', row.name);
    const body = await response.json();
    assert.equal(body.error.code, 'unauthorized', row.name);
    assert.doesNotMatch(JSON.stringify(body), /jsonrpc|serverInfo/, row.name);
  }
  // The refusal comes before the body is read: an unparsable body gets the same 401.
  const garbage = await f.rawMcp('POST', MCP_HEADERS, '{');
  assert.equal(garbage.status, 401);
  assert.equal(f.client.calls.length, 0);
  // Control: the table can fail, the valid token passes the same path.
  const ok = await f.rawMcp('POST', { ...MCP_HEADERS, authorization: `Bearer ${TOKEN}` }, INIT_BODY);
  assert.equal(ok.status, 200);
});

test('A2: a token shared by several tenants is ambiguous and refused; an invalid tenants document is the config error', async (t) => {
  const shared = { token_sha256: digest(TOKEN) };
  const f = await fixture(t, [{ id: 'a', caller: shared }, { id: 'b', caller: shared }]);
  const response = await f.rawMcp('POST', { ...MCP_HEADERS, authorization: `Bearer ${TOKEN}` }, INIT_BODY);
  assert.equal(response.status, 401);

  const broken = await fixture(t, [], '{"tenants": "not a list"}');
  const config = await broken.rawMcp('POST', { ...MCP_HEADERS, authorization: `Bearer ${TOKEN}` }, INIT_BODY);
  assert.equal(config.status, 500);
  assert.equal((await config.json()).error.code, 'invalid_config');
});

test('A3: the read client gets the tenant id as the caller whatever the arguments carry', async (t) => {
  const f = await fixture(t);
  const mcp = await f.connect();
  const result = await callTool(mcp, { link: LINK, tenant: 'other', caller: 'other', extra: { caller: 'other' } });
  assert.equal(result.isError, false);
  assert.deepEqual(f.client.calls, [{ link: LINK, caller: 'reader' }]);
  const second = await f.connect(OTHER_TOKEN);
  await callTool(second, { link: LINK, tenant: 'reader' });
  assert.deepEqual(f.client.calls[1], { link: LINK, caller: 'other' });
});

test('A4: a refused form and a link over the tool limit are tool errors with no read; the route has no length limit', async (t) => {
  const f = await fixture(t);
  const mcp = await f.connect();
  const exactly = (n: number) => `${LINK}?${'x'.repeat(n - LINK.length - 1)}`;
  assert.equal(exactly(X_READ_LINK_MAX).length, X_READ_LINK_MAX);
  for (const link of [
    'https://example.com/acct/status/1003',
    'https://x.com.evil.example/acct/status/1003',
    'javascript:alert(1)',
    '',
    '   ',
    exactly(X_READ_LINK_MAX + 1),
    exactly(5000),
  ]) {
    const result = await callTool(mcp, { link });
    assert.equal(result.isError, true, link.slice(0, 40));
    assert.equal(result.json.error.code, 'invalid_request', link.slice(0, 40));
  }
  assert.equal(f.client.calls.length, 0);

  // The limit itself is inclusive: 512 characters pass.
  const edge = await callTool(mcp, { link: exactly(X_READ_LINK_MAX) });
  assert.equal(edge.isError, false);
  assert.equal(f.client.calls.length, 1);

  // The same long link on the HTTP route is answered as at the base: read.
  const long = exactly(X_READ_LINK_MAX + 1);
  const route = await f.route({ link: long });
  assert.equal(route.status, 200);
  assert.equal(f.client.calls.length, 2);
});

test('A4: a link that is not a string is refused without a read', async (t) => {
  const f = await fixture(t);
  const mcp = await f.connect();
  for (const link of [42, null, { a: 1 }, ['x']]) {
    let refused = false;
    try {
      const result = await mcp.callTool({ name: 'read_x_post', arguments: { link } });
      refused = result.isError === true;
    } catch {
      refused = true;
    }
    assert.equal(refused, true, JSON.stringify(link));
  }
  assert.equal(f.client.calls.length, 0);
});

test('A5: one hourly counter serves the route and the tool', async (t) => {
  const f = await fixture(t);
  const mcp = await f.connect();
  const half = X_READ_HOURLY_LIMIT / 2;
  for (let n = 0; n < half; n++) assert.equal((await f.route()).status, 200);
  for (let n = 0; n < half; n++) assert.equal((await callTool(mcp, { link: LINK })).isError, false);
  assert.equal(f.client.calls.length, X_READ_HOURLY_LIMIT);

  const limitedTool = await callTool(mcp, { link: LINK });
  assert.equal(limitedTool.isError, true);
  assert.equal(limitedTool.json.error.code, 'rate_limited');
  const limitedRoute = await f.route();
  assert.equal(limitedRoute.status, 429);
  assert.deepEqual(limitedTool.json, limitedRoute.body);
  assert.equal(f.client.calls.length, X_READ_HOURLY_LIMIT);

  // Another tenant has its own counter; the window slides as on the route.
  const other = await f.connect(OTHER_TOKEN);
  assert.equal((await callTool(other, { link: LINK })).isError, false);
  f.advance(3_600_000);
  assert.equal((await callTool(mcp, { link: LINK })).isError, false);
});

test('A5: a failed read and an unusable result are tool errors with the route codes; a typed failure keeps its body', async (t) => {
  const f = await fixture(t);
  const mcp = await f.connect();

  f.client.failWith = new Error(`invoke failed ${SECRET_TEXT}`);
  const thrown = await callTool(mcp, { link: LINK });
  assert.equal(thrown.isError, true);
  assert.equal(thrown.json.error.code, 'x_read_failed');
  assert.deepEqual(thrown.json, (await f.route()).body);
  assert.doesNotMatch(JSON.stringify(thrown.json), new RegExp(SECRET_TEXT));
  f.client.failWith = undefined;

  for (const unusable of [{ status: 'ok' }, 'text', null, { status: 'ok', post: { text: 'x' } }, { status: 'unknown_label' }]) {
    f.advance(3_600_000);
    f.client.result = unusable;
    const result = await callTool(mcp, { link: LINK });
    assert.equal(result.isError, true, JSON.stringify(unusable));
    assert.equal(result.json.error.code, 'x_read_failed', JSON.stringify(unusable));
    const route = await f.route();
    assert.equal(route.status, 502);
    assert.deepEqual(result.json, route.body);
  }

  for (const status of Object.keys(X_READ_FAILURE_HTTP_STATUS)) {
    f.advance(3_600_000);
    f.client.result = { status, detail: 'X read failed' };
    const typed = await callTool(mcp, { link: LINK });
    assert.equal(typed.isError, true, status);
    assert.equal(typed.json.status, status);
    const route = await f.route();
    assert.equal(route.status, X_READ_FAILURE_HTTP_STATUS[status as keyof typeof X_READ_FAILURE_HTTP_STATUS]);
    assert.deepEqual(typed.json, route.body);
  }
});

test('A6: GET and DELETE answer 405; an over-size body is refused as on the JSON routes', async (t) => {
  const f = await fixture(t);
  for (const method of ['GET', 'DELETE', 'PUT']) {
    const response = await f.rawMcp(method, { ...MCP_HEADERS, authorization: `Bearer ${TOKEN}` });
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get('allow'), 'POST');
    await response.arrayBuffer();
  }
  const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(17 * 1024) } });
  const oversize = await f.rawMcp('POST', { ...MCP_HEADERS, authorization: `Bearer ${TOKEN}` }, big);
  assert.equal(oversize.status, 400);
  assert.equal((await oversize.json()).error.code, 'invalid_request');
  const notJson = await f.rawMcp('POST', { ...MCP_HEADERS, authorization: `Bearer ${TOKEN}` }, '{');
  assert.equal(notJson.status, 400);
  assert.equal(f.client.calls.length, 0);
});

test('A6: an empty JSON-RPC batch returns an error and never reads X', async (t) => {
  const f = await fixture(t);
  const headers = {
    ...MCP_HEADERS,
    authorization: `Bearer ${TOKEN}`,
    'mcp-protocol-version': '2025-03-26',
  };
  const empty = await f.rawMcp('POST', headers, '[]');
  assert.equal(empty.status, 400);
  const emptyBody = await empty.json();
  assert.equal(emptyBody.error.code, 'invalid_request');
  assert.equal(f.client.calls.length, 0);

  const initialized = await f.rawMcp(
    'POST',
    headers,
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  );
  assert.equal(initialized.status, 202);
  assert.equal(await initialized.text(), '');
  assert.equal(f.client.calls.length, 0);

  const batch = await f.rawMcp(
    'POST',
    headers,
    JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }]),
  );
  assert.notEqual(batch.status, 400);
  await batch.arrayBuffer();
  assert.equal(f.client.calls.length, 0);
});

const MEDIA_KEY = /(^|[_-])(media|image|video|attachment)s?($|[_-])/i;
function mediaKeys(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((entry, index) => mediaKeys(entry, `${path}[${index}]`));
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, entry]) => [
    ...(MEDIA_KEY.test(key) ? [`${path}.${key}`] : []),
    ...mediaKeys(entry, `${path}.${key}`),
  ]);
}

test('A7: media fields come back removed, as on the route', async (t) => {
  const f = await fixture(t);
  // The route's media fixture (test/x-read.test.ts, "strips image video and media fields").
  const withMedia = xReadSuccess() as ReturnType<typeof xReadSuccess> & Record<string, unknown>;
  withMedia.media = [{ type: 'photo', url: 'https://img.example/p.jpg' }];
  withMedia.video = { url: 'https://video.example/v.mp4' };
  const post = withMedia.post as typeof withMedia.post & Record<string, unknown>;
  post.images = ['https://img.example/p.jpg'];
  post.video_url = 'https://video.example/v.mp4';
  post.attachments = { media_keys: ['3_1'] };
  post.author = { ...post.author, profile_image_url: 'https://img.example/avatar.jpg' };
  f.client.result = withMedia;
  assert.notDeepEqual(mediaKeys(withMedia), []);

  const mcp = await f.connect();
  const viaTool = await callTool(mcp, { link: LINK });
  assert.equal(viaTool.isError, false);
  assert.deepEqual(mediaKeys(viaTool.json), []);
  assert.deepEqual(viaTool.json, xReadSuccess());
  assert.deepEqual(viaTool.json, (await f.route()).body);
  const raw = JSON.stringify(viaTool.json);
  assert.doesNotMatch(raw, /img\.example|video\.example/);
});

function leaks(lines: string[], secret: string): boolean {
  return lines.join('\n').includes(secret);
}

test('the request log line has the route name and no token or link text', async (t) => {
  const f = await fixture(t);
  for (const secret of [TOKEN, LINK]) assert.equal(leaks([secret], secret), true);
  const mcp = await f.connect();
  await callTool(mcp, { link: LINK });
  await f.rawMcp('POST', { ...MCP_HEADERS, authorization: 'Bearer wrong' }, INIT_BODY);
  await f.rawMcp('GET', { authorization: `Bearer ${TOKEN}` });
  assert.ok(f.logs.some((line) => line.includes('route=POST /mcp')));
  assert.ok(f.logs.some((line) => line.includes('route=other')));
  for (const secret of [TOKEN, 'wrong', LINK, '1003', 'acct', SECRET_TEXT]) {
    assert.equal(leaks(f.logs, secret), false, secret);
  }
});
