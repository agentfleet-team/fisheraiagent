// Stage 2b (agentfleet-team/fisheraiagent#131): poster revisions and adopt.
// A version sends `previous` — text/layout changes recompose with zero
// model calls and the picture bytes stay identical; `previous` + `comment`
// goes to the provider's edit route with the previous picture first;
// adopting a version is browser-side (no call; see test/web/poster.spec.ts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { test } from 'node:test';
import { createAuth, createOidcClient } from '../src/auth.js';
import { imageDims, renderPoster } from '../src/poster/compose.js';
import { approvedCopyHash, parseImageJobRequest, PROVIDERS, type Provider } from '../src/poster/contract.js';
import { activeTemplates, TEMPLATES } from '../src/poster/templates.js';
import { DEFAULT_FORMAT_ID, FORMAT_IDS, FORMATS } from '../src/poster/formats.js';
import { ImageJobStore } from '../src/poster/imagejobs.js';
import { industryRow, subjectFor } from '../src/poster/industries.js';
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

const FMT = FORMATS[DEFAULT_FORMAT_ID];
const EDITED = { ...TEST_DRAFT, headline: '換一個更有力的標題' };

// --- contract ------------------------------------------------------------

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

test('revise contract: comment needs previous; previous needs its fields', () => {
  const base = {
    copy: TEST_DRAFT,
    approved_hash: approvedCopyHash(TEST_DRAFT),
    brand_text: BRAND,
    provider: 'gemini',
  };
  assert.equal(parseImageJobRequest({ ...base, comment: 'make it warmer' }), undefined);
  assert.equal(parseImageJobRequest({ ...base, previous: { ...V1, extra: 1 } }), undefined);
  assert.equal(parseImageJobRequest({ ...base, previous: { ...V1, picture: { mime_type: 'image/gif', data: 'AA==' } } }), undefined);
  assert.equal(parseImageJobRequest({ ...base, previous: { ...V1, parent: 'v1' } }), undefined);
  assert.equal(parseImageJobRequest({ ...base, format: 'a3-poster' }), undefined);
  for (const id of FORMAT_IDS) assert.ok(parseImageJobRequest({ ...base, format: id }));
  assert.ok(parseImageJobRequest({ ...base, previous: V1 }));
  assert.ok(parseImageJobRequest({ ...base, previous: V1, comment: 'make it warmer' }));
});

// --- formats are data -----------------------------------------------------

test('formats: every entry in the data file renders its own canvas size', () => {
  assert.deepEqual(Object.keys(FORMATS).sort(), ['gbp-square', 'ig-4x5', 'line-landscape', 'square-1x1', 'story-9x16']);
  for (const id of FORMAT_IDS) {
    const poster = renderPoster({
      picture: { data: TEST_PICTURE, mime_type: 'image/png' },
      copy: TEST_DRAFT,
      text_mode: 'compose',
      format: FORMATS[id],
      template: TEMPLATES['full-bleed-bottom-band'],
    });
    assert.deepEqual({ width: poster.width, height: poster.height }, FORMATS[id].canvas, id);
    assert.deepEqual(imageDims(poster.png), FORMATS[id].canvas, id);
  }
  // The two formats the ticket names, with their pixel canvases.
  assert.deepEqual(FORMATS['ig-4x5'].canvas, { width: 1080, height: 1350 });
  assert.deepEqual(FORMATS['story-9x16'].canvas, { width: 1080, height: 1920 });
  assert.deepEqual(FORMATS['square-1x1'].canvas, { width: 1080, height: 1080 });
});

// --- the service ----------------------------------------------------------

interface Harness {
  base: string;
  cookie: string;
  logs: string[];
  calls: FakeImageCall[];
  textCalls: { count: number };
  close: () => Promise<void>;
}

