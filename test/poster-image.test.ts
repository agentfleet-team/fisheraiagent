import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { Resvg } from '@resvg/resvg-js';
import { test } from 'node:test';
import { createAuth, createOidcClient } from '../src/auth.js';
import { decodeRaster, FONT_FILES, imageDims, posterSvg, renderPoster } from '../src/poster/compose.js';
import {
  approvedCopyHash,
  parseImageJobRequest,
  PROVIDERS,
  sniffMime,
  type Provider,
} from '../src/poster/contract.js';
import { DEFAULT_FORMAT_ID, FORMATS } from '../src/poster/formats.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { createPosterService } from '../src/poster/service.js';
import { fakeImageProviderFetch, type FakeImageCall } from './fakes-poster.js';
import { cookiePair, FakeOidcProvider, freePort } from './fakes.js';
import { TEST_DRAFT, TEST_LOGO, TEST_PICTURE, TEST_PICTURE_B64 } from './poster-image-helpers.js';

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

test('leak check negative control: assertNoLeak fails on a seeded key', () => {
  assert.throws(
    () => assertNoLeak(`{"header":"${KEYS.openai}"}`, [KEYS.openai], 'seeded'),
    /seeded holds SEED-OPENAI/,
  );
  assertNoLeak('clean haystack', [KEYS.openai], 'clean');
});

const FMT = FORMATS[DEFAULT_FORMAT_ID];

// A picture the cover crop can fill the canvas from, and a logo exactly the
// format's logo box side: at s = 1 the logo lands unscaled — pixel equality
// is real.
const BIG_PICTURE = Buffer.from(
  new Resvg(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1264"><rect width="800" height="1264" fill="#204060"/></svg>',
  )
    .render()
    .asPng(),
);
const BIG_LOGO = Buffer.from(
  new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${FMT.logo.side}" height="${FMT.logo.side}">` +
      `<rect x="${FMT.logo.side * 0.1}" y="${FMT.logo.side * 0.1}" width="${FMT.logo.side * 0.8}" height="${FMT.logo.side * 0.8}" fill="#ee886f"/>` +
      `<rect x="${FMT.logo.side * 0.4}" y="${FMT.logo.side * 0.4}" width="${FMT.logo.side * 0.2}" height="${FMT.logo.side * 0.2}" fill="#0b1d35"/></svg>`,
  )
    .render()
    .asPng(),
);

// --- contract ----------------------------------------------------------

test('image contract: the approval hash is the sha256 of the canonical Markdown', () => {
  const hash = approvedCopyHash(TEST_DRAFT);
  assert.match(hash, /^[0-9a-f]{64}$/);
  // Same bytes in, same hash out; one changed byte flips it.
  assert.equal(hash, approvedCopyHash({ ...TEST_DRAFT }));
  assert.notEqual(hash, approvedCopyHash({ ...TEST_DRAFT, cta: '現在訂購。' }));
});

test('image contract: the schema needs the approved hash and rejects extra or bad fields', () => {
  const base = {
    copy: TEST_DRAFT,
    approved_hash: approvedCopyHash(TEST_DRAFT),
    brand_text: BRAND,
    provider: 'gemini',
  };
  assert.ok(parseImageJobRequest(base));
  const bad: unknown[] = [
    { ...base, approved_hash: 'not-a-hash' },
    { ...base, approved_hash: approvedCopyHash({ ...TEST_DRAFT, cta: 'x' }).replace(/./g, 'z') },
    { ...base, copy: { ...TEST_DRAFT, extra: 1 } },
    { ...base, logo: { mime_type: 'image/gif', data: 'AAAA' } },
    { ...base, logo: { mime_type: 'image/png', data: 'not base64!' } },
    { ...base, photos: Array.from({ length: 7 }, () => ({ mime_type: 'image/png', data: 'AA==' })) },
    { ...base, text_mode: 'fancy' },
  ];
  for (const body of bad) assert.equal(parseImageJobRequest(body), undefined, JSON.stringify(body).slice(0, 70));
  // Optional fields are optional.
  assert.ok(parseImageJobRequest({ ...base, text_mode: 'model' }));
});

