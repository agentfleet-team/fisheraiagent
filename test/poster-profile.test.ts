// Brand profile (agentfleet-team/fisheraiagent#157): the member's tenant
// data as one structured object on both job contracts — additive, every
// field optional, strict on every level. The service validates the shape,
// reads no field itself, and on an image job treats the profile's logo and
// photos as the job's own when the job does not name them (the job's own
// fields always win). The stored version record keeps
// picture_prompt_version and a recompose echoes it back — the boundary the
// ticket comment assigns this zone while #156 owns the prompt side.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { test } from 'node:test';
import { createAuth, createOidcClient } from '../src/auth.js';
import {
  approvedCopyHash,
  BRAND_LOCALES,
  INDUSTRY_IDS,
  parseCopyJobRequest,
  parseImageJobRequest,
  type Provider,
} from '../src/poster/contract.js';
import { DEFAULT_FORMAT_ID, FORMATS } from '../src/poster/formats.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { createPosterService } from '../src/poster/service.js';
import { fakeImageProviderFetch, type FakeImageCall } from './fakes-poster.js';
import { cookiePair, FakeOidcProvider, freePort } from './fakes.js';
import { TEST_DRAFT, TEST_LOGO, TEST_PICTURE_B64 } from './poster-image-helpers.js';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/poster/${name}`, import.meta.url), 'utf8');
const BRIEF = fixture('brief.txt').trim();
const BRAND = fixture('brand.txt');

const MODELS: Record<Provider, string> = { gemini: 'gem-img-model', openai: 'oai-img-model', xai: 'xai-img-model' };
const KEYS: Record<Provider, string> = {
  gemini: 'SEED-GEMINI-KEY-1a2b3c',
  openai: 'SEED-OPENAI-KEY-4d5e6f',
  xai: 'SEED-XAI-KEY-7a8b9c',
};
const KEY_HEADER: Record<Provider, string> = { gemini: 'x-gemini-key', openai: 'x-openai-key', xai: 'x-xai-key' };

function assertNoLeak(haystack: string, needles: string[], where: string): void {
  for (const needle of needles) {
    assert.ok(!haystack.includes(needle), `${where} holds ${needle.slice(0, 12)}…`);
  }
}

const STORY = 'SEED-STORY-zx41 the brand stands for slow cooking';
const PROFILE = {
  story: STORY,
  products: [
    { name: '招牌麻辣鍋', contents: ['牛油', '花椒', '辣椒'] },
    { name: '菜盤', contents: ['高麗菜', '金針菇'] },
  ],
  audience: [{ name: '上班族', cares: '快速方便', pain: '怕踩雷' }],
  colours: ['#0b2d50', '#ee886f', '#ffffff'],
  logo: { mime_type: 'image/png', data: TEST_LOGO.toString('base64') },
  photos: [{ mime_type: 'image/png', data: TEST_PICTURE_B64, product: '招牌麻辣鍋' }],
};
const copyBase = { brief: BRIEF, brand_text: BRAND, provider: 'gemini' };
const imgBase = {
  copy: TEST_DRAFT,
  approved_hash: approvedCopyHash(TEST_DRAFT),
  brand_text: BRAND,
  provider: 'gemini',
};

// --- contract ----------------------------------------------------------

test('profile contract: a full brand_profile parses on copy and image requests; absent still parses', () => {
  assert.ok(parseCopyJobRequest({ ...copyBase, brand_profile: PROFILE }));
  assert.ok(parseCopyJobRequest(copyBase), 'a brand_text-only request keeps working');
  assert.ok(parseCopyJobRequest({ ...copyBase, brand_profile: {} }), 'an empty profile is a valid profile');
  // A copy revision takes the same field through the extended schema.
  assert.ok(
    parseCopyJobRequest({ ...copyBase, brand_profile: PROFILE, previous: TEST_DRAFT, comment: 'shorter' }),
    'revise request',
  );
  assert.ok(parseImageJobRequest({ ...imgBase, brand_profile: PROFILE }));
});

test('profile contract: industry and locale ids parse on both jobs and unknown ids are refused', () => {
  assert.deepEqual(INDUSTRY_IDS, [
    'general',
    'food',
    'lodging',
    'retail',
    'construction',
    'manufacturing',
    'interior-design',
    'professional-services',
  ]);
  assert.deepEqual(BRAND_LOCALES, ['zh-TW', 'zh-CN', 'en']);
  const profile = { industry: 'construction', locale: 'zh-CN' };
  const copy = parseCopyJobRequest({ ...copyBase, brand_profile: profile });
  assert.equal(copy?.brand_profile?.industry, 'construction');
  assert.equal(copy?.brand_profile?.locale, 'zh-CN');
  const revise = parseCopyJobRequest({ ...copyBase, brand_profile: profile, previous: TEST_DRAFT, comment: 'shorter' });
  assert.equal(revise?.brand_profile?.industry, 'construction');
  assert.equal(revise?.brand_profile?.locale, 'zh-CN');
  const image = parseImageJobRequest({ ...imgBase, brand_profile: profile });
  assert.equal(image?.brand_profile?.industry, 'construction');
  assert.equal(image?.brand_profile?.locale, 'zh-CN');
  for (const badProfile of [
    { industry: 'software' },
    { industry: 'food-and-beverage' },
    { locale: 'en-US' },
    { industry: 'construction', locale: 'zh' },
  ]) {
    assert.equal(parseCopyJobRequest({ ...copyBase, brand_profile: badProfile }), undefined, JSON.stringify(badProfile));
    assert.equal(parseImageJobRequest({ ...imgBase, brand_profile: badProfile }), undefined, JSON.stringify(badProfile));
  }
});

test('profile contract: shape and size violations are refused at every level', () => {
  const named = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, contents: ['c'] }));
  const bad: unknown[] = [
    { ...copyBase, brand_profile: { wat: 1 } },
    { ...copyBase, brand_profile: 'story' },
    { ...copyBase, brand_profile: { story: 42 } },
    { ...copyBase, brand_profile: { products: named(21) } },
    { ...copyBase, brand_profile: { products: [{ name: 'p', contents: [] }, { extra: 1, name: 'q', contents: [] }] } },
    { ...copyBase, brand_profile: { products: [{ name: 'p' }] } },
    { ...copyBase, brand_profile: { products: [{ name: 'x'.repeat(121), contents: [] }] } },
    { ...copyBase, brand_profile: { products: [{ name: 'p', contents: Array.from({ length: 21 }, () => 'c') }] } },
    { ...copyBase, brand_profile: { products: [{ name: 'p', contents: ['x'.repeat(201)] }] } },
    { ...copyBase, brand_profile: { audience: Array.from({ length: 11 }, (_, i) => ({ name: `a${i}` })) } },
    { ...copyBase, brand_profile: { audience: [{ name: 'a', cares: 'x'.repeat(301) }] } },
    { ...copyBase, brand_profile: { audience: [{ name: 'a', pain: 'x'.repeat(301) }] } },
    { ...copyBase, brand_profile: { audience: [{ name: 'a', extra: 1 }] } },
    { ...copyBase, brand_profile: { colours: ['#0b2d50', '#ee886f', '#ffffff', '#000000'] } },
    { ...copyBase, brand_profile: { colours: ['red'] } },
    { ...copyBase, brand_profile: { colours: ['#fff'] } },
    { ...copyBase, brand_profile: { logo: { mime_type: 'image/gif', data: 'AA==' } } },
    { ...copyBase, brand_profile: { photos: Array.from({ length: 7 }, () => ({ mime_type: 'image/png', data: 'AA==' })) } },
    { ...copyBase, brand_profile: { photos: [{ mime_type: 'image/png', data: 'AA==', product: 'x'.repeat(121) }] } },
    { ...copyBase, brand_profile: { photos: [{ mime_type: 'image/png', data: 'AA==', extra: 1 }] } },
  ];
  for (const body of bad) {
    assert.equal(parseCopyJobRequest(body), undefined, JSON.stringify(body).slice(0, 90));
    assert.equal(parseImageJobRequest({ ...imgBase, brand_profile: (body as any).brand_profile }), undefined);
  }
});

test('profile contract: picture_prompt_version on a previous version parses; bad records are refused', () => {
  const V1 = {
    picture: { mime_type: 'image/png', data: TEST_PICTURE_B64 },
    copy: TEST_DRAFT,
    approved_hash: approvedCopyHash(TEST_DRAFT),
    format: DEFAULT_FORMAT_ID,
    layout: 'full-bleed-bottom-band',
    text_mode: 'compose',
    comment: null,
    parent: null,
  };
  const record = { id: 'pic-prompt-v1', date: '2026-01-02', lessons: 'https://example.test/lessons' };
  assert.ok(parseImageJobRequest({ ...imgBase, previous: { ...V1, picture_prompt_version: record } }));
  assert.ok(parseImageJobRequest({ ...imgBase, previous: V1 }), 'absent stays valid');
  const bad: unknown[] = [
    { ...imgBase, previous: { ...V1, picture_prompt_version: { id: 'x'.repeat(41), date: 'd', lessons: 'l' } } },
    { ...imgBase, previous: { ...V1, picture_prompt_version: { id: 'i', date: 'x'.repeat(11), lessons: 'l' } } },
    { ...imgBase, previous: { ...V1, picture_prompt_version: { id: 'i', date: 'd', lessons: 'x'.repeat(301) } } },
    { ...imgBase, previous: { ...V1, picture_prompt_version: { id: 'i', date: 'd' } } },
    { ...imgBase, previous: { ...V1, picture_prompt_version: { id: 'i', date: 'd', lessons: 'l', extra: 1 } } },
    { ...imgBase, previous: { ...V1, picture_prompt_version: 'v1' } },
  ];
  for (const body of bad) assert.equal(parseImageJobRequest(body), undefined, JSON.stringify(body).slice(0, 90));
});

// --- the service ----------------------------------------------------------

interface Harness {
  base: string;
  cookie: string;
  logs: string[];
  calls: FakeImageCall[];
  close: () => Promise<void>;
}

async function startService(): Promise<Harness> {
  const oidc = new FakeOidcProvider();
  await oidc.start();
  const port = await freePort();
  const logs: string[] = [];
  const calls: FakeImageCall[] = [];
  const invited = new Set(['alice@example.com']);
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
    modelFactory: () => async () => '',
    imageModelFactory: (provider, apiKey) =>
      createImageModel({
        provider,
        apiKey,
        model: MODELS[provider],
        fetchImpl: fakeImageProviderFetch({ provider, apiKey: KEYS[provider], images: [TEST_PICTURE_B64], calls }, MODELS[provider]),
      }),
    logSink: (line) => logs.push(line),
    commit: 'test-commit',
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  oidc.email = 'alice@example.com';
  const login = await fetch(`http://127.0.0.1:${port}/auth/login`, { redirect: 'manual' });
  const authorize = await fetch(login.headers.get('location') ?? '', { redirect: 'manual' });
  const callback = await fetch(authorize.headers.get('location') ?? '', {
    redirect: 'manual',
    headers: { cookie: cookiePair(login.headers.get('set-cookie') ?? '') },
  });
  const cookie = cookiePair(callback.headers.getSetCookie().find((x) => x.startsWith('af_session=')) ?? '');
  return {
    base: `http://127.0.0.1:${port}`,
    cookie,
    logs,
    calls,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await oidc.stop();
    },
  };
}

