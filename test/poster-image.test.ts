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
import { activeTemplates, LEGACY_TEMPLATE_ID, TEMPLATES } from '../src/poster/templates.js';
import { buildImagePrompt, PICTURE_PROMPT_VERSION } from '../src/poster/imageprompt.js';
import { industryRow, subjectFor } from '../src/poster/industries.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { createPosterService } from '../src/poster/service.js';
import { fakeImageProviderFetch, type FakeImageCall } from './fakes-poster.js';
import { cookiePair, FakeOidcProvider, freePort } from './fakes.js';
import { refLabel, TEST_DRAFT, TEST_LOGO, TEST_PICTURE, TEST_PICTURE_B64 } from './poster-image-helpers.js';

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
const TPL = TEMPLATES[LEGACY_TEMPLATE_ID];
const LOGO_ZONE = TPL.formats[FMT.id].zones.find((z) => z.kind === 'logo');
const LOGO_BOX = {
  x: Math.round(LOGO_ZONE.box[0] * FMT.canvas.width),
  y: Math.round(LOGO_ZONE.box[1] * FMT.canvas.height),
  side: Math.round(LOGO_ZONE.box[2] * FMT.canvas.width),
};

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
    `<svg xmlns="http://www.w3.org/2000/svg" width="${LOGO_BOX.side}" height="${LOGO_BOX.side}">` +
      `<rect x="${LOGO_BOX.side * 0.1}" y="${LOGO_BOX.side * 0.1}" width="${LOGO_BOX.side * 0.8}" height="${LOGO_BOX.side * 0.8}" fill="#ee886f"/>` +
      `<rect x="${LOGO_BOX.side * 0.4}" y="${LOGO_BOX.side * 0.4}" width="${LOGO_BOX.side * 0.2}" height="${LOGO_BOX.side * 0.2}" fill="#0b1d35"/></svg>`,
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
    template: TPL,
  });
  const out = decodeRaster(poster.png, 'image/png');
  const want = decodeRaster(BIG_LOGO, 'image/png');
  const box = LOGO_BOX;
  for (let y = 0; y < box.side; y++) {
    for (let x = 0; x < box.side; x++) {
      const li = (y * box.side + x) * 4;
      const pi = ((box.y + y) * out.width + (box.x + x)) * 4;
      const la = want.pixels[li + 3] ?? 0;
      // Source-over of the premultiplied logo pixel on the navy picture
      // (#204060): an opaque pixel is the logo, a transparent one the picture,
      // an edge pixel the blend of both.
      // Opaque and transparent pixels are exact; an edge pixel may differ by 1 per channel (rounding).
      const tolerance = la > 0 && la < 255 ? 1 : 0;
      [0x20, 0x40, 0x60].forEach((bg, c) => {
        const expected = Math.round((want.pixels[li + c] ?? 0) + (bg * (255 - la)) / 255);
        const got = out.pixels[pi + c] ?? -1;
        assert.ok(Math.abs(got - expected) <= tolerance, `pixel ${x},${y} differs: channel ${c} is ${got}, expected ${expected} (logo alpha ${la})`);
      });
      assert.equal(out.pixels[pi + 3], 255, `pixel ${x},${y} is opaque`);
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
    template: TPL,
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
    template: TPL,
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
    template: TPL,
  });
  assert.ok(!modelSvg.includes('<text'));
  // Compose mode without a logo still renders.
  const poster = renderPoster({
    picture: { data: TEST_PICTURE, mime_type: 'image/png' },
    copy: TEST_DRAFT,
    text_mode: 'compose',
    format: FMT,
    template: TPL,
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
      references: [{ mime_type: 'image/png', data: TEST_PICTURE }],
      aspect: '4:5',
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
  await model({ prompt: 'p', references: [], aspect: '4:5' });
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
    response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: '4:5', image_size: '1K' },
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
  const ok = { model: MODELS.openai, prompt: 'p', size: '1024x1280', quality: 'medium', output_format: 'png', n: 1 };
  assert.equal(await rawImageCall('openai', gen, ok), 200);
  assert.equal(await rawImageCall('openai', gen, { ...ok, images: [{ image_url: 'data:image/png;base64,AAAA' }] }), 400);
  assert.equal(await rawImageCall('openai', edits, { ...ok, images: [{ image_url: 'data:image/png;base64,AAAA' }] }), 200);
  assert.equal(await rawImageCall('openai', edits, { ...ok }), 400);
  assert.equal(await rawImageCall('openai', edits, { ...ok, images: [{ image_url: 'https://x/y.png' }] }), 400);
  assert.equal(await rawImageCall('openai', gen, { ...ok, size: '1000x1250' }), 400);
  assert.equal(await rawImageCall('openai', gen, ok, KEYS.gemini), 401);
});

