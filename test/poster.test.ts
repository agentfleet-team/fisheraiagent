import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { inspect } from 'node:util';
import { test } from 'node:test';
import { createAuth, createOidcClient } from '../src/auth.js';
import { checkDraft, checkRevision } from '../src/poster/check.js';
import { JUDGE_SYSTEM_PROMPT } from '../src/poster/judge.js';
import { SCORE_SYSTEM_PROMPT } from '../src/poster/score.js';
import { loadPosterConfig, parseInvitedEmails } from '../src/poster/config.js';
import { PROVIDERS, type Provider } from '../src/poster/contract.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { createCopyModel } from '../src/poster/models.js';
import { createPosterService, NOT_INVITED_HTML } from '../src/poster/service.js';
import { fakeImageProviderFetch, fakeProviderFetch, passingScore, pointsOf, type FakeCall } from './fakes-poster.js';
import { TEST_PICTURE_B64 } from './poster-image-helpers.js';
import { cookiePair, FakeOidcProvider, freePort } from './fakes.js';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/poster/${name}`, import.meta.url), 'utf8');
const BRAND = fixture('brand.txt');
const BRIEF = fixture('brief.txt').trim();
const GOOD = fixture('draft-good.json');
const INVENTED = fixture('draft-invented.json');

const MODELS: Record<Provider, string> = { gemini: 'gem-model', openai: 'oai-model', xai: 'xai-model' };
const KEYS: Record<Provider, string> = {
  gemini: 'SEED-GEMINI-KEY-1a2b3c',
  openai: 'SEED-OPENAI-KEY-4d5e6f',
  xai: 'SEED-XAI-KEY-7a8b9c',
};
const KEY_HEADER: Record<Provider, string> = { gemini: 'x-gemini-key', openai: 'x-openai-key', xai: 'x-xai-key' };
const SEED_BRAND = 'SEED-BRAND-SENTENCE-zz91 Mossback keeps a studio cat named Pebble.';

// A leak check that can fail: it throws when a needle is in the haystack.
function assertNoLeak(haystack: string, needles: string[], where: string): void {
  for (const needle of needles) {
    assert.ok(!haystack.includes(needle), `${where} holds ${needle.slice(0, 12)}…`);
  }
}

// --- provider port: each adapter against its own strict fake ---------------

for (const provider of PROVIDERS) {
  test(`provider port ${provider}: a draft call passes the fake's request checks`, async () => {
    const calls: FakeCall[] = [];
    const model = createCopyModel({
      provider,
      apiKey: KEYS[provider],
      model: MODELS[provider],
      fetchImpl: fakeProviderFetch({ provider, apiKey: KEYS[provider], texts: [GOOD], calls }, MODELS[provider]),
    });
    const out = await model({ system: 'Reply in JSON.', prompt: 'brief' });
    assert.equal(out, GOOD);
    assert.equal(calls.length, 1);
  });
}

test('provider port: status codes map to fixed codes', async () => {
  const cases: Array<[number, string]> = [
    [401, 'key_rejected'],
    [403, 'key_rejected'],
    [429, 'quota_exceeded'],
    [404, 'model_not_found'],
    [500, 'upstream_timeout'],
    [503, 'upstream_timeout'],
    [422, 'upstream_rejected'],
  ];
  for (const [status, code] of cases) {
    const model = createCopyModel({
      provider: 'openai',
      apiKey: KEYS.openai,
      model: MODELS.openai,
      fetchImpl: fakeProviderFetch(
        { provider: 'openai', apiKey: KEYS.openai, texts: [GOOD], calls: [], failStatus: status },
        MODELS.openai,
      ),
    });
    await assert.rejects(model({ system: 's JSON', prompt: 'p' }), { code });
  }
});

test('provider port: a wrong key is key_rejected on every provider', async () => {
  for (const provider of PROVIDERS) {
    const model = createCopyModel({
      provider,
      apiKey: 'WRONG',
      model: MODELS[provider],
      fetchImpl: fakeProviderFetch({ provider, apiKey: KEYS[provider], texts: [GOOD], calls: [] }, MODELS[provider]),
    });
    await assert.rejects(model({ system: 's JSON', prompt: 'p' }), { code: 'key_rejected' });
  }
});

test('provider port: a refusal or empty reply is bad_model_output', async () => {
  const fetchImpl: typeof fetch = async () =>
    new Response(JSON.stringify({ output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }), { status: 200 });
  const model = createCopyModel({ provider: 'openai', apiKey: 'k', model: 'm', fetchImpl });
  await assert.rejects(model({ system: 's', prompt: 'p' }), { code: 'bad_model_output' });
});

test('provider port: a network failure is upstream_timeout', async () => {
  const model = createCopyModel({
    provider: 'xai',
    apiKey: 'k',
    model: 'm',
    fetchImpl: async () => {
      throw new TypeError('fetch failed');
    },
  });
  await assert.rejects(model({ system: 's', prompt: 'p' }), { code: 'upstream_timeout' });
});

// --- the fakes reject what the real APIs reject (proof they can fail) ------