// `key` false means no provider key header at all — the recompose path.
async function postImage(
  h: Harness,
  body: unknown,
  provider: Provider = 'gemini',
  key = true,
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { 'content-type': 'application/json', cookie: h.cookie };
  if (key) headers[KEY_HEADER[provider]] = KEYS[provider];
  const res = await fetch(`${h.base}/v1/image-jobs`, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

async function pollImage(h: Harness, id: string): Promise<any> {
  for (let i = 0; i < 500; i++) {
    const res = await fetch(`${h.base}/v1/image-jobs/${id}`, { headers: { cookie: h.cookie } });
    const body: any = await res.json();
    assert.equal(res.status, 200);
    if (body.status === 'done' || body.status === 'failed') return body;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('image job did not finish in time');
}

const jobBody = (over: Record<string, unknown> = {}) => ({ ...imgBase, brief: BRIEF, ...over });

test('profile config: /v1/config advertises the profile limits', async () => {
  const h = await startService();
  try {
    const res = await fetch(`${h.base}/v1/config`, { headers: { cookie: h.cookie } });
    const body: any = await res.json();
    assert.equal(res.status, 200);
    for (const name of ['max_products', 'max_product_contents', 'max_audience_segments', 'max_audience_chars', 'max_colours']) {
      assert.equal(typeof body.limits[name], 'number', `limits lacks ${name}`);
    }
  } finally {
    await h.close();
  }
});

test('profile copy job: a brand_profile body is accepted; a bad shape is invalid_request before a job exists', async () => {
  const h = await startService();
  try {
    const ok = await fetch(`${h.base}/v1/copy-jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: h.cookie, 'x-gemini-key': KEYS.gemini },
      body: JSON.stringify({ ...copyBase, brand_profile: PROFILE }),
    });
    assert.equal(ok.status, 202);
    const bad = await fetch(`${h.base}/v1/copy-jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: h.cookie, 'x-gemini-key': KEYS.gemini },
      body: JSON.stringify({ ...copyBase, brand_profile: { colours: ['red'] } }),
    });
    assert.equal(bad.status, 400);
    assert.equal(((await bad.json()) as any).error.code, 'invalid_request');
    // No profile field reaches the logs — the story seed proves the scan can fail.
    assert.throws(() => assertNoLeak(STORY, [STORY], 'seeded'));
    assertNoLeak(h.logs.join('\n'), [STORY], 'logs');
  } finally {
    await h.close();
  }
});

test('profile image job: the profile supplies logo and photos when the job does not; no gaps, no bytes in logs', async () => {
  const h = await startService();
  try {
    const submitted = await postImage(
      h,
      jobBody({
        provider: 'openai',
        brand_profile: {
          story: STORY,
          logo: { mime_type: 'image/png', data: TEST_LOGO.toString('base64') },
          photos: [{ mime_type: 'image/png', data: TEST_PICTURE_B64, product: '招牌麻辣鍋' }],
        },
      }),
      'openai',
    );
    assert.equal(submitted.status, 202);
    const job = await pollImage(h, submitted.body.job_id);
    assert.equal(job.status, 'done');
    assert.deepEqual(job.result.gaps, []);
    // The profile photo rode to the model as the product reference (the logo
    // is placed by code, never sent — the #156 boundary).
    const wire = JSON.parse(h.calls[0]?.body ?? '{}');
    assert.ok(Array.isArray(wire.images) && wire.images.length === 1, JSON.stringify(wire).slice(0, 200));
    assert.ok(JSON.stringify(wire.images).includes(TEST_PICTURE_B64));
    // Neither the story nor the photo bytes reach the logs; the seeded check proves it can fail.
    assert.throws(() => assertNoLeak(TEST_PICTURE_B64, [TEST_PICTURE_B64], 'seeded'));
    assertNoLeak(h.logs.join('\n'), [STORY, TEST_PICTURE_B64, KEYS.openai], 'logs');
  } finally {
    await h.close();
  }
});

test('profile image job: the job’s own assets win over the profile’s', async () => {
  const h = await startService();
  try {
    // The job names one photo; the profile names another. Only the job's may
    // reach the model.
    const ownB64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]).toString('base64');
    const own = { mime_type: 'image/jpeg', data: ownB64 };
    const submitted = await postImage(
      h,
      jobBody({
        provider: 'openai',
        photos: [own],
        brand_profile: { photos: [{ mime_type: 'image/png', data: TEST_PICTURE_B64, product: 'p' }] },
      }),
      'openai',
    );
    assert.equal(submitted.status, 202);
    const job = await pollImage(h, submitted.body.job_id);
    assert.equal(job.status, 'done');
    const wire = JSON.parse(h.calls[0]?.body ?? '{}');
    const refs = JSON.stringify(wire.images ?? []);
    assert.ok(refs.includes(own.data), 'the job’s photo is the reference');
    assert.ok(!refs.includes(TEST_PICTURE_B64), 'the profile photo was sent alongside the job’s own');
    assertNoLeak(h.logs.join('\n'), [ownB64, TEST_PICTURE_B64], 'logs');
  } finally {
    await h.close();
  }
});

