// Issue 337: the `read_x_post` tool of the stdio MCP server, a client of
// POST /v1/x/read. Unit rows use an in-memory MCP client and an injected
// fetch stub that refuses any request the real route would refuse; the real
// entry rows run the real route (createService with a stubbed function
// client) behind a loopback port, once through the in-memory client and once
// through a spawned stdio server process.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../src/mcp.js';
import { messageForCode } from '../src/errors.js';
import { createService } from '../src/service.js';
import { isXReadLink, type XReadCall, type XReadClient } from '../src/x-read.js';

const ROOT = join(import.meta.dirname, '..');
const BASE = 'http://service.invalid';
const BEARER = 'SEEDED-BEARER-7c1d9e2f';
const MARKER = 'SEEDED-DETAIL-MARKER-4b8a';
const LINK = 'https://x.com/acct/status/1003';
const ENV = { FISHERAIAGENT_URL: BASE, FISHERAIAGENT_TOKEN: BEARER };
const VERSION = (await import('../package.json', { with: { type: 'json' } })).default.version;

// Producer shape: copied from test/x-read.test.ts xReadSuccess (which names
// wwplus/agentfleet tools/x_follow/read_service.py _post_view lines 67-81 and
// the ok result at lines 298-299).
function okReply() {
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

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

type Responder = (seen: Seen) => Response | Promise<Response>;

// Refuses what the real route refuses: another method or path (404), a
// missing bearer (401), a body that is not one JSON object with one string
// `link` (400), and any init member a real fetch would not take here.
function strictFetch(respond: Responder): { fetchImpl: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
      headers[k.toLowerCase()] = v;
    }
    const entry: Seen = { url, method: init?.method ?? 'GET', headers, body: String(init?.body ?? '') };
    seen.push(entry);
    const json = (status: number, value: unknown) =>
      new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    if (entry.method !== 'POST' || url !== `${BASE}/v1/x/read`) {
      return json(404, { error: { code: 'not_found', message: 'stub refusal: route' } });
    }
    if (!/^Bearer \S+$/.test(headers.authorization ?? '')) {
      return json(401, { error: { code: 'unauthorized', message: 'stub refusal: bearer' } });
    }
    let body: unknown;
    try {
      body = JSON.parse(entry.body);
    } catch {
      body = undefined;
    }
    if (
      typeof body !== 'object' || body === null || Array.isArray(body) ||
      Object.keys(body).join() !== 'link' || typeof (body as { link: unknown }).link !== 'string' ||
      !(init?.signal instanceof AbortSignal)
    ) {
      return json(400, { error: { code: 'invalid_request', message: 'stub refusal: body' } });
    }
    return respond(entry);
  }) as typeof fetch;
  return { fetchImpl, seen };
}

async function connect(deps: Parameters<typeof createMcpServer>[0]) {
  const lines: string[] = [];
  const server = createMcpServer({ log: (line) => lines.push(line), ...deps });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, lines, close: () => client.close() };
}

type ToolResult = Awaited<ReturnType<Client['callTool']>>;
const textOf = (r: ToolResult): string => {
  const item = r.content[0];
  assert.ok(item !== undefined && item.type === 'text');
  return item.text;
};
const errorOf = (r: ToolResult) => {
  assert.equal(r.isError, true);
  return (JSON.parse(textOf(r)) as { error: Record<string, unknown> }).error;
};

async function call(link: string, respond: Responder, env: Record<string, string> = ENV) {
  const { fetchImpl, seen } = strictFetch(respond);
  const mcp = await connect({ env, fetchImpl, xReadTimeoutMs: 2000 });
  try {
    const result = await mcp.client.callTool({ name: 'read_x_post', arguments: { link } });
    return { result, seen, lines: mcp.lines };
  } finally {
    await mcp.close();
  }
}

const jsonReply = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

test('A1: a client lists get_transcript and read_x_post, each with a JSON schema', async () => {
  const mcp = await connect({ env: ENV });
  try {
    const { tools } = await mcp.client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ['get_transcript', 'read_x_post']);
    const tool = tools.find((t) => t.name === 'read_x_post');
    const schema = tool?.inputSchema as { type?: string; properties?: Record<string, { type?: string }>; required?: string[] };
    assert.equal(schema.type, 'object');
    assert.equal(schema.properties?.link?.type, 'string');
    assert.deepEqual(schema.required, ['link']);
    assert.ok(tools.every((t) => t.inputSchema.type === 'object'));
  } finally {
    await mcp.close();
  }
});