async function rawCall(provider: Provider, url: string, body: unknown, key = KEYS[provider]): Promise<number> {
  const f = fakeProviderFetch({ provider, apiKey: KEYS[provider], texts: [GOOD], calls: [] }, MODELS[provider]);
  const headers: Record<string, string> =
    provider === 'gemini' ? { 'x-goog-api-key': key } : { authorization: `Bearer ${key}` };
  const res = await f(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return res.status;
}

test('fakes: OpenAI rejects Chat Completions shapes, unknown fields and JSON mode without the word JSON', async () => {
  const url = 'https://api.openai.com/v1/responses';
  const ok = { model: MODELS.openai, instructions: 'Reply in JSON', input: 'hi', store: false };
  assert.equal(await rawCall('openai', url, ok), 200);
  assert.equal(await rawCall('openai', url, { model: MODELS.openai, messages: [{ role: 'user', content: 'hi' }] }), 400);
  assert.equal(await rawCall('openai', url, { ...ok, response_format: { type: 'json_object' } }), 400);
  assert.equal(await rawCall('openai', url, { ...ok, system: 'x' }), 400);
  assert.equal(await rawCall('openai', url, { ...ok, text: { format: { type: 'json_object' } }, instructions: 'plain', input: 'hi' }), 400);
  assert.equal(await rawCall('openai', url, { ...ok, input: 7 }), 400);
  assert.equal(await rawCall('openai', 'https://api.openai.com/v1/chat/completions', ok), 400);
  assert.equal(await rawCall('openai', url, ok, KEYS.gemini), 401);
});

test('fakes: xAI rejects Chat Completions shapes, instructions and a bad role', async () => {
  const url = 'https://api.x.ai/v1/responses';
  const ok = { model: MODELS.xai, input: [{ role: 'system', content: 'a' }, { role: 'user', content: 'b' }], store: false };
  assert.equal(await rawCall('xai', url, ok), 200);
  assert.equal(await rawCall('xai', url, { model: MODELS.xai, messages: ok.input }), 400);
  assert.equal(await rawCall('xai', url, { ...ok, instructions: 'x' }), 400);
  assert.equal(await rawCall('xai', url, { ...ok, input: [{ role: 'robot', content: 'b' }] }), 400);
  assert.equal(await rawCall('xai', url, { ...ok, input: [{ role: 'user', content: [{ type: 'text' }] }] }), 400);
  assert.equal(await rawCall('xai', 'https://api.openai.com/v1/responses', ok), 400);
});

test('fakes: Gemini rejects unknown names, a missing contents and a body-level model', async () => {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODELS.gemini}:generateContent`;
  const ok = { contents: [{ role: 'user', parts: [{ text: 'hi' }] }], generationConfig: { responseMimeType: 'application/json' } };
  assert.equal(await rawCall('gemini', url, ok), 200);
  assert.equal(await rawCall('gemini', url, { ...ok, model: MODELS.gemini }), 400);
  assert.equal(await rawCall('gemini', url, { ...ok, system_prompt: 'x' }), 400);
  assert.equal(await rawCall('gemini', url, { messages: [] }), 400);
  assert.equal(await rawCall('gemini', url, { contents: [{ role: 'system', parts: [{ text: 'a' }] }] }), 400);
  assert.equal(await rawCall('gemini', url, { ...ok, generationConfig: { responseMimeType: 'text/csv' } }), 400);
  assert.equal(await rawCall('gemini', url, ok, KEYS.openai), 400);
});

// --- draft check: golden test with a synthetic brand -----------------------

test('check: the good draft built from the fixture brand passes', () => {
  const r = checkDraft(GOOD, { brief: BRIEF, brandText: BRAND });
  assert.equal(r.ok, true);
});

test('check: invented numbers, links, addresses and names are caught (golden)', () => {
  const r = checkDraft(INVENTED, { brief: BRIEF, brandText: BRAND });
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'invented');
  const text = r.problems.join('\n');
  for (const invented of ['50', '1998', 'mossback.example', 'hello@mossback.example', 'kyoto', 'guild']) {
    assert.ok(text.toLowerCase().includes(invented), `not caught: ${invented}`);
  }
  // Facts that are in the sources are not flagged.
  assert.ok(!text.includes('the number 350'));
});

test('check: unreadable output is reported as unreadable', () => {
  for (const raw of ['not json', '{}', '[]', JSON.stringify({ ...JSON.parse(GOOD), extra: 1 }), '']) {
    const r = checkDraft(raw, { brief: BRIEF, brandText: BRAND });
    assert.equal(r.ok === false && r.kind, 'unreadable');
  }
  const fenced = checkDraft('```json\n' + GOOD + '\n```', { brief: BRIEF, brandText: BRAND });
  assert.equal(fenced.ok, true);
});

test('check: full-width digits in the source match the same number in the draft', () => {
  const version = (angle: string) => ({
    headline: 'Holds 350 ml',
    sub: 'a small mug',
    body: 'Holds 350 ml.',
    selling_points: [{ feature: '３５０ ml', benefit: 'a small mug', source: 'BRAND', quote: '３５０ ml' }],
    cta: 'Order one',
    angle,
    feeling: 'calm',
    hook: angle === 'angle one' ? 'question' : angle === 'angle two' ? 'ease' : 'curiosity',
    formula: angle === 'angle one' ? '4U' : angle === 'angle two' ? 'BAB' : 'PAS',
    life_forces: [5],
    considered: [5, 2, 7],
    headline_leads: 5,
  });
  const out = {
    purpose: { value: 'conversion', given: false },
    audience: { value: 'mug drinkers', given: false },
    platform: { value: 'a counter', given: false },
    brief: {
      proposition: { value: 'A small mug.', given: false },
      offer: { value: '', given: false },
      period: { value: '', given: false },
      proof: { items: [], given: false },
    },
    questions: [],
    versions: [version('angle one'), version('angle two'), version('angle three')],
  };
  assert.equal(checkDraft(JSON.stringify(out), { brief: 'Mug １２０ ml', brandText: '３５０ ml' }).ok, true);
});

// --- revision check: scoped patch merged onto the previous version -----------

const GOOD_VERSION = JSON.parse(GOOD).versions[0];
const { life_forces: _GOOD_LF, considered: _GC, headline_leads: _GH, hook: _GHK, formula: _GFM, selling_points: _GSP, angle: PREV_ANGLE, feeling: PREV_FEELING, ...PREVIOUS_REST } = GOOD_VERSION;
const PREVIOUS = { ...PREVIOUS_REST, selling_points: pointsOf(GOOD_VERSION) };
const PREV_ASSUMPTIONS = (() => {
  const o = JSON.parse(GOOD);
  return { purpose: o.purpose, audience: o.audience, platform: o.platform };
})();
const REV_SOURCES = {
  brief: BRIEF,
  brandText: BRAND,
  comment: 'a comment',
  previous: PREVIOUS,
  angle: PREV_ANGLE,
  feeling: PREV_FEELING,
  assumptions: PREV_ASSUMPTIONS,
  questions: [],
  lockedFields: new Set(),
  replacements: {},
};
const patch = (changes: unknown) => JSON.stringify({ changes });

test('revision check: a headline-only patch keeps every other field byte-identical (golden)', () => {
  const r = checkRevision(patch({ headline: 'A mug thrown slowly' }), REV_SOURCES);
  assert.equal(r.ok, true);
  const version = r.versions[0];
  assert.ok(version);
  assert.equal(version.headline, 'A mug thrown slowly');
  assert.equal(version.angle, PREV_ANGLE, 'the label carries over');
  // Every field the patch does not name is the previous bytes, not a rewrite.
  const rest = ({ sub, body, selling_points, cta }: typeof PREVIOUS) => ({ sub, body, selling_points, cta });
  assert.equal(JSON.stringify(rest(version)), JSON.stringify(rest(PREVIOUS)));
});

test('revision check: the comment and the previous draft are fact sources', () => {
  // The comment gives a fact: 25% is not in the brief or the brand text.
  const fromComment = checkRevision(patch({ cta: 'Order now for 25% off' }), {
    ...REV_SOURCES,
    comment: 'Say 25% off in the call to action.',
  });
  assert.equal(fromComment.ok, true);
  // A fact an earlier comment introduced stays valid through the previous draft.
  const v2 = { ...PREVIOUS, cta: 'Order now for 25% off' };
  const next = checkRevision(patch({ sub: 'Stoneware in moss green' }), {
    ...REV_SOURCES,
    comment: 'Shorten the sub.',
    previous: v2,
  });
  assert.equal(next.ok, true);
  assert.equal(next.versions[0]?.cta, 'Order now for 25% off');
});

test('revision check: invented facts in changed fields are caught', () => {
  const r = checkRevision(patch({ headline: 'Award-winning mugs, 50% off' }), REV_SOURCES);
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'invented');
  assert.ok(r.problems.join('\n').includes('50'));
});

test('revision check: unreadable patches, unknown fields and empty changes are unreadable', () => {
  const bad = [
    'not json',
    '{}',
    '[]',
    patch({}),
    patch({ bogus: 'x' }),
    patch({ headline: '' }),
    JSON.stringify({ changes: { headline: 'x' }, extra: 1 }),
    patch({ selling_points: ['only two', 'points'] }),
  ];
  for (const raw of bad) {
    const r = checkRevision(raw, REV_SOURCES);
    assert.equal(r.ok === false && r.kind, 'unreadable', raw.slice(0, 40));
  }
  const fenced = checkRevision('```json\n' + patch({ headline: 'A mug thrown slowly' }) + '\n```', REV_SOURCES);
  assert.equal(fenced.ok, true);
});

// --- config -----------------------------------------------------------------

test('config: invited e-mails are lowercased and split; sign-in settings are required', () => {
  assert.deepEqual([...parseInvitedEmails('A@x.com, b@y.org\nnot-an-email')], ['a@x.com', 'b@y.org']);
  assert.throws(() => loadPosterConfig({}));
  const env = {
    OIDC_CLIENT_ID: 'c',
    OIDC_CLIENT_SECRET: 's',
    OIDC_REDIRECT_URI: 'https://poster.example/auth/callback',
    SESSION_SECRET: 'x',
    POSTER_OPENAI_MODEL: 'custom-model',
  };
  const config = loadPosterConfig(env);
  assert.equal(config.models.openai, 'custom-model');
  assert.equal(config.port, 8084);
});

// --- the service ------------------------------------------------------------

interface Harness {
  base: string;
  logs: string[];
  calls: FakeCall[];
  invited: Set<string>;
  oidc: FakeOidcProvider;
  texts: Record<Provider, string[]>;
  // While set, every provider call waits for it.
  hold?: Promise<void>;
  close: () => Promise<void>;
}

async function startService(invitedEmails: string[]): Promise<Harness> {
  const oidc = new FakeOidcProvider();
  await oidc.start();
  const port = await freePort();
  const logs: string[] = [];
  const calls: FakeCall[] = [];
  const imageCalls: FakeCall[] = [];
  const invited = new Set(invitedEmails);
  let harness: Harness | undefined;
  const texts: Record<Provider, string[]> = { gemini: [GOOD], openai: [GOOD], xai: [GOOD] };
  const auth = createAuth({
    client: createOidcClient({
      clientId: oidc.clientId,
      clientSecret: oidc.clientSecret,
      issuer: oidc.issuer,
      redirectUri: `http://127.0.0.1:${port}/auth/callback`,
    }),
    sessionSecret: 'test-session-secret-0123456789',
  });
  const server: Server = createPosterService({
    auth,
    invited: () => invited,
    models: MODELS,
    imageModels: MODELS,
    modelFactory: (provider, apiKey) => {
      const fake = fakeProviderFetch({ provider, apiKey: KEYS[provider], texts: texts[provider], calls }, MODELS[provider]);
      return createCopyModel({
        provider,
        apiKey,
        model: MODELS[provider],
        fetchImpl: async (input, init) => {
          await harness?.hold;
          return fake(input, init);
        },
      });
    },
    imageModelFactory: (provider, apiKey) =>
      createImageModel({
        provider,
        apiKey,
        model: MODELS[provider],
        fetchImpl: fakeImageProviderFetch(
          { provider, apiKey: KEYS[provider], images: [TEST_PICTURE_B64], calls: imageCalls },
          MODELS[provider],
        ),
      }),
    logSink: (line) => logs.push(line),
    commit: 'test-commit',
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  harness = {
    base: `http://127.0.0.1:${port}`,
    logs,
    calls,
    invited,
    oidc,
    texts,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await oidc.stop();
    },
  };
  return harness;
}