async function startImageService(): Promise<Harness> {
  const oidc = new FakeOidcProvider();
  await oidc.start();
  const port = await freePort();
  const logs: string[] = [];
  const calls: FakeImageCall[] = [];
  const textCalls = { count: 0 };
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
    modelFactory: () => async () => {
      textCalls.count += 1;
      return '';
    },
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
    textCalls,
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

const jobBody = (over: Record<string, unknown> = {}) => ({
  copy: TEST_DRAFT,
  approved_hash: approvedCopyHash(TEST_DRAFT),
  brief: BRIEF,
  brand_text: BRAND,
  provider: 'gemini',
  ...over,
  brand_profile: { industry: 'food', ...(over.brand_profile as Record<string, unknown> | undefined) },
});

// A version record the page would hold after a done job, for the wire.
const previousFrom = (result: any, over: Record<string, unknown> = {}) => ({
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

test('recompose: a text-only revision makes zero model calls on every fake and keeps the picture bytes', async () => {
  const h = await startImageService();
  try {
    const v1 = await postImage(h, jobBody());
    assert.equal(v1.status, 202);
    const job1 = await pollImage(h, v1.body.job_id);
    assert.equal(job1.status, 'done');
    assert.equal(h.calls.length, 1);
    const previous = previousFrom(job1.result);

    // One recompose per provider field — the path never reaches a model.
    for (const provider of PROVIDERS) {
      const edited = { copy: EDITED, approved_hash: approvedCopyHash(EDITED) };
      const r = await postImage(h, jobBody({ provider, previous, ...edited }), provider, /* key */ false);
      assert.equal(r.status, 202, `${provider} recompose got ${r.status}`);
      const job = await pollImage(h, r.body.job_id);
      assert.equal(job.status, 'done');
      // The picture bytes came back untouched; the PNG re-rendered the new copy.
      assert.equal(job.result.picture.data, previous.picture.data);
      assert.notEqual(job.result.png, job1.result.png);
      assert.equal(job.result.format, previous.format);
      // A recompose never used photos, so it reports no photos gap.
      assert.deepEqual(job.result.gaps, ['logo']);
    }
    // A colour-only revision recomposes too (IM-13): different brand
    // colours and no comment still mean zero model calls and a re-rendered
    // PNG on the same picture bytes.
    const recoloured = await postImage(h, jobBody({ previous, brand_profile: { colours: ['#cc9944', '#336699'] } }), 'gemini', false);
    assert.equal(recoloured.status, 202, `colour recompose got ${recoloured.status}`);
    const job3 = await pollImage(h, recoloured.body.job_id);
    assert.equal(job3.status, 'done');
    assert.equal(job3.result.picture.data, previous.picture.data);
    assert.notEqual(job3.result.png, job1.result.png);
    assert.equal(h.calls.length, 1, 'a colour-only recompose called a provider');
    assert.equal(h.textCalls.count, 0, 'a recompose called the text model');
    const nodes = h.logs.map((l) => JSON.parse(l)).filter((l) => l.node === 'picture').map((l) => l.event);
    assert.deepEqual(nodes, ['node_start', 'node_end'], 'a picture node ran during a recompose');
  } finally {
    await h.close();
  }
});

test('a format switch draws a new picture at the new ratio (#136)', async () => {
  const h = await startImageService();
  try {
    const v1 = await postImage(h, jobBody({ format: 'ig-4x5' }));
    assert.equal(v1.status, 202);
    const job1 = await pollImage(h, v1.body.job_id);
    assert.deepEqual([job1.result.width, job1.result.height], [1080, 1350]);
    const previous = previousFrom(job1.result);

    // The picture is drawn again, so the call needs the key (missing_key without it).
    const nokey = await postImage(h, jobBody({ format: 'story-9x16', previous }), 'gemini', false);
    assert.equal(nokey.status, 400);
    assert.equal(nokey.body.error.code, 'missing_key');

    const r = await postImage(h, jobBody({ format: 'story-9x16', previous }));
    assert.equal(r.status, 202);
    const job = await pollImage(h, r.body.job_id);
    assert.equal(job.status, 'done');
    assert.deepEqual([job.result.width, job.result.height], [1080, 1920]);
    assert.equal(job.result.format, 'story-9x16');
    assert.equal(h.calls.length, 2);
    assert.ok(JSON.parse(h.calls[1]?.body ?? '{}').response_format.aspect_ratio === '9:16');
  } finally {
    await h.close();
  }
});

test('picture revision: the previous picture goes first on the edit route; copy, logo and layout are reused', async () => {
  const h = await startImageService();
  try {
    const logo = { mime_type: 'image/png', data: TEST_LOGO.toString('base64') };
    const v1 = await postImage(h, jobBody({ provider: 'openai', logo }), 'openai');
    assert.equal(v1.status, 202);
    const job1 = await pollImage(h, v1.body.job_id);
    assert.equal(job1.status, 'done');
    const previous = previousFrom(job1.result);

    const v2 = await postImage(h, jobBody({ provider: 'openai', logo, previous, comment: 'make the background warmer' }), 'openai');
    assert.equal(v2.status, 202);
    const job2 = await pollImage(h, v2.body.job_id);
    assert.equal(job2.status, 'done');
    // One more provider call, on the edits route, previous picture first.
    assert.equal(h.calls.length, 2);
    const wire = JSON.parse(h.calls[1]?.body ?? '{}');
    assert.ok(h.calls[1]?.url.endsWith('/v1/images/edits'), h.calls[1]?.url);
    assert.equal(wire.images[0].image_url, `data:image/png;base64,${TEST_PICTURE_B64}`);
    assert.ok(wire.prompt.includes('make the background warmer'));
    // Same copy, logo and format recomposed on the (same fake) picture: the
    // PNG is byte-identical to v1.
    assert.equal(job2.result.png, job1.result.png);
    assert.equal(job2.result.format, previous.format);
    assert.equal(job2.result.layout, previous.layout);
  } finally {
    await h.close();
  }
});

test('picture revision: gemini puts the previous picture as the first image input', async () => {
  const h = await startImageService();
  try {
    const v1 = await postImage(h, jobBody());
    const job1 = await pollImage(h, v1.body.job_id);
    const previous = previousFrom(job1.result);
    const v2 = await postImage(h, jobBody({ previous, comment: 'dusk light' }));
    assert.equal(v2.status, 202);
    const job2 = await pollImage(h, v2.body.job_id);
    assert.equal(job2.status, 'done');
    assert.equal(h.calls.length, 2);
    assert.ok(h.calls[1]?.url.includes('/v1beta/interactions'));
    const wire = JSON.parse(h.calls[1]?.body ?? '{}');
    const images = wire.input.filter((i: any) => i.type === 'image');
    assert.equal(images[0].data, TEST_PICTURE_B64, 'previous picture is not the first image input');
  } finally {
    await h.close();
  }
});

test('revise boundary: comment without previous, bad previous picture, and a text_mode switch are invalid_request', async () => {
  const h = await startImageService();
  try {
    const noPrev = await postImage(h, jobBody({ comment: 'warmer' }));
    assert.equal(noPrev.status, 400);
    assert.equal(noPrev.body.error.code, 'invalid_request');

    const badBytes = await postImage(
      h,
      jobBody({ previous: { ...V1, picture: { mime_type: 'image/png', data: Buffer.from('GIF89a').toString('base64') } } }),
    );
    assert.equal(badBytes.status, 400);

    const mimeLie = await postImage(
      h,
      jobBody({ previous: { ...V1, picture: { mime_type: 'image/jpeg', data: TEST_PICTURE_B64 } } }),
    );
    assert.equal(mimeLie.status, 400);

    const modeSwitch = await postImage(h, jobBody({ previous: V1, text_mode: 'model', comment: 'warmer' }));
    assert.equal(modeSwitch.status, 400);

    // In model mode a recompose may only change the format — not the copy.
    const modelPrevious = { ...V1, text_mode: 'model' };
    const modelEdit = await postImage(h, jobBody({ copy: EDITED, approved_hash: approvedCopyHash(EDITED), previous: modelPrevious }));
    assert.equal(modelEdit.status, 400);

    // A model-mode version recomposed with nothing changed is allowed and
    // calls no model.
    const before = h.calls.length;
    const ok = await postImage(h, jobBody({ previous: modelPrevious }), 'gemini', false);
    assert.equal(ok.status, 202);
    const job = await pollImage(h, ok.body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(h.calls.length, before);
  } finally {
    await h.close();
  }
});

test('revise: a picture revision still needs the provider key (missing_key)', async () => {
  const h = await startImageService();
  try {
    const r = await postImage(h, jobBody({ previous: V1, comment: 'warmer' }), 'gemini', false);
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'missing_key');
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

test('revise: a picture revision of a model-mode version never sends the logo to the model', async () => {
  const seen: { data: Buffer }[][] = [];
  const store = new ImageJobStore({
    modelFactory: () => async (req) => {
      seen.push(req.references);
      return { data: TEST_PICTURE, mime_type: 'image/png' };
    },
    logSink: () => {},
  });
  const request = parseImageJobRequest({
    copy: TEST_DRAFT,
    approved_hash: approvedCopyHash(TEST_DRAFT),
    brand_text: BRAND,
    provider: 'openai',
    logo: { mime_type: 'image/png', data: TEST_LOGO.toString('base64') },
    previous: { ...V1, text_mode: 'model' },
    comment: 'warmer',
  });
  assert.ok(request);
  const out = store.submit('alice@example.com', request, 'fake-key');
  assert.equal(out.kind, 'accepted');
  for (let i = 0; i < 100 && seen.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(seen.length, 1, 'the image model was not called once');
  assert.equal(seen[0].some((r) => r.data.equals(TEST_LOGO)), false, 'the logo reached the model');
  assert.equal(seen[0].length, 1, 'only the previous picture goes to the model');
  assert.ok(seen[0][0].data.equals(TEST_PICTURE));
});

// --- templates (#136) ---------------------------------------------------

test('template: a job names its template; the result and the version record carry it', async () => {
  const h = await startImageService();
  try {
    const r = await postImage(h, jobBody({ template: 'hero-top-band' }));
    assert.equal(r.status, 202);
    const job = await pollImage(h, r.body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(job.result.template, 'hero-top-band');
    assert.equal(job.result.template_version, 1);
    assert.equal(job.result.layout, 'hero-top-band');
    const wire = JSON.parse(h.calls[0]?.body ?? '{}');
    const prompt: string = wire.input.find((i: any) => i.type === 'text').text;
    assert.ok(prompt.includes(subjectFor(industryRow('food'), 'hero-top-band')));
    assert.match(prompt, /The upper 40 percent of the frame is an? (vast, )?empty/);
    // A job with no template uses the legacy full-bleed layout.
    const d = await pollImage(h, (await postImage(h, jobBody())).body.job_id);
    assert.equal(d.result.template, 'full-bleed-bottom-band');
  } finally {
    await h.close();
  }
});

test('template: switching template draws a new picture (key needed); the same template recomposes with no call', async () => {
  const h = await startImageService();
  try {
    const job1 = await pollImage(h, (await postImage(h, jobBody({ template: 'full-bleed-bottom-band' }))).body.job_id);
    const previous = { ...previousFrom(job1.result), template: job1.result.template };
    assert.equal(h.calls.length, 1);

    // Same template named again: recompose, no key, no call.
    const same = await postImage(h, jobBody({ template: 'full-bleed-bottom-band', previous }), 'gemini', false);
    assert.equal(same.status, 202);
    assert.equal((await pollImage(h, same.body.job_id)).status, 'done');
    assert.equal(h.calls.length, 1);

    // Another template: a new picture, so the key is required.
    const nokey = await postImage(h, jobBody({ template: 'hero-top-band', previous }), 'gemini', false);
    assert.equal(nokey.status, 400);
    assert.equal(nokey.body.error.code, 'missing_key');

    const sw = await postImage(h, jobBody({ template: 'hero-top-band', previous }));
    assert.equal(sw.status, 202);
    const job = await pollImage(h, sw.body.job_id);
    assert.equal(job.status, 'done');
    assert.equal(h.calls.length, 2);
    assert.equal(job.result.template, 'hero-top-band');
    // The previous picture is not an input: the new template has new zones.
    const wire = JSON.parse(h.calls[1]?.body ?? '{}');
    assert.equal(wire.input.filter((i: any) => i.type === 'image').length, 0);
    const prompt: string = wire.input.find((i: any) => i.type === 'text').text;
    assert.ok(!prompt.includes('previous picture') && !prompt.startsWith('Change only'));

    // A revision without a template keeps the previous version's template.
    const inherit = await postImage(h, jobBody({ previous: { ...previousFrom(job.result), template: job.result.template } }), 'gemini', false);
    assert.equal((await pollImage(h, inherit.body.job_id)).result.template, 'hero-top-band');
    assert.equal(h.calls.length, 2);
  } finally {
    await h.close();
  }
});

test('template: unknown template and a switch combined with a picture comment are invalid_request', async () => {
  const h = await startImageService();
  try {
    assert.equal((await postImage(h, jobBody({ template: 'no-such-template' }))).status, 400);
    assert.equal((await postImage(h, jobBody({ template: 'Hero_Top' }))).status, 400);
    const switched = await postImage(h, jobBody({ template: 'hero-top-band', previous: V1, comment: 'warmer' }));
    assert.equal(switched.status, 400);
    assert.equal(switched.body.error.code, 'invalid_request');
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

test('template: a missing logo keeps its zone reserved and the job lists the gap', async () => {
  const h = await startImageService();
  try {
    const job = await pollImage(h, (await postImage(h, jobBody({ template: 'hero-top-band' }))).body.job_id);
    assert.ok(job.result.gaps.includes('logo'));
    assert.equal(job.result.gaps.filter((g: string) => g === 'logo').length, 1);
    assert.equal(job.status, 'done');
  } finally {
    await h.close();
  }
});

test('config: lists the active templates for the picker with purposes and a zone thumbnail', async () => {
  const h = await startImageService();
  try {
    const body: any = await (await fetch(`${h.base}/v1/config`, { headers: { cookie: h.cookie } })).json();
    assert.deepEqual(body.purposes, ['conversion', 'social', 'brand', 'recruitment', 'notice', 'campaign']);
    // The picker lists exactly the active catalog, whatever its size.
    assert.deepEqual(body.templates.map((t: any) => t.id).sort(), activeTemplates().map((t) => t.id).sort());
    for (const required of ['full-bleed-bottom-band', 'hero-top-band']) assert.ok(body.templates.some((t: any) => t.id === required), required);
    const t = body.templates.find((x: any) => x.id === 'hero-top-band');
    assert.equal(t.purpose, 'conversion');
    assert.deepEqual(t.formats.sort(), ['gbp-square', 'ig-4x5', 'line-landscape', 'square-1x1', 'story-9x16']);
    assert.ok(t.thumb.zones.some((z: any) => z.kind === 'picture'));
    assert.equal(body.templates.find((x: any) => x.default_for_purpose).id, 'full-bleed-bottom-band');
  } finally {
    await h.close();
  }
});