test('sniffMime: magic bytes decide; wrong or short data is undefined', () => {
  assert.equal(sniffMime(TEST_PICTURE), 'image/png');
  assert.equal(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0])), 'image/jpeg');
  assert.equal(sniffMime(Buffer.from('RIFFxxxxWEBPvp8 ', 'ascii')), 'image/webp');
  assert.equal(sniffMime(Buffer.from('GIF89a')), undefined);
  assert.equal(sniffMime(Buffer.alloc(2)), undefined);
});

// --- compose ------------------------------------------------------------

test('compose: the placed logo is pixel-identical to the upload (s = 1)', () => {
  const poster = renderPoster({
    picture: { data: BIG_PICTURE, mime_type: 'image/png' },
    copy: TEST_DRAFT,
    logo: { data: BIG_LOGO, mime_type: 'image/png' },
    text_mode: 'compose',
    format: FMT,
  });
  const out = decodeRaster(poster.png, 'image/png');
  const want = decodeRaster(BIG_LOGO, 'image/png');
  const box = FMT.logo;
  for (let y = 0; y < box.side; y++) {
    for (let x = 0; x < box.side; x++) {
      const li = (y * box.side + x) * 4;
      const pi = ((box.y + y) * out.width + (box.x + x)) * 4;
      const la = want.pixels[li + 3] ?? 0;
      if (la === 255) {
        assert.deepEqual(
          [out.pixels[pi], out.pixels[pi + 1], out.pixels[pi + 2], out.pixels[pi + 3]],
          [want.pixels[li], want.pixels[li + 1], want.pixels[li + 2], 255],
          `pixel ${x},${y} differs`,
        );
      } else if (la === 0) {
        // Fully transparent logo pixels leave the navy picture behind.
        assert.equal(out.pixels[pi], 0x20, `transparent pixel ${x},${y} is not the picture`);
      }
    }
  }
});

test('compose: no frame, border or box around the logo', () => {
  const svg = posterSvg({
    picture: { data: TEST_PICTURE, mime_type: 'image/png' },
    copy: TEST_DRAFT,
    logo: { data: TEST_LOGO, mime_type: 'image/png' },
    text_mode: 'compose',
    format: FMT,
  });
  assert.ok(!svg.includes('stroke'), svg);
  assert.ok(svg.includes('preserveAspectRatio="xMidYMid meet"'));
});

test('compose: the bundled fonts draw real CJK glyphs', () => {
  const poster = renderPoster({
    picture: { data: BIG_PICTURE, mime_type: 'image/png' },
    copy: TEST_DRAFT,
    logo: undefined,
    text_mode: 'compose',
    format: FMT,
  });
  const out = decodeRaster(poster.png, 'image/png');
  // Text is drawn near-white (#f5efe3) on the navy picture: count light
  // pixels in the lower half — glyphs from the bundled font must exist.
  let light = 0;
  for (let y = Math.floor(out.height * 0.5); y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const i = (y * out.width + x) * 4;
      if ((out.pixels[i] ?? 0) > 0xd0 && (out.pixels[i + 1] ?? 0) > 0xd0 && (out.pixels[i + 2] ?? 0) > 0xd0) light += 1;
    }
  }
  assert.ok(light > 500, `only ${light} light pixels — the font drew nothing`);
  // The two static instances are on disk for the container.
  for (const f of FONT_FILES) assert.ok(readFileSync(f).length > 100_000, f);
});

test('compose: text_mode model draws no text layer; a missing logo is just absent', () => {
  const modelSvg = posterSvg({
    picture: { data: TEST_PICTURE, mime_type: 'image/png' },
    copy: TEST_DRAFT,
    logo: { data: TEST_LOGO, mime_type: 'image/png' },
    text_mode: 'model',
    format: FMT,
  });
  assert.ok(!modelSvg.includes('<text'));
  // Compose mode without a logo still renders.
  const poster = renderPoster({
    picture: { data: TEST_PICTURE, mime_type: 'image/png' },
    copy: TEST_DRAFT,
    text_mode: 'compose',
    format: FMT,
  });
  assert.ok(poster.png.length > 0);
  assert.deepEqual(imageDims(poster.png), FMT.canvas);
});

test('compose: unreadable picture bytes are compose_failed', () => {
  assert.throws(
    () =>
      renderPoster({
        picture: { data: Buffer.from('not an image'), mime_type: 'image/png' },
        copy: TEST_DRAFT,
        text_mode: 'compose',
        format: FMT,
      }),
    { code: 'compose_failed' },
  );
});