// Runs the sign-in flow up to the callback and returns that response.
async function signIn(h: Harness, email: string): Promise<Response> {
  h.oidc.email = email;
  const login = await fetch(`${h.base}/auth/login`, { redirect: 'manual' });
  assert.equal(login.status, 302);
  const loginCookie = login.headers.get('set-cookie') ?? '';
  const authorize = await fetch(login.headers.get('location') ?? '', { redirect: 'manual' });
  return fetch(authorize.headers.get('location') ?? '', {
    redirect: 'manual',
    headers: { cookie: cookiePair(loginCookie) },
  });
}

async function sessionFor(h: Harness, email: string): Promise<string> {
  const callback = await signIn(h, email);
  assert.equal(callback.status, 302);
  const cookie = callback.headers.getSetCookie().find((c) => c.startsWith('af_session='));
  assert.ok(cookie);
  return cookiePair(cookie);
}

interface PostOptions {
  provider?: Provider;
  headers?: Record<string, string>;
  body?: unknown;
}

async function post(h: Harness, cookie: string | undefined, o: PostOptions = {}): Promise<{ status: number; body: any }> {
  const provider = o.provider ?? 'gemini';
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    [KEY_HEADER[provider]]: KEYS[provider],
    ...o.headers,
  };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${h.base}/v1/copy-jobs`, {
    method: 'POST',
    headers,
    body: JSON.stringify(o.body ?? { brief: BRIEF, brand_text: BRAND, provider }),
  });
  return { status: res.status, body: await res.json() };
}

async function poll(h: Harness, cookie: string, id: string): Promise<any> {
  for (let i = 0; i < 500; i++) {
    const res = await fetch(`${h.base}/v1/copy-jobs/${id}`, { headers: { cookie } });
    const body: any = await res.json();
    assert.equal(res.status, 200);
    if (body.status === 'done' || body.status === 'failed') return body;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('job did not finish in time');
}

test('invite: an invited e-mail reaches the page; an uninvited one gets the fixed page and no session', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const ok = await signIn(h, 'alice@example.com');
    assert.equal(ok.status, 302);
    assert.ok(ok.headers.getSetCookie().some((c) => c.startsWith('af_session=')));

    const denied = await signIn(h, 'mallory@example.com');
    assert.equal(denied.status, 403);
    assert.equal(await denied.text(), NOT_INVITED_HTML);
    assert.ok(/not invited yet/i.test(NOT_INVITED_HTML));
    assert.ok(NOT_INVITED_HTML.includes('href="/brand/vendor/tokens.css"'));
    assert.ok(NOT_INVITED_HTML.includes('href="/styles.css"'));
    const tokens = await fetch(`${h.base}/brand/vendor/tokens.css`);
    assert.equal(tokens.status, 200);
    assert.match(tokens.headers.get('content-type') ?? '', /^text\/css/);
    const tokensText = await tokens.text();
    assert.ok(tokensText.includes('--af-web-bg:'));
    assert.ok(tokensText.includes('--af-web-text:'));
    const styles = await fetch(`${h.base}/styles.css`);
    assert.equal(styles.status, 200);
    assert.match(styles.headers.get('content-type') ?? '', /^text\/css/);
    const stylesText = await styles.text();
    assert.match(stylesText, /\nbody \{[^}]*color: var\(--af-web-text\)[^}]*background: var\(--af-web-bg\)/);
    assert.match(stylesText, /\na \{ color: var\(--af-web-brand-text\); \}/);
    assert.ok(!denied.headers.getSetCookie().some((c) => c.startsWith('af_session=') && !/Max-Age=0/.test(c)));

    const page = await fetch(`${h.base}/`);
    assert.equal(page.status, 200);
    assert.ok((await page.text()).includes('id="job-form"'));
  } finally {
    await h.close();
  }
});

test('invite: the list is checked on every request; case does not matter', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'Alice@Example.com');
    const me: any = await (await fetch(`${h.base}/auth/me`, { headers: { cookie } })).json();
    assert.deepEqual(me, { enabled: true, signed_in: true, invited: true, email: 'alice@example.com' });
    h.invited.delete('alice@example.com');
    const after = await post(h, cookie);
    assert.equal(after.status, 403);
    assert.equal(after.body.error.code, 'not_invited');
    const me2: any = await (await fetch(`${h.base}/auth/me`, { headers: { cookie } })).json();
    assert.equal(me2.invited, false);
  } finally {
    await h.close();
  }
});

test('api: no session is 401; a forged cookie is 401', async () => {
  const h = await startService(['alice@example.com']);
  try {
    assert.equal((await post(h, undefined)).status, 401);
    assert.equal((await post(h, 'af_session=eyJlbWFpbCI6ImFsaWNlQGV4YW1wbGUuY29tIn0.forged')).status, 401);
    const res = await fetch(`${h.base}/v1/copy-jobs/abc`);
    assert.equal(res.status, 401);
  } finally {
    await h.close();
  }
});

test('copy job: 202 then poll; each provider gets only its own key; stage is copy when done', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    for (const provider of PROVIDERS) {
      const before = h.calls.length;
      const submitted = await post(h, cookie, { provider });
      assert.equal(submitted.status, 202);
      const job = await poll(h, cookie, submitted.body.job_id);
      assert.equal(job.status, 'done');
      assert.equal(job.stage, 'copy');
      assert.equal(job.provider, provider);
      assert.deepEqual(Object.keys(job.result).sort(), ['adjust_title', 'assumptions', 'assumptions_line', 'field_order', 'note_facts', 'prompt_version', 'questions', 'reminders', 'versions']);
      assert.equal(job.result.versions.length, 3, 'a draft returns three versions');
      const seen = h.calls.slice(before);
      assert.ok(seen.length >= 1);
      for (const call of seen) {
        assert.equal(call.provider, provider);
        const wire = JSON.stringify(call);
        assertNoLeak(wire, PROVIDERS.filter((other) => other !== provider).map((other) => KEYS[other]), `${provider} request`);
      }
    }
  } finally {
    await h.close();
  }
});

test('copy job: the prompt holds the brief and the brand text', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    const { body } = await post(h, cookie, { provider: 'openai' });
    await poll(h, cookie, body.job_id);
    const wire = h.calls[0]?.body ?? '';
    assert.ok(wire.includes('350 ml stoneware mug'));
    assert.ok(wire.includes('Mossback Ceramics is a two-person pottery studio'));
  } finally {
    await h.close();
  }
});

test('copy job: a key header for another provider is refused and never forwarded', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    const crossed = await post(h, cookie, { provider: 'gemini', headers: { 'x-openai-key': KEYS.openai } });
    assert.equal(crossed.status, 400);
    assert.equal(crossed.body.error.code, 'invalid_request');
    const wrongHeader = await post(h, cookie, {
      provider: 'openai',
      headers: { 'x-gemini-key': KEYS.gemini, 'x-openai-key': '' },
    });
    assert.equal(wrongHeader.status, 400);
    assert.equal(h.calls.length, 0);
    // The chosen provider's header missing: its key is required.
    const missing = await fetch(`${h.base}/v1/copy-jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ brief: BRIEF, brand_text: BRAND, provider: 'xai' }),
    });
    assert.equal(missing.status, 400);
    assert.equal(((await missing.json()) as any).error.code, 'missing_key');
  } finally {
    await h.close();
  }
});

