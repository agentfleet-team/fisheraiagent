import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { loadServiceConfig } from '../src/config.js';
import { createService } from '../src/service.js';
import {
  isXReadLink,
  X_READ_FUNCTION_DEFAULT,
  X_READ_HOURLY_LIMIT,
  type XReadCall,
  type XReadClient,
} from '../src/x-read.js';

const TOKEN = 'fixture-x-read-caller-secret';
const OTHER_TOKEN = 'fixture-x-read-other-secret';
const LINK = 'https://x.com/acct/status/1003';
const OTHER_LINK = 'https://twitter.com/other/status/1004';
const SECRET_TEXT = 'fixture-invoke-secret-not-in-output';

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const tenant = { id: 'reader', caller: { token_sha256: digest(TOKEN) } };
const otherTenant = { id: 'other', caller: { token_sha256: digest(OTHER_TOKEN) } };

// Producer shape copied from wwplus/agentfleet tools/x_follow/read_service.py:
// _post_view at lines 67-81 and the ok result in _admitted_read at lines 298-299.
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

async function fixture(t: import('node:test').TestContext, tenants: unknown[] = [tenant, otherTenant]) {
  const logs: string[] = [];
  let time = 0;
  const client = new StubXReadClient();
  const server = createService({
    model: 'fixture',
    maxBlockSeconds: 8,
    cacheDir: '.',
    callerFactory: () => async () => { throw new Error('x-read must never call a model'); },
    tenantsJson: JSON.stringify({ tenants }),
    xReadClient: client,
    now: () => new Date(time),
    log: (line) => logs.push(line),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    client,
    logs,
    rawPost: async (body: string, token: string | null = TOKEN) => {
      const response = await fetch(`${base}/v1/x/read`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
        body,
      });
      return { status: response.status, body: await response.json() };
    },
    advance: (ms: number) => { time += ms; },
    post: async (value: unknown = { link: LINK }, token: string | null = TOKEN) => {
      const response = await fetch(`${base}/v1/x/read`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token === null ? {} : { authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify(value),
      });
      return { status: response.status, body: await response.json() };
    },
  };
}

test('x-read valid bearer resolves tenant and returns the function result unchanged', async (t) => {
  const f = await fixture(t);
  const first = await f.post();
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, xReadSuccess());
  assert.deepEqual(f.client.calls, [{ link: LINK, caller: 'reader' }]);

  const second = await f.post({ tenant: 'other', link: OTHER_LINK }, OTHER_TOKEN);
  assert.equal(second.status, 200);
  assert.deepEqual(f.client.calls[1], { link: OTHER_LINK, caller: 'other' });
});

test('x-read tenant claim resolves a shared bearer credential', async (t) => {
  const shared = { token_sha256: digest(TOKEN) };
  const f = await fixture(t, [
    { id: 'shared-a', caller: shared },
    { id: 'shared-b', caller: shared },
  ]);
  const ambiguous = await f.post();
  assert.equal(ambiguous.status, 401);
  assert.equal(f.client.calls.length, 0);

  const named = await f.post({ tenant: 'shared-b', link: LINK });
  assert.equal(named.status, 200);
  assert.deepEqual(f.client.calls, [{ link: LINK, caller: 'shared-b' }]);
});

test('x-read bearer refusal happens before the function', async (t) => {
  const f = await fixture(t, [tenant, otherTenant, { ...tenant, id: 'unclaimed', caller: undefined }]);
  for (const token of ['wrong', '', null]) {
    const denied = await f.post({ link: LINK }, token);
    assert.equal(denied.status, 401);
    assert.equal(denied.body.error.code, 'unauthorized');
  }
  const wrongClaim = await f.post({ tenant: 'other', link: OTHER_LINK }, TOKEN);
  assert.equal(wrongClaim.status, 401);
  const unknownClaim = await f.post({ tenant: 'unknown', link: LINK }, TOKEN);
  assert.equal(unknownClaim.status, 401);
  assert.equal(f.client.calls.length, 0);
});

test('x-read refuses a non-X host before the function', async (t) => {
  const f = await fixture(t);
  for (const link of [
    'https://example.com/acct/status/1003',
    'https://x.com.evil.example/acct/status/1003',
    'ftp://x.com/acct/status/1003',
    'javascript:alert(1)',
  ]) {
    const refused = await f.post({ link });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error.code, 'invalid_request');
  }
  assert.equal(f.client.calls.length, 0);
});