// --- image provider adapters against their strict fakes ------------------

const JPEG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]).toString('base64');

for (const provider of PROVIDERS) {
  test(`image port ${provider}: a picture call passes the fake's request checks`, async () => {
    const calls: FakeImageCall[] = [];
    const model = createImageModel({
      provider,
      apiKey: KEYS[provider],
      model: MODELS[provider],
      fetchImpl: fakeImageProviderFetch(
        { provider, apiKey: KEYS[provider], images: [JPEG_B64], calls },
        MODELS[provider],
      ),
    });
    const out = await model({
      prompt: 'draw a poster background',
      references: [{ mime_type: 'image/png', data: TEST_LOGO }],
    });
    assert.equal(out.mime_type, 'image/jpeg');
    assert.equal(calls.length, 1);
    assertNoLeak(JSON.stringify(calls[0]), PROVIDERS.filter((p) => p !== provider).map((p) => KEYS[p]), `${provider} call`);
  });
}

test('image port: the gemini adapter asks for image/jpeg only', async () => {
  const calls: FakeImageCall[] = [];
  const model = createImageModel({
    provider: 'gemini',
    apiKey: KEYS.gemini,
    model: MODELS.gemini,
    fetchImpl: fakeImageProviderFetch({ provider: 'gemini', apiKey: KEYS.gemini, images: [JPEG_B64], calls }, MODELS.gemini),
  });
  await model({ prompt: 'p', references: [] });
  const fmt = JSON.parse(calls[0]?.body ?? '{}').response_format;
  assert.equal(fmt.mime_type, 'image/jpeg');
});

// --- the image fakes reject what the real APIs reject (proof they fail) ---

async function rawImageCall(provider: Provider, url: string, body: unknown, key = KEYS[provider]): Promise<number> {
  const f = fakeImageProviderFetch({ provider, apiKey: KEYS[provider], images: [JPEG_B64], calls: [] }, MODELS[provider]);
  const headers: Record<string, string> =
    provider === 'gemini'
      ? { 'x-goog-api-key': key, 'Api-Revision': '2026-05-20' }
      : { authorization: `Bearer ${key}` };
  const res = await f(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return res.status;
}

test('image fakes: gemini rejects image/png output (the live API does too), unknown fields and a wrong revision', async () => {
  const url = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  const ok = {
    model: MODELS.gemini,
    input: [{ type: 'text', text: 'p' }],
    response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: '2:3', image_size: '1K' },
  };
  assert.equal(await rawImageCall('gemini', url, ok), 200);
  assert.equal(
    await rawImageCall('gemini', url, { ...ok, response_format: { ...ok.response_format, mime_type: 'image/png' } }),
    400,
  );
  assert.equal(await rawImageCall('gemini', url, { ...ok, model: 'other' }), 400);
  assert.equal(await rawImageCall('gemini', url, { ...ok, extra_field: 1 }), 400);
  assert.equal(await rawImageCall('gemini', 'https://generativelanguage.googleapis.com/v1beta/models/x:generateContent', ok), 400);
  const noRev = await fakeImageProviderFetch(
    { provider: 'gemini', apiKey: KEYS.gemini, images: [JPEG_B64], calls: [] },
    MODELS.gemini,
  )(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': KEYS.gemini },
    body: JSON.stringify(ok),
  });
  assert.equal(noRev.status, 400);
});

test('image fakes: openai rejects images on generations, bad size and a non-image data URL', async () => {
  const gen = 'https://api.openai.com/v1/images/generations';
  const edits = 'https://api.openai.com/v1/images/edits';
  const ok = { model: MODELS.openai, prompt: 'p', size: '1024x1536', quality: 'medium', output_format: 'png', n: 1 };
  assert.equal(await rawImageCall('openai', gen, ok), 200);
  assert.equal(await rawImageCall('openai', gen, { ...ok, images: [{ image_url: 'data:image/png;base64,AAAA' }] }), 400);
  assert.equal(await rawImageCall('openai', edits, { ...ok, images: [{ image_url: 'data:image/png;base64,AAAA' }] }), 200);
  assert.equal(await rawImageCall('openai', edits, { ...ok }), 400);
  assert.equal(await rawImageCall('openai', edits, { ...ok, images: [{ image_url: 'https://x/y.png' }] }), 400);
  assert.equal(await rawImageCall('openai', gen, { ...ok, size: '2000x2000' }), 400);
  assert.equal(await rawImageCall('openai', gen, ok, KEYS.gemini), 401);
});