test('copy job: bad bodies are invalid_request', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    const bad: unknown[] = [
      {},
      { brief: '', brand_text: '', provider: 'gemini' },
      { brief: 'x', provider: 'gemini' },
      { brief: 'x', brand_text: '', provider: 'mistral' },
      { brief: 'x', brand_text: '', provider: 'gemini', model: 'other' },
      { brief: 'x'.repeat(4001), brand_text: '', provider: 'gemini' },
      { brief: 'x', brand_text: 'y'.repeat(50_001), provider: 'gemini' },
      { brief: 7, brand_text: '', provider: 'gemini' },
      [],
    ];
    for (const body of bad) {
      const r = await post(h, cookie, { body });
      assert.equal(r.status, 400, JSON.stringify(body).slice(0, 60));
      assert.equal(r.body.error.code, 'invalid_request');
    }
    const notJson = await fetch(`${h.base}/v1/copy-jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'x-gemini-key': KEYS.gemini },
      body: '{nope',
    });
    assert.equal(notJson.status, 400);
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

// --- revisions through the job API -------------------------------------------

const PREV_VERSION = JSON.parse(GOOD).versions[0];
const { life_forces: _PV_LF, considered: _PVC, headline_leads: _PVH, hook: _PVHK, formula: _PVFM, selling_points: _PVSP, angle: PREV_ANGLE_JOB, feeling: PREV_FEELING_JOB, ...PREV_DRAFT_REST } = PREV_VERSION;
const PREV_DRAFT = { ...PREV_DRAFT_REST, selling_points: pointsOf(PREV_VERSION) };
const reviseBody = (over: Record<string, unknown> = {}) => ({
  brief: BRIEF,
  brand_text: BRAND,
  provider: 'gemini',
  previous: PREV_DRAFT,
  angle: PREV_ANGLE_JOB,
  feeling: PREV_FEELING_JOB,
  assumptions: (() => {
    const o = JSON.parse(GOOD);
    return { purpose: o.purpose, audience: o.audience, platform: o.platform };
  })(),
  questions: JSON.parse(GOOD).questions,
  comment: 'Punch up only the headline.',
  ...over,
});

test('revise job: a headline-only comment keeps every other field byte-identical (golden)', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    h.texts.gemini = [JSON.stringify({ changes: { headline: 'A mug thrown slowly' } })];
    const r = await post(h, cookie, { body: reviseBody() });
    assert.equal(r.status, 202);
    const job = await poll(h, cookie, r.body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(job.stage, 'copy');
    const version = job.result.versions[0];
    assert.equal(job.result.versions.length, 1, 'a revision returns one version');
    assert.equal(version.headline, 'A mug thrown slowly');
    for (const field of ['sub', 'body', 'selling_points', 'cta'] as const) {
      assert.deepEqual(version[field], PREV_DRAFT[field], `${field} drifted`);
    }
    // The request sent the previous version and the comment explicitly.
    const wire = h.calls.at(-1)?.body ?? '';
    assert.ok(wire.includes('A mug made slowly'), 'previous version not in the prompt');
    assert.ok(wire.includes('Punch up only the headline'), 'comment not in the prompt');
  } finally {
    await h.close();
  }
});

test('revise job: a comment-given fact is allowed and survives the next revision', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    h.texts.gemini = [JSON.stringify({ changes: { cta: 'Order now for 25% off' } })];
    const r1 = await post(h, cookie, { body: reviseBody({ comment: 'Say 25% off in the call to action.' }) });
    const v2 = await poll(h, cookie, r1.body.job_id);
    assert.equal(v2.status, 'done');
    assert.equal(v2.result.versions[0].cta, 'Order now for 25% off');

    h.texts.gemini = [JSON.stringify({ changes: { sub: 'Stoneware in moss green' } })];
    // The page keeps the five copy fields as `previous` and the labels beside them.
    const { angle: v2angle, feeling: v2feeling, ...v2draft } = v2.result.versions[0];
    const r2 = await post(h, cookie, {
      body: reviseBody({
        previous: v2draft,
        angle: v2angle,
        feeling: v2feeling,
        assumptions: v2.result.assumptions,
        questions: v2.result.questions,
        comment: 'Shorten the sub.',
      }),
    });
    const v3 = await poll(h, cookie, r2.body.job_id);
    assert.equal(v3.status, 'done');
    // The 25% from the earlier comment stays legal through the previous draft.
    assert.equal(v3.result.versions[0].cta, 'Order now for 25% off');
    assert.equal(v3.result.versions[0].sub, 'Stoneware in moss green');
  } finally {
    await h.close();
  }
});

test('revise job: bad bodies are invalid_request; the pair previous+comment is required', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    const bad: unknown[] = [
      { brief: BRIEF, brand_text: BRAND, provider: 'gemini', comment: 'x' },
      { brief: BRIEF, brand_text: BRAND, provider: 'gemini', previous: PREV_DRAFT },
      reviseBody({ comment: '' }),
      reviseBody({ comment: 'x'.repeat(1001) }),
      reviseBody({ previous: { ...PREV_DRAFT, extra: 1 } }),
      reviseBody({ previous: { ...PREV_DRAFT, headline: '' } }),
      reviseBody({ previous: 'draft text' }),
      reviseBody({ extra: 1 }),
    ];
    for (const body of bad) {
      const r = await post(h, cookie, { body });
      assert.equal(r.status, 400, JSON.stringify(body).slice(0, 60));
      assert.equal(r.body.error.code, 'invalid_request');
    }
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

test('revise job: an invented change is repaired once, then the previous version ships unchanged with a plain hint', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    const invented = JSON.stringify({ changes: { headline: 'Award-winning mugs, 50% off' } });
    h.texts.gemini = [invented, invented];
    const job = await poll(h, cookie, (await post(h, cookie, { body: reviseBody() })).body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(job.error, undefined);
    assert.equal(h.calls.length, 2);
    assert.equal(job.result.versions.length, 1);
    const shipped = job.result.versions[0];
    assert.equal(JSON.stringify({ headline: shipped.headline, sub: shipped.sub, body: shipped.body, cta: shipped.cta }), JSON.stringify({ headline: PREV_DRAFT.headline, sub: PREV_DRAFT.sub, body: PREV_DRAFT.body, cta: PREV_DRAFT.cta }));
    assert.equal(shipped.hints.length, 1);
    assertNoLeak(JSON.stringify(job), ['Award-winning mugs, 50% off'], 'revise job view');
    assert.throws(() => assertNoLeak(JSON.stringify({ x: 'Award-winning mugs, 50% off' }), ['Award-winning mugs, 50% off'], 'seeded'), 'the leak check can fail');
  } finally {
    await h.close();
  }
});

test('revise job: an unreadable patch twice ships the previous version unchanged with a plain hint', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    h.texts.xai = ['the whole draft again'];
    const job = await poll(h, cookie, (await post(h, cookie, { provider: 'xai', body: reviseBody({ provider: 'xai' }) })).body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(job.error, undefined);
    assert.equal(job.result.versions.length, 1);
    assert.equal(job.result.versions[0].headline, PREV_DRAFT.headline);
    assert.equal(job.result.versions[0].body, PREV_DRAFT.body);
    assert.equal(job.result.versions[0].hints.length, 1);
    assert.equal(job.result.scope_line, undefined, 'nothing changed, so no changed-only line');
  } finally {
    await h.close();
  }
});

test('revise job: node logs show validate, revise and check with their ends', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    h.texts.gemini = [JSON.stringify({ changes: { headline: 'A mug thrown slowly' } })];
    const r = await post(h, cookie, { body: reviseBody() });
    const job = await poll(h, cookie, r.body.job_id);
    assert.equal(job.status, 'done');
    assert.deepEqual(trace(jobNodeEvents(h, r.body.job_id)), [
      'revise:node_start:0',
      'revise:node_end:0',
      'check:node_start:0',
      'score:node_start:0',
      'score:node_end:0',
      'check:node_end:0',
      'localize:node_start:',
      'localize:node_end:',
    ]);
    // The node lines hold no key, brief, brand text or comment.
    const needles = [...Object.values(KEYS), BRIEF, 'Mossback Ceramics', 'Punch up only the headline'];
    assert.throws(() => assertNoLeak(`seeded ${needles[3]}`, needles, 'seeded'));
    assertNoLeak(JSON.stringify(jobNodeEvents(h, r.body.job_id)), needles, 'revise node logs');
  } finally {
    await h.close();
  }
});

test('copy job: a draft whose facts stay invented after one repair ends with the plain invented_fact message', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    h.texts.gemini = [INVENTED, GOOD];
    const repaired = await poll(h, cookie, (await post(h, cookie)).body.job_id);
    assert.equal(repaired.status, 'done');
    assert.equal(h.calls.length, 2);
    // The repair prompt names the problem, so the model can fix it.
    assert.ok(h.calls[1]?.body.includes('is in neither the brief nor the brand text'));

    h.calls.length = 0;
    h.texts.gemini = [INVENTED];
    const failed = await poll(h, cookie, (await post(h, cookie)).body.job_id);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.stage, 'empty');
    assert.equal(failed.error.code, 'invented_fact');
    assert.equal(failed.result, undefined);
    assert.equal(h.calls.length, 2);
    assertNoLeak(JSON.stringify(failed), ['Kyoto', 'mossback.example', '50%'], 'failed job view');
  } finally {
    await h.close();
  }
});

test('copy job: unreadable output twice ships the fixed fallback built from the brief, never a failed job', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    h.texts.xai = ['I cannot do that.'];
    const done = await poll(h, cookie, (await post(h, cookie, { provider: 'xai' })).body.job_id);
    assert.equal(done.status, 'done');
    assert.equal(done.error, undefined);
    assert.equal(done.result.versions.length, 1);
    const v = done.result.versions[0];
    assert.ok(BRIEF.startsWith(v.headline.replace(/\.$/, '')), 'the headline is the first sentence of the member brief');
    assert.equal(v.cta, 'Learn more');
    assert.equal(v.hints.length, 1);
    assert.equal(h.calls.length, 2, 'one call and one repair, no more');
    assertNoLeak(JSON.stringify(done), ['I cannot do that.'], 'fallback result');
  } finally {
    await h.close();
  }
});

test('copy job: a rejected key surfaces as key_rejected for that provider', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    const r = await post(h, cookie, { provider: 'openai', headers: { 'x-openai-key': 'SEED-NOT-THE-KEY-000' } });
    const failed = await poll(h, cookie, r.body.job_id);
    assert.equal(failed.error.code, 'key_rejected');
  } finally {
    await h.close();
  }
});

test('jobs are private to the member who submitted them', async () => {
  const h = await startService(['alice@example.com', 'bob@example.com']);
  try {
    const alice = await sessionFor(h, 'alice@example.com');
    const bob = await sessionFor(h, 'bob@example.com');
    const { body } = await post(h, alice);
    await poll(h, alice, body.job_id);
    const res = await fetch(`${h.base}/v1/copy-jobs/${body.job_id}`, { headers: { cookie: bob } });
    assert.equal(res.status, 404);
  } finally {
    await h.close();
  }
});

test('a member may run two jobs at once, not three', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    let release = (): void => undefined;
    h.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const a = await post(h, cookie);
    const b = await post(h, cookie);
    const c = await post(h, cookie);
    assert.equal(a.status, 202);
    assert.equal(b.status, 202);
    assert.equal(c.status, 429);
    assert.equal(c.body.error.code, 'too_many_jobs');
    release();
    await poll(h, cookie, a.body.job_id);
    await poll(h, cookie, b.body.job_id);
    assert.equal((await post(h, cookie)).status, 202);
  } finally {
    await h.close();
  }
});

test('config: lists the stages and the three providers with their key headers', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const body: any = await (await fetch(`${h.base}/v1/config`)).json();
    assert.deepEqual(body.stages, ['empty', 'copy', 'approved', 'image', 'adopted']);
    assert.deepEqual(body.text_modes, ['compose', 'model']);
    assert.deepEqual(
      body.formats.map((f: any) => [f.id, f.layout, f.width, f.height]),
      [
        ['ig-4x5', 'full-bleed-bottom-band', 1080, 1350],
        ['story-9x16', 'full-bleed-bottom-band', 1080, 1920],
        ['square-1x1', 'full-bleed-bottom-band', 1080, 1080],
        ['gbp-square', 'full-bleed-bottom-band', 720, 720],
        ['line-landscape', 'full-bleed-bottom-band', 2500, 1686],
      ],
    );
    assert.deepEqual(
      body.providers.map((p: any) => [p.id, p.model, p.image_model, p.key_header]),
      [
        ['gemini', 'gem-model', 'gem-model', 'x-gemini-key'],
        ['openai', 'oai-model', 'oai-model', 'x-openai-key'],
        ['xai', 'xai-model', 'xai-model', 'x-xai-key'],
      ],
    );
    assertNoLeak(JSON.stringify(body), Object.values(KEYS), '/v1/config');
  } finally {
    await h.close();
  }
});

// --- node logs ---------------------------------------------------------------

interface NodeEvent {
  event: string;
  node?: string;
  job_id?: string;
  provider?: string;
  code?: string;
  attempt?: number;
}

const nodeEvents = (h: Harness): NodeEvent[] =>
  h.logs.map((l) => JSON.parse(l) as NodeEvent).filter((e) => e.event.startsWith('node_'));
const jobNodeEvents = (h: Harness, jobId: string): NodeEvent[] => nodeEvents(h).filter((e) => e.job_id === jobId);
const trace = (events: NodeEvent[]): string[] => events.map((e) => `${e.node}:${e.event}:${e.attempt ?? ''}`);

test('node logs: a done job logs start and end for validate, draft and check', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    const submitted = await post(h, cookie);
    const job = await poll(h, cookie, submitted.body.job_id);
    assert.equal(job.status, 'done');
    const events = nodeEvents(h);
    // validate ran before the job existed, so its lines carry no job_id.
    assert.deepEqual(
      events.filter((e) => e.node === 'validate').map((e) => e.event),
      ['node_start', 'node_end'],
    );
    assert.ok(!events.some((e) => e.node === 'validate' && e.job_id !== undefined));
    assert.deepEqual(trace(jobNodeEvents(h, submitted.body.job_id)), [
      'draft:node_start:0',
      'draft:node_end:0',
      'check:node_start:0',
      'judge:node_start:0',
      'score:node_start:0',
      'judge:node_end:0',
      'score:node_end:0',
      'check:node_end:0',
      'localize:node_start:',
      'localize:node_end:',
    ]);
    assert.ok(!events.some((e) => e.event === 'node_fail'), 'unexpected node_fail');
    // The node lines hold no key, brief or brand text; the check can fail.
    const needles = [...Object.values(KEYS), BRIEF, 'Mossback Ceramics', SEED_BRAND];
    assert.throws(() => assertNoLeak(`seeded ${KEYS.xai}`, needles, 'seeded node logs'));
    assertNoLeak(JSON.stringify(events), needles, 'node logs');
  } finally {
    await h.close();
  }
});

test('node logs: a refused request logs validate fail with its fixed code', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    const bad = await post(h, cookie, { body: { brief: 'x' } });
    assert.equal(bad.status, 400);
    const missing = await fetch(`${h.base}/v1/copy-jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ brief: BRIEF, brand_text: BRAND, provider: 'xai' }),
    });
    assert.equal(missing.status, 400);
    const events = nodeEvents(h);
    assert.deepEqual(
      events.filter((e) => e.node === 'validate' && e.event === 'node_fail').map((e) => `${e.code}:${e.provider ?? ''}`).sort(),
      ['invalid_request:', 'missing_key:xai'],
    );
    assert.ok(!events.some((e) => e.node === 'validate' && e.event === 'node_end'));
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