test('profile image job: profile asset bytes that fail the sniff are invalid_request', async () => {
  const h = await startService();
  try {
    const bad = await postImage(
      h,
      jobBody({ brand_profile: { photos: [{ mime_type: 'image/jpeg', data: TEST_PICTURE_B64 }] } }),
    );
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'invalid_request');
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

test('profile versions: a recompose echoes the previous version’s picture_prompt_version', async () => {
  const h = await startService();
  try {
    const first = await postImage(h, jobBody());
    assert.equal(first.status, 202);
    const job1 = await pollImage(h, first.body.job_id);
    assert.equal(job1.status, 'done');
    const record = { id: 'pic-prompt-v1', date: '2026-01-02', lessons: 'https://example.test/lessons' };
    const previous = {
      picture: job1.result.picture,
      copy: TEST_DRAFT,
      approved_hash: approvedCopyHash(TEST_DRAFT),
      format: job1.result.format,
      layout: job1.result.layout,
      text_mode: 'compose',
      comment: null,
      parent: null,
      picture_prompt_version: record,
    };
    const r = await postImage(h, jobBody({ previous, copy: { ...TEST_DRAFT, headline: '新的標題' }, approved_hash: approvedCopyHash({ ...TEST_DRAFT, headline: '新的標題' }) }), 'gemini', false);
    assert.equal(r.status, 202);
    const job2 = await pollImage(h, r.body.job_id);
    assert.equal(job2.status, 'done');
    assert.deepEqual(job2.result.picture_prompt_version, record);
    // A fresh job carries the prompt module's own record; a recompose echoes
    // the version's, never a new one.
    assert.ok(job1.result.picture_prompt_version?.id);
    assert.notEqual(job1.result.picture_prompt_version.id, record.id);
    assert.equal(h.calls.length, 1, 'a recompose called a provider');
  } finally {
    await h.close();
  }
});