test('image fakes: xai rejects url edits without images, bad resolution and a wrong path', async () => {
  const gen = 'https://api.x.ai/v1/images/generations';
  const edits = 'https://api.x.ai/v1/images/edits';
  const ok = {
    model: MODELS.xai,
    prompt: 'p',
    n: 1,
    aspect_ratio: '2:3',
    resolution: '1k',
    quality: 'medium',
    response_format: 'b64_json',
  };
  assert.equal(await rawImageCall('xai', gen, ok), 200);
  assert.equal(await rawImageCall('xai', gen, { ...ok, resolution: '4k' }), 400);
  assert.equal(await rawImageCall('xai', gen, { ...ok, response_format: 'png' }), 400);
  assert.equal(await rawImageCall('xai', edits, ok), 400);
  assert.equal(await rawImageCall('xai', 'https://api.x.ai/v1/chat/completions', ok), 400);
});

test('image port: xai url fallback fetches the returned image URL', async () => {
  const pngB64 = TEST_PICTURE_B64;
  const calls: FakeImageCall[] = [];
  const model = createImageModel({
    provider: 'xai',
    apiKey: KEYS.xai,
    model: MODELS.xai,
    fetchImpl: fakeImageProviderFetch(
      { provider: 'xai', apiKey: KEYS.xai, images: [`url:https://api.x.ai/img/1.png`], urlImage: pngB64, calls },
      MODELS.xai,
    ),
  });
  const out = await model({ prompt: 'p', references: [] });
  assert.equal(out.mime_type, 'image/png');
  assert.equal(calls.length, 2);
});

test('image port: a wrong key is key_rejected on every provider', async () => {
  for (const provider of PROVIDERS) {
    const model = createImageModel({
      provider,
      apiKey: 'WRONG',
      model: MODELS[provider],
      fetchImpl: fakeImageProviderFetch({ provider, apiKey: KEYS[provider], images: [JPEG_B64], calls: [] }, MODELS[provider]),
    });
    await assert.rejects(model({ prompt: 'p', references: [] }), { code: 'key_rejected' });
  }
});

// --- the image job through the service -------------------------------------

interface Harness {
  base: string;
  cookie: string;
  logs: string[];
  calls: FakeImageCall[];
  close: () => Promise<void>;
}