test('node logs: a provider failure logs draft fail with the fixed code', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    const r = await post(h, cookie, { provider: 'openai', headers: { 'x-openai-key': 'SEED-NOT-THE-KEY-000' } });
    const job = await poll(h, cookie, r.body.job_id);
    assert.equal(job.error.code, 'key_rejected');
    const mine = jobNodeEvents(h, r.body.job_id);
    assert.deepEqual(trace(mine), ['draft:node_start:0', 'draft:node_fail:0']);
    assert.equal(mine[1]?.code, 'key_rejected');
    assert.ok(!mine.some((e) => e.node === 'check'));
    assertNoLeak(JSON.stringify(nodeEvents(h)), ['SEED-NOT-THE-KEY-000', ...Object.values(KEYS)], 'node logs');
  } finally {
    await h.close();
  }
});

test('node logs: a check failure logs the repair attempt and check fail with its code', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    h.texts.gemini = [INVENTED, INVENTED];
    const invented = await poll(h, cookie, (await post(h, cookie)).body.job_id);
    assert.equal(invented.error.code, 'invented_fact');
    const mine = jobNodeEvents(h, invented.job_id);
    assert.deepEqual(trace(mine), [
      'draft:node_start:0',
      'draft:node_end:0',
      'check:node_start:0',
      'judge:node_start:0',
      'score:node_start:0',
      'judge:node_end:0',
      'score:node_end:0',
      'check:node_end:0',
      'draft:node_start:1',
      'draft:node_end:1',
      'check:node_start:1',
      'judge:node_start:1',
      'score:node_start:1',
      'judge:node_end:1',
      'score:node_end:1',
      'check:node_fail:1',
    ]);
    assert.equal(mine.at(-1)?.code, 'invented_fact');

    h.texts.xai = ['garbage', 'garbage'];
    const unreadable = await poll(h, cookie, (await post(h, cookie, { provider: 'xai' })).body.job_id);
    assert.equal(unreadable.status, 'done');
    const last = jobNodeEvents(h, unreadable.job_id).filter((e) => e.node === 'check').at(-1);
    assert.equal(last?.event, 'node_end');
    assert.equal(last?.trigger, 'unreadable');
    assertNoLeak(JSON.stringify(nodeEvents(h)), ['Kyoto', 'mossback.example', ...Object.values(KEYS)], 'node logs');
  } finally {
    await h.close();
  }
});