test('A2: one POST to the route with the link, the bearer and the client name; the object comes back unchanged', async () => {
  const { result, seen } = await call(`  ${LINK}  `, () => jsonReply(200, okReply()));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].url, `${BASE}/v1/x/read`);
  assert.deepEqual(JSON.parse(seen[0].body), { link: LINK });
  assert.equal(seen[0].headers.authorization, `Bearer ${BEARER}`);
  assert.equal(seen[0].headers['content-type'], 'application/json');
  assert.equal(seen[0].headers['x-client-name'], `fisheraiagent-mcp/${VERSION}`);
  assert.ok(!result.isError);
  assert.deepEqual(JSON.parse(textOf(result)), okReply());
  assert.deepEqual(result.structuredContent, okReply());
});

test('A2: the stub refuses a wrong method, path or body shape (it can fail)', async () => {
  const { fetchImpl } = strictFetch(() => jsonReply(200, okReply()));
  const post = (url: string, init: RequestInit) => fetchImpl(url, { signal: AbortSignal.timeout(1000), ...init });
  const h = { authorization: 'Bearer x' };
  assert.equal((await post(`${BASE}/v1/x/read`, { method: 'GET', headers: h })).status, 404);
  assert.equal((await post(`${BASE}/v1/x/other`, { method: 'POST', headers: h, body: '{"link":"1"}' })).status, 404);
  assert.equal((await post(`${BASE}/v1/x/read`, { method: 'POST', body: '{"link":"1"}' })).status, 401);
  for (const body of ['{"link":"1","extra":1}', '{"url":"1"}', '{"link":1}', '[]', 'x']) {
    assert.equal((await post(`${BASE}/v1/x/read`, { method: 'POST', headers: h, body })).status, 400, body);
  }
  assert.equal((await fetchImpl(`${BASE}/v1/x/read`, { method: 'POST', headers: h, body: '{"link":"1"}' })).status, 400);
});

test('A3: no address, no bearer, an empty link and a link above 512 characters make no request', async () => {
  const never: Responder = () => {
    throw new Error('no request expected');
  };
  const cases: { name: string; link: string; env: Record<string, string>; code: string }[] = [
    { name: 'no address', link: LINK, env: { FISHERAIAGENT_TOKEN: BEARER }, code: 'invalid_config' },
    { name: 'no bearer', link: LINK, env: { FISHERAIAGENT_URL: BASE }, code: 'invalid_config' },
    { name: 'empty link', link: '   ', env: ENV, code: 'invalid_request' },
    { name: 'long link', link: `https://x.com/a/status/${'1'.repeat(500)}`, env: ENV, code: 'invalid_request' },
  ];
  for (const c of cases) {
    const { result, seen } = await call(c.link, never, c.env);
    assert.equal(seen.length, 0, c.name);
    const error = errorOf(result);
    assert.equal(error.code, c.code, c.name);
    assert.equal(error.message, messageForCode(c.code as 'invalid_config'));
  }
  // The boundary: exactly 512 characters is sent, 513 is not.
  const at = 'a'.repeat(512);
  assert.equal((await call(at, () => jsonReply(400, { error: { code: 'invalid_request' } }))).seen.length, 1);
  assert.equal((await call(`${at}a`, never)).seen.length, 0);
});

const LABELS = [
  'bad_link', 'not_found', 'protected', 'rate_limited', 'token_refused',
  'network', 'x_error', 'daily_limit', 'read_in_progress', 'internal_error',
];