test('x-read hourly limit is tenant-scoped before the function', async (t) => {
  const f = await fixture(t);
  for (let n = 0; n < X_READ_HOURLY_LIMIT + 1; n++) {
    assert.equal((await f.post({ link: LINK }, 'wrong')).status, 401);
  }
  for (let n = 0; n < X_READ_HOURLY_LIMIT; n++) {
    assert.equal((await f.post()).status, 200);
  }
  assert.equal(f.client.calls.length, X_READ_HOURLY_LIMIT);
  const limited = await f.post();
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'rate_limited');
  assert.equal(f.client.calls.length, X_READ_HOURLY_LIMIT);

  assert.equal((await f.post({ link: OTHER_LINK }, OTHER_TOKEN)).status, 200);
  f.advance(3_599_999);
  assert.equal((await f.post()).status, 429);
  f.advance(1);
  assert.equal((await f.post()).status, 200);
});

test('x-read malformed bodies and impossible links are boundary errors', async (t) => {
  const f = await fixture(t);
  for (const body of [
    null,
    [],
    {},
    { link: '' },
    { link: '   ' },
    { link: 42 },
    { link: '0'.repeat(20) },
    { link: 'https://x.com/acct/status/' },
    { link: 'https://x.com/acct/status/abc' },
    { link: 'https://x.com/acct/status/1003/extra' },
  ]) {
    assert.equal((await f.post(body)).status, 400);
  }
  assert.equal(f.client.calls.length, 0);

  for (const link of [
    '1003',
    'x.com/acct/status/1003?foo=1',
    'https://www.twitter.com/i/web/status/1003#fragment',
    'http://x.com/acct/status/1003',
  ]) {
    assert.equal((await f.post({ link })).status, 200);
  }
  assert.equal(f.client.calls.length, 4);
});

test('x-read typed function failure passes through without a second call', async (t) => {
  const f = await fixture(t);
  const failure = { status: 'daily_limit', detail: '20 of 20 reads used today' };
  f.client.result = failure;
  const response = await f.post();
  assert.equal(response.status, 429);
  assert.deepEqual(response.body, failure);
  assert.equal(f.client.calls.length, 1);
});

test('x-read failed call is a typed error without stack or secret and no second call', async (t) => {
  const f = await fixture(t);
  const leaks = (text: string) => text.includes(SECRET_TEXT);
  assert.equal(leaks(SECRET_TEXT), true);
  f.client.failWith = new Error(`fixture transport failure with ${SECRET_TEXT}\n    at fixture.stack`);
  const response = await f.post();
  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'x_read_failed');
  assert.equal(leaks(JSON.stringify(response.body)), false);
  assert.equal(JSON.stringify(response.body).includes('fixture.stack'), false);
  assert.equal(f.client.calls.length, 1);
});

test('x-read invalid function result is a typed error at the boundary', async (t) => {
  const f = await fixture(t);
  f.client.result = { status: 'ok' };
  const response = await f.post();
  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'x_read_failed');
  assert.equal(f.client.calls.length, 1);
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

test('x-read result strips image video and media fields from a text read', async (t) => {
  const f = await fixture(t);
  const withMedia = xReadSuccess() as ReturnType<typeof xReadSuccess> & Record<string, unknown>;
  withMedia.media = [{ type: 'photo', url: 'https://img.example/p.jpg' }];
  withMedia.video = { url: 'https://video.example/v.mp4' };
  const post = withMedia.post as typeof withMedia.post & Record<string, unknown>;
  post.images = ['https://img.example/p.jpg'];
  post.video_url = 'https://video.example/v.mp4';
  post.attachments = { media_keys: ['3_1'] };
  post.author = { ...post.author, profile_image_url: 'https://img.example/avatar.jpg' };
  f.client.result = withMedia;

  const response = await f.post();
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, xReadSuccess());
  assert.deepEqual(mediaKeys(response.body), []);
  assert.equal(f.client.calls.length, 1);
});

function leaks(lines: string[], secret: string): boolean {
  return lines.join('\n').includes(secret);
}