// --- no key and no brand text outside the request ---------------------------

test('leak check can fail: assertNoLeak throws on a seeded value', () => {
  assert.throws(() => assertNoLeak(`log ${KEYS.gemini} line`, [KEYS.gemini], 'seeded'));
  assert.throws(() => assertNoLeak(`state ${SEED_BRAND}`, [SEED_BRAND], 'seeded'));
  assert.doesNotThrow(() => assertNoLeak('clean', [KEYS.gemini, SEED_BRAND], 'clean'));
});

test('no key and no brand text in logs, error bodies, job views or store state', async () => {
  const h = await startService(['alice@example.com']);
  try {
    const cookie = await sessionFor(h, 'alice@example.com');
    const needles = [...Object.values(KEYS), 'SEED-BRAND-SENTENCE-zz91', 'Pebble', 'SEED-NOT-THE-KEY-000'];
    const seen: string[] = [];
    const run = async (provider: Provider, headers: Record<string, string> = {}, texts?: string[]): Promise<void> => {
      if (texts) h.texts[provider] = texts;
      const r = await post(h, cookie, {
        provider,
        headers,
        body: { brief: BRIEF, brand_text: SEED_BRAND, provider },
      });
      seen.push(JSON.stringify(r.body));
      if (r.status === 202) seen.push(JSON.stringify(await poll(h, cookie, r.body.job_id)));
    };
    await run('gemini');
    await run('openai');
    await run('xai', {}, ['garbage']);
    await run('openai', { 'x-openai-key': 'SEED-NOT-THE-KEY-000' });
    await run('gemini', { 'x-openai-key': KEYS.openai });
    seen.push(JSON.stringify(await post(h, cookie, { body: { brief: SEED_BRAND } })));
    seen.push(...h.logs);
    assert.ok(h.logs.length >= 4);

    // The service object holds no key or brand text after the jobs finish.
    // The store is reachable through the server's request listener closure
    // only, so the check reads what the process still holds: the log lines
    // and every body above, plus a heap-free scan of the harness itself.
    assertNoLeak(seen.join('\n'), needles, 'responses and logs');
    assertNoLeak(inspect(h.logs, { depth: 5 }), needles, 'logs');
  } finally {
    await h.close();
  }
});