test('A4: every row of the reply mapping gives its tool result, one request each', async () => {
  const text = (status: number, body: string) => () => new Response(body, { status });
  const rows: { name: string; respond: Responder; expect: (r: ToolResult) => void }[] = [
    ...['unauthorized', 'rate_limited', 'invalid_request', 'x_read_failed', 'internal_error'].map((code) => ({
      name: `fixed code ${code}`,
      respond: () => jsonReply(400, { error: { code, message: MARKER } }),
      expect: (r: ToolResult) => assert.deepEqual(errorOf(r), { code, message: messageForCode(code as 'unauthorized') }),
    })),
    ...LABELS.map((label) => ({
      name: `label ${label}`,
      respond: () => jsonReply(502, { status: label, detail: `${MARKER} ${label}` }),
      expect: (r: ToolResult) =>
        assert.deepEqual(errorOf(r), { code: 'x_read_failed', message: messageForCode('x_read_failed'), status: label }),
    })),
    {
      name: 'network error',
      respond: () => {
        throw new TypeError('fetch failed');
      },
      expect: (r) => assert.equal(errorOf(r).code, 'api_unreachable'),
    },
    {
      name: 'time limit',
      respond: () => Promise.reject(new DOMException('timed out', 'TimeoutError')),
      expect: (r) => assert.equal(errorOf(r).code, 'api_unreachable'),
    },
    { name: 'not JSON', respond: text(200, '<html>edge page</html>'), expect: (r) => assert.equal(errorOf(r).code, 'x_read_failed') },
    { name: 'edge refusal 403', respond: text(403, 'denied'), expect: (r) => assert.equal(errorOf(r).code, 'x_read_failed') },
    { name: 'array body', respond: text(200, '[]'), expect: (r) => assert.equal(errorOf(r).code, 'x_read_failed') },
    { name: '200 ok without post', respond: () => jsonReply(200, { status: 'ok' }), expect: (r) => assert.equal(errorOf(r).code, 'x_read_failed') },
    {
      name: '200 ok with a non-string text',
      respond: () => jsonReply(200, { status: 'ok', post: { text: 5 } }),
      expect: (r) => assert.equal(errorOf(r).code, 'x_read_failed'),
    },
    { name: 'ok on a non-200 status', respond: () => jsonReply(502, okReply()), expect: (r) => assert.equal(errorOf(r).code, 'x_read_failed') },
    {
      name: 'unknown error code',
      respond: () => jsonReply(500, { error: { code: MARKER } }),
      expect: (r) => assert.deepEqual(errorOf(r), { code: 'x_read_failed', message: messageForCode('x_read_failed') }),
    },
    {
      name: 'bot-only code is not fixed',
      respond: () => jsonReply(500, { error: { code: 'bot.error.api_unreachable' } }),
      expect: (r) => assert.equal(errorOf(r).code, 'x_read_failed'),
    },
    { name: 'unknown status label', respond: () => jsonReply(500, { status: 'weird', detail: MARKER }), expect: (r) => assert.equal(errorOf(r).code, 'x_read_failed') },
  ];
  for (const row of rows) {
    const { result, seen } = await call(LINK, row.respond);
    assert.equal(seen.length, 1, row.name);
    row.expect(result);
    assert.ok(!JSON.stringify(result).includes(MARKER), row.name);
  }
});

test('A4: the time limit aborts a stalled request after one attempt', async () => {
  // A stub that never answers but honours the signal, as real fetch does.
  const { fetchImpl, seen } = strictFetch(() => new Promise<Response>(() => undefined));
  const honouring = ((url: string, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      void fetchImpl(url, init);
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    })) as unknown as typeof fetch;
  const mcp = await connect({ env: ENV, fetchImpl: honouring, xReadTimeoutMs: 30 });
  try {
    const started = Date.now();
    const r = await mcp.client.callTool({ name: 'read_x_post', arguments: { link: LINK } });
    assert.equal(errorOf(r).code, 'api_unreachable');
    assert.ok(Date.now() - started < 1500);
    assert.equal(seen.length, 1);
  } finally {
    await mcp.close();
  }
});

// A leak check that first proves it can fail.
function assertNoLeak(label: string, haystack: string, needles: string[]): void {
  for (const needle of needles) assert.ok(!haystack.includes(needle), `${label} leaks ${needle}`);
}

test('A5: the bearer and a service detail marker are in no tool result and no log line', async () => {
  const needles = [BEARER, MARKER];
  assert.throws(() => assertNoLeak('seeded', `x ${BEARER} y`, needles));
  assert.throws(() => assertNoLeak('seeded', `x ${MARKER} y`, needles));

  const replies: Responder[] = [
    () => jsonReply(502, { status: 'x_error', detail: `${MARKER} ${BEARER}` }),
    () => jsonReply(400, { error: { code: 'invalid_request', message: `${MARKER} ${BEARER}` } }),
    () => jsonReply(500, { error: { code: MARKER, message: BEARER } }),
    () => new Response(`${MARKER} ${BEARER}`, { status: 502 }),
    () => {
      throw new Error(`${MARKER} ${BEARER}`);
    },
  ];
  for (const respond of replies) {
    const { result, lines } = await call(LINK, respond);
    assert.ok(result.isError);
    assert.ok(lines.length > 0, 'a failure writes a log line');
    assertNoLeak('result', JSON.stringify(result), needles);
    assertNoLeak('log', lines.join('\n'), needles);
  }
  // The log sink sees the bearer when the tool is made to leak it (control).
  const { lines } = await call(LINK, () => jsonReply(200, okReply()));
  lines.push(`leak ${BEARER}`);
  assert.throws(() => assertNoLeak('log', lines.join('\n'), needles));
});