async function startImageService(): Promise<Harness> {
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

async function postImage(h: Harness, body: unknown, provider: Provider = 'gemini'): Promise<{ status: number; body: any }> {
  const res = await fetch(`${h.base}/v1/image-jobs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: h.cookie, [KEY_HEADER[provider]]: KEYS[provider] },
    body: JSON.stringify(body),
  });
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

const jobBody = (over: Record<string, unknown> = {}) => ({
  copy: TEST_DRAFT,
  approved_hash: approvedCopyHash(TEST_DRAFT),
  brief: BRIEF,
  brand_text: BRAND,
  provider: 'gemini',
  ...over,
});

test('image job: only the approved copy can render — a wrong hash is unapproved_copy', async () => {
  const h = await startImageService();
  try {
    const bad = await postImage(h, jobBody({ approved_hash: '0'.repeat(64) }));
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'unapproved_copy');
    // A copy that differs from the hash it claims is also refused.
    const drifted = await postImage(h, jobBody({ copy: { ...TEST_DRAFT, cta: 'X' } }));
    assert.equal(drifted.status, 400);
    assert.equal(drifted.body.error.code, 'unapproved_copy');
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

test('image job: a full request returns a PNG, stage image, and picture+compose log nodes', async () => {
  const h = await startImageService();
  try {
    const submitted = await postImage(
      h,
      jobBody({
        provider: 'openai',
        logo: { mime_type: 'image/png', data: TEST_LOGO.toString('base64') },
        photos: [{ mime_type: 'image/png', data: TEST_PICTURE_B64 }],
      }),
      'openai',
    );
    assert.equal(submitted.status, 202);
    const job = await pollImage(h, submitted.body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(job.stage, 'image');
    assert.equal(job.provider, 'openai');
    assert.equal(job.result.mime_type, 'image/png');
    assert.deepEqual(job.result.gaps, []);
    const png = Buffer.from(job.result.png, 'base64');
    assert.deepEqual(imageDims(png), { width: job.result.width, height: job.result.height });
    // The reference images went to the provider; the key did not go to the logs.
    const wire = JSON.parse(h.calls[0]?.body ?? '{}');
    assert.ok(Array.isArray(wire.images) && wire.images.length === 2, JSON.stringify(wire).slice(0, 200));
    const nodes = h.logs.map((l) => JSON.parse(l)).filter((l) => l.node).map((l) => `${l.event}:${l.node}`);
    for (const want of ['node_start:picture', 'node_end:picture', 'node_start:compose', 'node_end:compose']) {
      assert.ok(nodes.includes(want), `missing ${want} in ${nodes.join(',')}`);
    }
    assertNoLeak(h.logs.join('\n'), [KEYS.openai, KEYS.gemini, KEYS.xai], 'logs');
  } finally {
    await h.close();
  }
});

test('image job: text_mode model sends no logo to the model; code still places it', async () => {
  const h = await startImageService();
  try {
    const logo = { mime_type: 'image/png', data: TEST_LOGO.toString('base64') };
    const photo = { mime_type: 'image/png', data: TEST_PICTURE_B64 };
    const submitted = await postImage(h, jobBody({ provider: 'openai', text_mode: 'model', logo, photos: [photo] }), 'openai');
    assert.equal(submitted.status, 202);
    const job = await pollImage(h, submitted.body.job_id);
    assert.equal(job.status, 'done');
    const wire = JSON.parse(h.calls[0]?.body ?? '{}');
    assert.equal(wire.images.length, 1, 'only the photo is a reference');
    assert.ok(wire.images[0].image_url.includes(TEST_PICTURE_B64));
    assert.ok(!JSON.stringify(wire).includes(TEST_LOGO.toString('base64')), 'logo bytes reached the model');
    assert.ok(!/logo/i.test(wire.prompt), 'prompt has a logo instruction');
    const png = Buffer.from(job.result.png, 'base64');
    const picture = { data: TEST_PICTURE, mime_type: 'image/png' as const };
    const withLogo = renderPoster({ picture, copy: TEST_DRAFT, logo: { data: TEST_LOGO, mime_type: 'image/png' }, text_mode: 'model', format: FMT });
    const without = renderPoster({ picture, copy: TEST_DRAFT, text_mode: 'model', format: FMT });
    assert.ok(withLogo.png.equals(png), 'composed PNG lacks the placed logo');
    assert.ok(!without.png.equals(png));
  } finally {
    await h.close();
  }
});

test('image job: missing logo and photos still render; the gaps are listed', async () => {
  const h = await startImageService();
  try {
    const submitted = await postImage(h, jobBody());
    assert.equal(submitted.status, 202);
    const job = await pollImage(h, submitted.body.job_id);
    assert.equal(job.status, 'done');
    assert.deepEqual(job.result.gaps.sort(), ['logo', 'photos']);
    assert.ok(Buffer.from(job.result.png, 'base64').length > 0);
  } finally {
    await h.close();
  }
});

test('image job: asset bytes that fail the sniff are invalid_request', async () => {
  const h = await startImageService();
  try {
    const gif = { mime_type: 'image/png', data: Buffer.from('GIF89a').toString('base64') };
    const r1 = await postImage(h, jobBody({ logo: gif }));
    assert.equal(r1.status, 400);
    assert.equal(r1.body.error.code, 'invalid_request');
    const r2 = await postImage(h, jobBody({ photos: [{ mime_type: 'image/jpeg', data: TEST_PICTURE_B64 }] }));
    assert.equal(r2.status, 400);
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

test('image job: no session is 401; a crossed key header is invalid_request', async () => {
  const h = await startImageService();
  try {
    const noAuth = await fetch(`${h.base}/v1/image-jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gemini-key': KEYS.gemini },
      body: JSON.stringify(jobBody()),
    });
    assert.equal(noAuth.status, 401);
    const crossed = await fetch(`${h.base}/v1/image-jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: h.cookie, 'x-gemini-key': KEYS.gemini, 'x-openai-key': KEYS.openai },
      body: JSON.stringify(jobBody()),
    });
    assert.equal(crossed.status, 400);
    assert.equal(((await crossed.json()) as any).error.code, 'invalid_request');
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});