test('image fakes: xai rejects url edits without images, bad resolution and a wrong path', async () => {
  const gen = 'https://api.x.ai/v1/images/generations';
  const edits = 'https://api.x.ai/v1/images/edits';
  const ok = {
    model: MODELS.xai,
    prompt: 'p',
    n: 1,
    aspect_ratio: '3:4',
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
  const out = await model({ prompt: 'p', references: [], aspect: '4:5' });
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
    await assert.rejects(model({ prompt: 'p', references: [], aspect: '4:5' }), { code: 'key_rejected' });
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
  brand_profile: { industry: 'food', ...(over.brand_profile as Record<string, unknown> | undefined) },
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
    assert.ok(Array.isArray(wire.images) && wire.images.length === 1, JSON.stringify(wire).slice(0, 200));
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
    assert.ok(!/logo (top|placed|in the)/i.test(wire.prompt), 'prompt has a logo instruction');
    const png = Buffer.from(job.result.png, 'base64');
    const picture = { data: TEST_PICTURE, mime_type: 'image/png' as const };
    const withLogo = renderPoster({ picture, copy: TEST_DRAFT, logo: { data: TEST_LOGO, mime_type: 'image/png' }, text_mode: 'model', format: FMT, template: TPL });
    const without = renderPoster({ picture, copy: TEST_DRAFT, text_mode: 'model', format: FMT, template: TPL });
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

// --- image zone: photographic prompt, roles, aspect, prompt version -------

const PHOTO_B = Buffer.from(
  new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="#a08040"/></svg>')
    .render()
    .asPng(),
);
const asset = (data: Buffer) => ({ mime_type: 'image/png', data: data.toString('base64') });
const LOGO_B64 = TEST_LOGO.toString('base64');

const previousOf = (result: any, over: Record<string, unknown> = {}) => ({
  picture: result.picture,
  copy: TEST_DRAFT,
  approved_hash: approvedCopyHash(TEST_DRAFT),
  format: result.format,
  layout: result.layout,
  text_mode: 'compose',
  comment: null,
  parent: null,
  ...over,
});

// The prompt text and the base64 image inputs of one provider call.
function wireOf(provider: Provider, call: FakeImageCall): { prompt: string; images: string[] } {
  const body = JSON.parse(call.body);
  if (provider === 'gemini') {
    return {
      prompt: body.input.find((i: any) => i.type === 'text').text,
      images: body.input.filter((i: any) => i.type === 'image').map((i: any) => i.data),
    };
  }
  const urls: string[] = (body.images ?? []).map((i: any) => i.image_url ?? i.url);
  return { prompt: body.prompt, images: urls.map((u) => u.slice(u.indexOf(',') + 1)) };
}

const BANNED = /\b(flat|minimal|vector|illustration|cartoon)/i;

test('picture prompts: no style word asks for an illustration, over every provider, mode, kind and format', () => {
  const request = parseImageJobRequest(jobBody({ provider: 'openai' }));
  assert.ok(request);
  for (const provider of PROVIDERS) for (const format of Object.values(FORMATS)) for (const template of activeTemplates()) {
    for (const textMode of ['compose', 'model'] as const) {
      for (const comment of [undefined, 'make the light warmer']) {
        for (const photoCount of [0, 1, 3]) {
          const prompt = buildImagePrompt({
            request,
            provider,
            format,
            template,
            textMode,
            hasPrevious: comment !== undefined,
            photoCount,
            ...(comment === undefined ? {} : { comment }),
          });
          const where = `${provider} ${format.id} ${textMode} ${comment} ${photoCount}`;
          assert.ok(!BANNED.test(prompt), `${where}: ${BANNED.exec(prompt)?.[0]}`);
          assert.ok(/real photograph/i.test(prompt), `${where}: real photograph cue`);
          assert.ok(/editorial product photography/.test(prompt), where);
          // Only the OpenAI prompt carries the long style line and the exclusion sentence.
          assert.equal(prompt.includes('editorial product photography, natural texture, no over-retouched stock-photo look'), provider === 'openai', where);
          assert.equal(/No extra text, no watermark, no logo, no QR code/.test(prompt), provider === 'openai', where);
        }
      }
    }
  }
  // Negative control: the check fails on a seeded word.
  assert.ok(BANNED.test('Style: minimal flat-design marketing poster'));
  assert.ok(!BANNED.test('Photographic, editorial product photography'));
});

test('picture prompts: subject, frame share, position and empty area come from the template data', () => {
  const request = parseImageJobRequest(jobBody());
  assert.ok(request);
  for (const provider of PROVIDERS) for (const template of activeTemplates()) {
    const prompt = buildImagePrompt({ request, provider, format: FMT, template, textMode: 'compose', hasPrevious: false, photoCount: 0 });
    const pic = template.picture;
    assert.ok(prompt.includes(subjectFor(industryRow('food'), template.id)), `${provider} ${template.id}`);
    assert.ok(prompt.includes(`fills about ${Math.round(pic.frame_share * 100)} percent of the frame height, placed in the ${pic.position} part`), prompt);
    assert.ok(prompt.includes(`${pic.empty_area.position} ${Math.round(pic.empty_area.share * 100)} percent of the frame is a`), prompt);
  }
});

test('picture prompts: a revision names one change and keeps the rest', () => {
  const request = parseImageJobRequest(jobBody());
  assert.ok(request);
  for (const provider of PROVIDERS) {
    const prompt = buildImagePrompt({ request, provider, format: FMT, template: TPL, textMode: 'compose', hasPrevious: true, photoCount: 1, comment: 'make the light warmer' });
    assert.ok(prompt.includes('make the light warmer'), provider);
    assert.ok(prompt.includes('Keep'), provider);
    assert.ok(prompt.includes(`${refLabel(provider, 1)} is the previous picture`), provider);
    assert.ok(prompt.includes(`${refLabel(provider, 2)} is product photo 1 of 1`), provider);
    assert.equal(prompt.startsWith('Change only this: make the light warmer'), provider !== 'gemini', provider);
  }
});

const PROVIDER_KINDS = ['fresh-compose', 'fresh-model', 'revise-compose', 'revise-model', 'recompose'] as const;

for (const provider of PROVIDERS) {
  test(`image job ${provider}: the logo bytes never reach the provider in any mode or job kind`, async () => {
    const h = await startImageService();
    try {
      const logo = asset(TEST_LOGO);
      const photos = [asset(PHOTO_B)];
      const first = await postImage(h, jobBody({ provider, logo, photos }), provider);
      const job1 = await pollImage(h, first.body.job_id);
      assert.equal(job1.status, 'done');
      for (const kind of PROVIDER_KINDS) {
        const before = h.calls.length;
        const model = kind.endsWith('model');
        const body: Record<string, unknown> = { provider, logo, photos, ...(model ? { text_mode: 'model' } : {}) };
        if (kind.startsWith('revise')) {
          Object.assign(body, { previous: previousOf(job1.result, { text_mode: model ? 'model' : 'compose' }), comment: 'make the light warmer' });
        } else if (kind === 'recompose') {
          Object.assign(body, { previous: previousOf(job1.result) });
        }
        const res = await postImage(h, jobBody(body), provider);
        assert.equal(res.status, 202, kind);
        const job = await pollImage(h, res.body.job_id);
        assert.equal(job.status, 'done', kind);
        assert.equal(h.calls.length - before, kind === 'recompose' ? 0 : 1, `${kind} call count`);
      }
      assert.ok(h.calls.length >= 5);
      for (const call of h.calls) assertNoLeak(call.body, [LOGO_B64], `${provider} wire`);
    } finally {
      await h.close();
    }
  });
}

test('logo leak check negative control: a logo sent as a photo is caught on the wire', async () => {
  const h = await startImageService();
  try {
    const res = await postImage(h, jobBody({ provider: 'openai', photos: [asset(TEST_LOGO)] }), 'openai');
    const job = await pollImage(h, res.body.job_id);
    assert.equal(job.status, 'done');
    assert.throws(() => assertNoLeak(h.calls[0]?.body ?? '', [LOGO_B64], 'seeded wire'), /seeded wire holds/);
  } finally {
    await h.close();
  }
});

for (const provider of PROVIDERS) {
  test(`image job ${provider}: each product photo is an image input, in order, with its role line`, async () => {
    const h = await startImageService();
    try {
      const photos = [asset(PHOTO_B), asset(TEST_PICTURE)];
      const first = await postImage(h, jobBody({ provider, photos }), provider);
      const job1 = await pollImage(h, first.body.job_id);
      const fresh = wireOf(provider, h.calls[0] as FakeImageCall);
      assert.deepEqual(fresh.images, photos.map((p) => p.data));
      assert.ok(fresh.prompt.includes(`${refLabel(provider, 1)} is product photo 1 of 2`));
      assert.ok(fresh.prompt.includes(`${refLabel(provider, 2)} is product photo 2 of 2`));
      // OpenAI and Gemini give each photo its own role sentences; xAI shares one.
      assert.equal(fresh.prompt.includes("It is the only source of the product's shape, colour, portion and arrangement."), provider !== 'xai', `${provider}: own role sentences`);
      assert.equal(fresh.prompt.includes('the only source of the product, in its exact shape, colour, portion and count'), provider === 'xai', `${provider}: one shared sentence`);

      const rev = await postImage(h, jobBody({ provider, photos, previous: previousOf(job1.result), comment: 'warmer light' }), provider);
      await pollImage(h, rev.body.job_id);
      const edit = wireOf(provider, h.calls[1] as FakeImageCall);
      assert.deepEqual(edit.images, [job1.result.picture.data, ...photos.map((p) => p.data)]);
      assert.ok(edit.prompt.includes(`${refLabel(provider, 1)} is the previous picture`));
      assert.ok(edit.prompt.includes(`${refLabel(provider, 2)} is product photo 1 of 2`));
      assert.ok(edit.prompt.includes(`${refLabel(provider, 3)} is product photo 2 of 2`));
      assert.ok(edit.prompt.includes('warmer light'));
    } finally {
      await h.close();
    }
  });
}

// What each provider's request must carry for each format. OpenAI takes a
// pixel size; xAI has no 4:5, so it gets 3:4; the prompt states the ratio.
const EXPECTED_ASPECT: Record<Provider, Record<string, string>> = {
  gemini: { '4:5': '4:5', '9:16': '9:16', '1:1': '1:1', '3:2': '3:2' },
  openai: { '4:5': '1024x1280', '9:16': '1152x2048', '1:1': '1024x1024', '3:2': '1536x1024' },
  xai: { '4:5': '3:4', '9:16': '9:16', '1:1': '1:1', '3:2': '3:2' },
};

function requestedAspect(provider: Provider, call: FakeImageCall): string {
  const body = JSON.parse(call.body);
  return provider === 'gemini' ? body.response_format.aspect_ratio : provider === 'openai' ? body.size : body.aspect_ratio;
}

for (const provider of PROVIDERS) {
  test(`image job ${provider}: the request asks for the format's ratio and the prompt states it`, async () => {
    const h = await startImageService();
    try {
      for (const format of Object.values(FORMATS)) {
        const res = await postImage(h, jobBody({ provider, format: format.id }), provider);
        const job = await pollImage(h, res.body.job_id);
        assert.equal(job.status, 'done');
        const call = h.calls[h.calls.length - 1] as FakeImageCall;
        assert.equal(requestedAspect(provider, call), EXPECTED_ASPECT[provider][format.picture.aspect], `${provider} ${format.id}`);
        assert.ok(wireOf(provider, call).prompt.includes(`${format.picture.aspect} frame`));
        assert.ok(!wireOf(provider, call).prompt.includes('2:3'));
      }
      assert.equal(h.calls.length, Object.keys(FORMATS).length);
    } finally {
      await h.close();
    }
  });
}

test('image fakes: a missing or wrong aspect is rejected where the real API takes one', async () => {
  const gem = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  const gemOk = { model: MODELS.gemini, input: [{ type: 'text', text: 'p' }], response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: '4:5', image_size: '1K' } };
  assert.equal(await rawImageCall('gemini', gem, gemOk), 200);
  const { aspect_ratio: _a, ...noAspect } = gemOk.response_format;
  assert.equal(await rawImageCall('gemini', gem, { ...gemOk, response_format: noAspect }), 400);
  assert.equal(await rawImageCall('gemini', gem, { ...gemOk, response_format: { ...gemOk.response_format, aspect_ratio: '7:5' } }), 400);

  const oai = 'https://api.openai.com/v1/images/generations';
  const oaiOk = { model: MODELS.openai, prompt: 'p', size: '1024x1280', quality: 'medium', output_format: 'png', n: 1 };
  assert.equal(await rawImageCall('openai', oai, oaiOk), 200);
  const { size: _s, ...noSize } = oaiOk;
  assert.equal(await rawImageCall('openai', oai, noSize), 400);
  assert.equal(await rawImageCall('openai', oai, { ...oaiOk, size: '1000x1250' }), 400);

  const xai = 'https://api.x.ai/v1/images/generations';
  const xaiOk = { model: MODELS.xai, prompt: 'p', n: 1, aspect_ratio: '3:4', resolution: '1k', quality: 'medium', response_format: 'b64_json' };
  assert.equal(await rawImageCall('xai', xai, xaiOk), 200);
  const { aspect_ratio: _x, ...noXai } = xaiOk;
  assert.equal(await rawImageCall('xai', xai, noXai), 400);
  assert.equal(await rawImageCall('xai', xai, { ...xaiOk, aspect_ratio: '4:5' }), 400);
});

test('image job: picture_prompt_version rides the result, the next version and the node log', async () => {
  const h = await startImageService();
  try {
    const res = await postImage(h, jobBody({ provider: 'openai' }), 'openai');
    const job = await pollImage(h, res.body.job_id);
    const v = job.result.picture_prompt_version;
    assert.equal(v.id, PICTURE_PROMPT_VERSION.id);
    assert.match(v.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(v.lessons.endsWith('research-image-prompt-lessons.md'));
    const logged = h.logs.map((l) => JSON.parse(l)).filter((l) => l.event === 'node_start' && l.node === 'picture');
    assert.deepEqual(logged.map((l) => l.picture_prompt_version), [PICTURE_PROMPT_VERSION.id]);
    // The page sends the record back; the recompose keeps it, a picture revision stamps the current one.
    const previous = previousOf(job.result, { picture_prompt_version: v });
    const re = await postImage(h, jobBody({ provider: 'openai', previous }), 'openai');
    assert.deepEqual((await pollImage(h, re.body.job_id)).result.picture_prompt_version, v);
    const rev = await postImage(h, jobBody({ provider: 'openai', previous, comment: 'warmer light' }), 'openai');
    assert.deepEqual((await pollImage(h, rev.body.job_id)).result.picture_prompt_version, { ...PICTURE_PROMPT_VERSION });
  } finally {
    await h.close();
  }
});