test('redirect response makes one authenticated POST', async () => {
  const seen: { method: string | undefined; path: string | undefined; bearer: boolean }[] = [];
  const listener = createServer((req, res) => {
    seen.push({
      method: req.method,
      path: req.url,
      bearer: req.headers.authorization === `Bearer ${BEARER}`,
    });
    req.resume();
    if (req.url === '/v1/x/read') {
      res.writeHead(307, { location: '/followed', 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'invalid_request', message: MARKER } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(okReply()));
  });
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
  const mcp = await connect({
    env: { FISHERAIAGENT_URL: base, FISHERAIAGENT_TOKEN: BEARER },
    xReadTimeoutMs: 2000,
  });
  try {
    const result = await mcp.client.callTool({ name: 'read_x_post', arguments: { link: LINK } });
    assert.deepEqual(seen, [{ method: 'POST', path: '/v1/x/read', bearer: true }]);
    assert.equal(seen.filter((request) => request.path === '/followed').length, 0);
    assert.equal(errorOf(result).code, 'x_read_failed');
  } finally {
    await mcp.close();
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  }
});

// Real entry: the real route behind a loopback port, the real tool on the
// real config (the env values the README names).
const TENANT_TOKEN = 'real-entry-caller-secret';
class FakeFunction implements XReadClient {
  calls: XReadCall[] = [];
  result: unknown = okReply();
  async read(input: XReadCall): Promise<unknown> {
    if (typeof input.link !== 'string' || !isXReadLink(input.link)) throw new Error('stub refusal');
    this.calls.push(input);
    return structuredClone(this.result);
  }
}

async function startRoute(fn: FakeFunction) {
  const server = createService({
    model: 'fixture',
    maxBlockSeconds: 8,
    cacheDir: '.',
    callerFactory: () => async () => {
      throw new Error('no model');
    },
    tenantsJson: JSON.stringify({
      tenants: [{ id: 'reader', caller: { token_sha256: createHash('sha256').update(TENANT_TOKEN).digest('hex') } }],
    }),
    xReadClient: fn,
    log: () => undefined,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('real entry: the tool through the real route, in memory', async () => {
  const fn = new FakeFunction();
  const route = await startRoute(fn);
  const mcp = await connect({ env: { FISHERAIAGENT_URL: route.base, FISHERAIAGENT_TOKEN: TENANT_TOKEN } });
  try {
    const ok = await mcp.client.callTool({ name: 'read_x_post', arguments: { link: LINK } });
    assert.ok(!ok.isError);
    assert.deepEqual(JSON.parse(textOf(ok)), okReply());
    assert.equal(fn.calls.length, 1);

    fn.result = { status: 'not_found', detail: 'not_found' };
    const missing = await mcp.client.callTool({ name: 'read_x_post', arguments: { link: LINK } });
    assert.equal(errorOf(missing).status, 'not_found');

    const notX = await mcp.client.callTool({ name: 'read_x_post', arguments: { link: 'https://example.com/a/status/1' } });
    assert.equal(errorOf(notX).code, 'invalid_request');
  } finally {
    await mcp.close();
    await route.close();
  }

  const wrong = await connect({ env: { FISHERAIAGENT_URL: route.base.replace(/:\d+$/, ':1'), FISHERAIAGENT_TOKEN: 'x' } });
  try {
    const r = await wrong.client.callTool({ name: 'read_x_post', arguments: { link: LINK } });
    assert.equal(errorOf(r).code, 'api_unreachable');
  } finally {
    await wrong.close();
  }
});

test('real entry: the spawned stdio server lists two tools and reads through the real route', async () => {
  const fn = new FakeFunction();
  const route = await startRoute(fn);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(ROOT, 'src', 'mcp.ts')],
    env: { ...process.env, FISHERAIAGENT_URL: route.base, FISHERAIAGENT_TOKEN: TENANT_TOKEN } as Record<string, string>,
    cwd: ROOT,
    stderr: 'pipe',
  });
  const client = new Client({ name: 'stdio-client', version: '0.0.0' });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ['get_transcript', 'read_x_post']);
    const ok = await client.callTool({ name: 'read_x_post', arguments: { link: LINK } });
    assert.ok(!ok.isError);
    assert.deepEqual(JSON.parse(textOf(ok)), okReply());
  } finally {
    await client.close();
    await route.close();
  }
});