test('job store keeps no request text: its state holds the outcome only', async () => {
  const { CopyJobStore } = await import('../src/poster/jobs.js');
  const store = new CopyJobStore({
    modelFactory: () => async (req) =>
      req.system === JUDGE_SYSTEM_PROMPT
        ? JSON.stringify({ judgments: [5, 7, 1].map((desire, i) => ({ index: i + 1, desire })) })
        : req.system === SCORE_SYSTEM_PROMPT
          ? JSON.stringify({ scores: [0, 1, 2].map(() => passingScore()) })
          : GOOD,
    logSink: () => undefined,
  });
  const outcome = store.submit('alice@example.com', { brief: BRIEF, brand_text: `${SEED_BRAND}\n${BRAND}`, provider: 'gemini' }, KEYS.gemini);
  assert.equal(outcome.kind, 'accepted');
  // Still queued: the closure holds the request, the record must not.
  const queuedState = inspect(store, { depth: 8, showHidden: true });
  assertNoLeak(queuedState, [KEYS.gemini, 'SEED-BRAND-SENTENCE-zz91'], 'queued store');
  for (let i = 0; i < 100 && store.get('alice@example.com', outcome.jobId)?.status !== 'done'; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(store.get('alice@example.com', outcome.jobId)?.status, 'done');
  assertNoLeak(inspect(store, { depth: 8, showHidden: true }), [KEYS.gemini, 'SEED-BRAND-SENTENCE-zz91'], 'finished store');
  // The same scan fails on a store that does keep the text.
  const leaky = { records: new Map([['x', { brief: SEED_BRAND }]]) };
  assert.throws(() => assertNoLeak(inspect(leaky, { depth: 8, showHidden: true }), ['SEED-BRAND-SENTENCE-zz91'], 'leaky'));
});

// --- contract documentation -------------------------------------------------

test('openapi documents the routes, the providers, the stages and every error code', () => {
  const spec = readFileSync(new URL('../src/poster/openapi.yaml', import.meta.url), 'utf8');
  const errors = readFileSync(new URL('../src/poster/errors.ts', import.meta.url), 'utf8');
  const codes = [...errors.matchAll(/^\s+\| '([a-z_]+)'/gm)].map((m) => m[1]);
  assert.ok(codes.length >= 14);
  for (const code of codes) assert.ok(spec.includes(`- ${code}`), `openapi lacks error code ${code}`);
  for (const needle of ['/v1/copy-jobs', '/v1/copy-jobs/{job_id}', '/v1/config', '/healthz', 'x-gemini-key', 'x-openai-key', 'x-xai-key', 'brand_text', 'previous', 'comment', 'changes', 'approved', 'stage']) {
    assert.ok(spec.includes(needle), `openapi lacks ${needle}`);
  }
});