test('x-read no-log includes a seeded leak control', async (t) => {
  const f = await fixture(t);
  for (const secret of [TOKEN, LINK]) assert.equal(leaks([secret], secret), true);
  await f.post();
  await f.post({ link: LINK }, 'wrong');
  assert.equal(leaks(f.logs, TOKEN), false);
  assert.equal(leaks(f.logs, LINK), false);
  assert.deepEqual(f.logs, [
    'http_request route=POST /v1/x/read',
    'http_request route=POST /v1/x/read',
  ]);
});

test('x-read function name is one configuration value with the collectors default', () => {
  assert.equal(loadServiceConfig({}).xReadFunction, X_READ_FUNCTION_DEFAULT);
  assert.equal(loadServiceConfig({ X_READ_FUNCTION: 'custom-x-read' }).xReadFunction, 'custom-x-read');
  assert.throws(() => loadServiceConfig({ X_READ_FUNCTION: 'bad function name' }));
});


test('x-read rejects bad credentials before body validation and returns a typed oversized-body error', async (t) => {
  const f = await fixture(t);
  for (const token of [null, 'unknown']) {
    for (const body of ['{', JSON.stringify({ link: 'x'.repeat(17 * 1024) })]) {
      const response = await f.rawPost(body, token);
      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'unauthorized');
    }
  }
  const oversized = await f.rawPost(JSON.stringify({ link: 'x'.repeat(17 * 1024) }));
  assert.equal(oversized.status, 400);
  assert.equal(oversized.body.error.code, 'invalid_request');
  for (const body of ['{', '{}', 'null', '[]']) {
    const response = await f.rawPost(body);
    assert.equal(response.status, 400);
    assert.match(response.body.error.message, /"link"/);
    assert.doesNotMatch(response.body.error.message, /"url"/);
  }
  assert.equal(f.client.calls.length, 0);
});

test('x-read typed upstream failures suppress unsafe detail', async (t) => {
  const f = await fixture(t);
  const marker = 'fixture-upstream-sensitive-marker';
  const stack = 'at fixture.upstream.stack';
  const leaked = (value: unknown) => JSON.stringify(value).includes(marker) || JSON.stringify(value).includes(stack);
  assert.equal(leaked({ detail: marker }), true);
  assert.equal(leaked({ detail: stack }), true);
  const cases = [
    { status: 'internal_error', detail: `${marker}\n    ${stack}` },
    { status: 'daily_limit', detail: `${marker}\n    ${stack}` },
    { status: 'daily_limit', detail: '20 of 20 reads used today' },
    { status: 'read_in_progress', detail: 'read in progress' },
    { status: 'token_refused', detail: 'token unreadable' },
    { status: 'internal_error', detail: 'state unavailable' },
    { status: 'x_error', detail: 'http_503' },
    { status: 'x_error', detail: 'response_invalid: article' },
  ];
  for (const [index, failure] of cases.entries()) {
    f.client.result = failure;
    const response = await f.post();
    assert.notEqual(response.status, 200);
    assert.equal(response.body.status, failure.status);
    assert.equal(leaked(response.body), false);
    const expected = index < 2 ? { ...failure, detail: 'X read failed' } : failure;
    assert.deepEqual(response.body, expected);
    assert.equal(f.client.calls.length, index + 1);
  }
});

test('x-read accepts producer extent modes and rejects unknown or inconsistent extent', async (t) => {
  const f = await fixture(t);
  // Producer reader.py lines 213-215 emits only these paired extent values.
  const modes = [
    { extent: 'full', extent_reason: null, status: 200 },
    { extent: 'partial', extent_reason: 'article_body_absent', status: 200 },
    { extent: 'unknown', extent_reason: null, status: 502 },
    { extent: 'full', extent_reason: 'article_body_absent', status: 502 },
    { extent: 'partial', extent_reason: null, status: 502 },
    { extent: 'partial', extent_reason: 'unknown', status: 502 },
  ];
  for (const [index, mode] of modes.entries()) {
    const result = xReadSuccess();
    Object.assign(result.post, { extent: mode.extent, extent_reason: mode.extent_reason });
    f.client.result = result;
    const response = await f.post();
    assert.equal(response.status, mode.status);
    const expected = mode.status === 200 ? result : { error: { code: 'x_read_failed', message: 'the X read could not be completed' } };
    assert.deepEqual(response.body, expected);
    assert.equal(f.client.calls.length, index + 1);
  }
});
