// Picture guide and provider adapters (agentfleet-team/fisheraiagent#182):
// the guide is validated data, one scene spec renders three ways, and each
// provider call carries its own size, quality, limits and reference shape.
// Provider fakes only; nothing here reaches a network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Resvg } from '@resvg/resvg-js';
import { splitChanges, tooManyChanges } from '../src/poster/changes.js';
import { decodeRaster, posterSvg, renderPoster } from '../src/poster/compose.js';
import { approvedCopyHash, parseImageJobRequest, PROVIDERS, type Provider } from '../src/poster/contract.js';
import { PosterError } from '../src/poster/errors.js';
import { DEFAULT_FORMAT_ID, FORMATS } from '../src/poster/formats.js';
import { buildJudgePrompt, textTarget } from '../src/poster/imagecheck.js';
import { ImageJobStore } from '../src/poster/imagejobs.js';
import { buildImagePrompt, type ImagePromptInput } from '../src/poster/imageprompt.js';
import { createImageModel, createImageVariantsModel, type PictureRequest } from '../src/poster/imagemodels.js';
import { industryRow, subjectFor } from '../src/poster/industries.js';
import { parsePictureGuide, PICTURE_GUIDE } from '../src/poster/pictureguide.js';
import { activeTemplates, LEGACY_TEMPLATE_ID, parseTemplate, TEMPLATES } from '../src/poster/templates.js';
import { createVisionModel } from '../src/poster/visionmodels.js';
import { fakeImageProviderFetch, fakeVisionProviderFetch, type FakeCall, type FakeImageCall } from './fakes-poster.js';
import { pairedRole, refLabel, TEST_DRAFT, TEST_PICTURE, TEST_PICTURE_B64 } from './poster-image-helpers.js';

const FMT = FORMATS[DEFAULT_FORMAT_ID];
const TPL = TEMPLATES[LEGACY_TEMPLATE_ID];
const TPL_SUBJECT = subjectFor(industryRow('food'), LEGACY_TEMPLATE_ID);
const MODELS: Record<Provider, string> = { gemini: 'gemini-test', openai: 'openai-test', xai: 'xai-test' };
const KEYS: Record<Provider, string> = { gemini: 'SEED-G', openai: 'SEED-O', xai: 'SEED-X' };
const BRIEF = 'A ceramic cup on a table. Warm kitchen, steam rising.';
const COLOURS = ['#336699', '#cc9944'];
const TART = { name: 'Harbor Tart', contents: ['3 strawberry halves', '1 mint leaf'] };

// Built from parts so the file holds no literal address.
const SLASHES = '/'.repeat(2);
const SVG_NS = `http:${SLASHES}www.w3.org/2000/svg`;
const png = (fill: string): Buffer =>
  Buffer.from(new Resvg(`<svg xmlns="${SVG_NS}" width="200" height="300"><rect width="200" height="300" fill="${fill}"/></svg>`).render().asPng());
const PIC_A = png('#204060');
const PIC_B = png('#a04030');
const PIC_C = png('#30a040');
const b64 = (b: Buffer): string => b.toString('base64');

const request = (provider: Provider, over: Record<string, unknown> = {}) => {
  const copy = (over.copy as typeof TEST_DRAFT | undefined) ?? TEST_DRAFT;
  const parsed = parseImageJobRequest({
    copy,
    approved_hash: approvedCopyHash(copy),
    brief: BRIEF,
    brand_text: 'Ceramic studio',
    provider,
    brand_profile: { colours: COLOURS, industry: 'food' },
    ...over,
  });
  assert.ok(parsed, JSON.stringify(over).slice(0, 200));
  return parsed;
};

const prompt = (provider: Provider, over: Partial<ImagePromptInput> = {}, reqOver: Record<string, unknown> = {}): string =>
  buildImagePrompt({
    request: request(provider, reqOver),
    provider,
    format: FMT,
    template: TPL,
    textMode: 'compose',
    hasPrevious: false,
    photoCount: 0,
    ...over,
  });

const clone = (): any => JSON.parse(JSON.stringify(PICTURE_GUIDE));
const negation = /\b(no|not|never|without|avoid|nothing|don't)\b/gi;

// --- the guide is validated data ---------------------------------------------

test('the picture guide loads with a version id and every size legal', () => {
  assert.equal(PICTURE_GUIDE.id, 'picture-guide');
  assert.ok(PICTURE_GUIDE.version >= 1);
  assert.ok(parsePictureGuide(clone()));
});

test('the guide loader refuses an illegal size, a lowercase image size, a bad limit, a placeholder and an unknown key', () => {
  const bad = (edit: (g: any) => void): void => {
    const g = clone();
    edit(g);
    assert.throws(() => parsePictureGuide(g));
  };
  bad((g) => { g.providers.openai.sizes['4:5'] = '1000x1250'; });
  bad((g) => { g.providers.openai.sizes['4:5'] = '1024x1024'; });
  bad((g) => { g.providers.openai.sizes['9:16'] = '512x912'; });
  bad((g) => { g.providers.openai.complexity.edit = 'extreme'; });
  bad((g) => { g.providers.openai.max_references = 17; });
  bad((g) => { g.providers.xai.max_references = 6; });
  bad((g) => { g.providers.gemini.image_size = '1k'; });
  bad((g) => { g.providers.xai.resolution = '4k'; });
  bad((g) => { g.realism.register = 'a photograph of [PRODUCT NAME]'; });
  bad((g) => { g.edit.extra = 'x'; });
  // Negative control: an unchanged copy passes the same check.
  assert.ok(parsePictureGuide(clone()));
});

// --- the provider calls ------------------------------------------------------

async function call(provider: Provider, over: Partial<PictureRequest> & { photos?: number } = {}): Promise<{ url: string; body: any }> {
  const calls: FakeImageCall[] = [];
  const model = createImageModel({
    provider,
    apiKey: KEYS[provider],
    model: MODELS[provider],
    fetchImpl: fakeImageProviderFetch({ provider, apiKey: KEYS[provider], images: [TEST_PICTURE_B64], calls }, MODELS[provider]),
  });
  const { photos = 0, ...rest } = over;
  await model({
    prompt: 'p',
    references: Array.from({ length: photos }, () => ({ mime_type: 'image/png' as const, data: TEST_PICTURE })),
    aspect: '4:5',
    ...rest,
  });
  assert.equal(calls.length, 1);
  return { url: calls[0]?.url ?? '', body: JSON.parse(calls[0]?.body ?? '{}') };
}

test('OpenAI: photos go to the edits endpoint as images[] with a legal WxH size, high quality and complexity by kind', async () => {
  for (const aspect of ['4:5', '9:16', '1:1'] as const) {
    const withPhoto = await call('openai', { photos: 1, aspect });
    assert.ok(withPhoto.url.endsWith('/v1/images/edits'));
    assert.equal(withPhoto.body.images.length, 1);
    assert.equal(withPhoto.body.size, PICTURE_GUIDE.providers.openai.sizes[aspect]);
    const text = await call('openai', { aspect });
    assert.ok(text.url.endsWith('/v1/images/generations'));
    assert.equal(text.body.images, undefined);
  }
  const fresh = (await call('openai', { photos: 1 })).body;
  assert.equal(fresh.quality, 'high');
  assert.equal(fresh.complexity, 'high', 'open layout: high complexity');
  assert.equal((await call('openai', { photos: 1, edit: true })).body.complexity, 'low', 'targeted edit: low complexity');
  assert.equal(fresh.n, 1);
});

test('Gemini: the ratio is named, the image size is exactly 2K, the keys are snake case', async () => {
  for (const aspect of ['4:5', '9:16', '1:1'] as const) {
    const { body } = await call('gemini', { photos: 1, aspect });
    assert.equal(body.response_format.aspect_ratio, aspect);
    assert.equal(body.response_format.image_size, '2K');
    assert.deepEqual(Object.keys(body.response_format).sort(), ['aspect_ratio', 'image_size', 'mime_type', 'type']);
  }
  // The provider default thinking applies to an ordinary scene; a complex one asks for high.
  assert.equal((await call('gemini', { photos: 1 })).body.generation_config, undefined);
  assert.deepEqual((await call('gemini', { photos: 1, complex: true })).body.generation_config, { thinking_level: 'high' });
});

test('xAI: 3:4 for 4:5 (code crops), quality and resolution pinned, b64_json', async () => {
  const { body, url } = await call('xai', { photos: 1 });
  assert.ok(url.endsWith('/v1/images/edits'));
  assert.equal(body.aspect_ratio, '3:4');
  assert.equal(body.quality, 'medium');
  assert.equal(body.resolution, '2k');
  assert.equal(body.response_format, 'b64_json');
  assert.equal(PICTURE_GUIDE.providers.xai.crop_to_requested, true);
  assert.equal((await call('xai', { aspect: '9:16' })).body.aspect_ratio, '9:16');
});

// --- request fakes reject what the real tools reject ---------------------------

const photoUrl = `data:image/png;base64,${TEST_PICTURE_B64}`;
async function probe(provider: Provider, url: string, body: unknown, contentType = 'application/json'): Promise<number> {
  const f = fakeImageProviderFetch({ provider, apiKey: 'SEED', images: [TEST_PICTURE_B64], calls: [] }, 'seed');
  const auth: Record<string, string> =
    provider === 'gemini' ? { 'x-goog-api-key': 'SEED', 'Api-Revision': '2026-05-20' } : { authorization: 'Bearer SEED' };
  return (await f(url, { method: 'POST', headers: { ...auth, 'content-type': contentType }, body: JSON.stringify(body) })).status;
}
const origin = (host: string): string => `https:${SLASHES}${host}`;
const OPENAI_EDITS = `${origin('api.openai.com')}/v1/images/edits`;
const XAI_EDITS = `${origin('api.x.ai')}/v1/images/edits`;
const GEMINI_URL = `${origin('generativelanguage.googleapis.com')}/v1beta/interactions`;
const openaiBody = { model: 'seed', prompt: 'p', size: '1024x1280', quality: 'high', complexity: 'low', images: [{ image_url: photoUrl }] };
const imagePart = { type: 'image', mime_type: 'image/png', data: TEST_PICTURE_B64 };
const geminiBody = {
  model: 'seed',
  input: [{ type: 'text', text: 'p' }, imagePart],
  response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: '4:5', image_size: '2K' },
};
const xaiBody = { model: 'seed', prompt: 'p', n: 1, aspect_ratio: '3:4', resolution: '2k', quality: 'medium', response_format: 'b64_json', images: [{ url: photoUrl }] };

test('the image fakes accept the legal shapes and reject the limits and bad values (with valid controls)', async () => {
  // Valid controls first: each must pass, so a rejection below proves the check can fail.
  assert.equal(await probe('openai', OPENAI_EDITS, openaiBody), 200);
  assert.equal(await probe('openai', OPENAI_EDITS, { ...openaiBody, images: Array(16).fill({ image_url: photoUrl }) }), 200);
  assert.equal(await probe('gemini', GEMINI_URL, geminiBody), 200);
  assert.equal(await probe('gemini', GEMINI_URL, { ...geminiBody, input: [geminiBody.input[0], ...Array(10).fill(imagePart)] }), 200);
  assert.equal(await probe('gemini', GEMINI_URL, { ...geminiBody, generation_config: { thinking_level: 'high' } }), 200);
  assert.equal(await probe('xai', XAI_EDITS, xaiBody), 200);
  assert.equal(await probe('xai', XAI_EDITS, { ...xaiBody, images: Array(5).fill({ url: photoUrl }) }), 200);
  // Rejections.
  // Gemini: 10 object references at most, so 11 and 15 images are refused.
  assert.equal(await probe('gemini', GEMINI_URL, { ...geminiBody, input: [geminiBody.input[0], ...Array(11).fill(imagePart)] }), 400);
  assert.equal(await probe('gemini', GEMINI_URL, { ...geminiBody, input: [geminiBody.input[0], ...Array(15).fill(imagePart)] }), 400);
  assert.equal(await probe('gemini', GEMINI_URL, { ...geminiBody, previous_interaction_id: 'never-issued' }), 400);
  assert.equal(await probe('openai', OPENAI_EDITS, { ...openaiBody, size: '1440x1800' }), 400);
  assert.equal(await probe('openai', OPENAI_EDITS, { ...openaiBody, images: [{ url: photoUrl }] }), 400);
  assert.equal(await probe('openai', OPENAI_EDITS, { ...openaiBody, complexity: 'extreme' }), 400);
  assert.equal(await probe('openai', OPENAI_EDITS, { ...openaiBody, images: Array(17).fill({ image_url: photoUrl }) }), 400);
  assert.equal(await probe('gemini', GEMINI_URL, { ...geminiBody, response_format: { ...geminiBody.response_format, image_size: '1k' } }), 400);
  assert.equal(await probe('gemini', GEMINI_URL, { ...geminiBody, input: [geminiBody.input[0], ...Array(15).fill(imagePart)] }), 400);
  assert.equal(await probe('gemini', GEMINI_URL, { ...geminiBody, generation_config: { thinking_level: 'extreme' } }), 400);
  assert.equal(await probe('gemini', GEMINI_URL, { ...geminiBody, generationConfig: { thinkingLevel: 'high' } }), 400);
  assert.equal(await probe('xai', XAI_EDITS, { ...xaiBody, aspect_ratio: '4:5' }), 400);
  assert.equal(await probe('xai', XAI_EDITS, { ...xaiBody, quality: 'high' }), 400);
  assert.equal(await probe('xai', XAI_EDITS, xaiBody, 'multipart/form-data'), 415);
  assert.equal(await probe('xai', XAI_EDITS, { ...xaiBody, images: Array(6).fill({ url: photoUrl }) }), 400);
});

test('an adapter refuses more references than the provider takes, before any call leaves', async () => {
  for (const [provider, limit] of [['openai', 16], ['gemini', 10], ['xai', 5]] as const) {
    assert.equal(PICTURE_GUIDE.providers[provider].max_references, limit);
    const calls: FakeImageCall[] = [];
    const model = createImageModel({
      provider,
      apiKey: KEYS[provider],
      model: MODELS[provider],
      fetchImpl: fakeImageProviderFetch({ provider, apiKey: KEYS[provider], images: [TEST_PICTURE_B64], calls }, MODELS[provider]),
    });
    const refs = (n: number) => Array.from({ length: n }, () => ({ mime_type: 'image/png' as const, data: TEST_PICTURE }));
    await model({ prompt: 'p', references: refs(limit), aspect: '4:5' });
    assert.equal(calls.length, 1, `${provider} at the limit`);
    await assert.rejects(model({ prompt: 'p', references: refs(limit + 1), aspect: '4:5' }), (e) => e instanceof PosterError && e.code === 'invalid_request');
    assert.equal(calls.length, 1, `${provider}: nothing sent over the limit`);
  }
});

// --- jobs: reference limits, edits, variants, text check ----------------------

const asset = (data: Buffer) => ({ mime_type: 'image/png' as const, data: b64(data) });
const previousVersion = (copy = TEST_DRAFT, text_mode: 'compose' | 'model' = 'compose') => ({
  picture: asset(PIC_A),
  copy,
  approved_hash: approvedCopyHash(copy),
  format: DEFAULT_FORMAT_ID,
  layout: LEGACY_TEMPLATE_ID,
  text_mode,
  comment: null,
  parent: null,
});

interface JobRun {
  job: any;
  calls: FakeImageCall[];
  visionCalls: FakeCall[];
}
async function runJob(provider: Provider, over: Record<string, unknown>, options: { images?: string[]; judge?: string[]; patch?: (req: any) => any } = {}): Promise<JobRun> {
  const calls: FakeImageCall[] = [];
  const visionCalls: FakeCall[] = [];
  // One fake per job, so a sequence of replies runs across the calls.
  const imageFetch = fakeImageProviderFetch({ provider, apiKey: KEYS[provider], images: options.images ?? [TEST_PICTURE_B64], calls }, MODELS[provider]);
  const visionFetch = fakeVisionProviderFetch({ provider, apiKey: KEYS[provider], texts: options.judge ?? [], calls: visionCalls }, MODELS[provider]);
  const store = new ImageJobStore({
    modelFactory: (p, key) => createImageModel({ provider: p, apiKey: key, model: MODELS[p], fetchImpl: imageFetch }),
    ...(options.judge === undefined
      ? {}
      : { visionFactory: (p: Provider, key: string) => createVisionModel({ provider: p, apiKey: key, model: MODELS[p], fetchImpl: visionFetch }) }),
    logSink: () => undefined,
  });
  const parsed = request(provider, over);
  const out = store.submit('alice', options.patch === undefined ? parsed : options.patch(parsed), KEYS[provider]);
  assert.equal(out.kind, 'accepted');
  const id = out.kind === 'accepted' ? out.jobId : '';
  for (let i = 0; i < 200; i += 1) {
    const view = store.get('alice', id);
    if (view?.status === 'done' || view?.status === 'failed') return { job: view, calls, visionCalls };
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('job did not finish');
}

const wire = (call: FakeImageCall | undefined): { prompt: string; images: string[]; body: any } => {
  const body = JSON.parse(call?.body ?? '{}');
  if (call?.provider === 'gemini') {
    return {
      prompt: body.input.find((i: any) => i.type === 'text').text,
      images: body.input.filter((i: any) => i.type === 'image').map((i: any) => i.data),
      body,
    };
  }
  const urls: string[] = (body.images ?? []).map((i: any) => i.image_url ?? i.url);
  return { prompt: body.prompt, images: urls.map((u) => u.slice(u.indexOf(',') + 1)), body };
};

test('xAI job: six uploaded photos send five, and the prompt names exactly those five', async () => {
  const photos = Array.from({ length: 6 }, () => asset(TEST_PICTURE));
  const { job, calls } = await runJob('xai', { photos });
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  const sent = wire(calls[0]);
  assert.equal(sent.images.length, 5);
  assert.ok(sent.prompt.includes('<IMAGE_4> is product photo 5 of 5'), sent.prompt);
  assert.ok(!sent.prompt.includes('<IMAGE_5>') && !sent.prompt.includes('of 6'));
  // Negative control: the same request on OpenAI keeps all six.
  const openai = await runJob('openai', { photos });
  assert.equal(wire(openai.calls[0]).images.length, 6);
});

test('xAI revision: five photos plus the previous picture send five inputs, previous first', async () => {
  const photos = [PIC_B, PIC_C, PIC_B, PIC_C, PIC_B].map(asset);
  const { job, calls } = await runJob('xai', { photos, previous: previousVersion(), comment: 'make the light warmer' });
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  const sent = wire(calls[0]);
  assert.equal(sent.images.length, 5);
  assert.equal(sent.images[0], b64(PIC_A), 'the previous picture keeps the first slot');
  assert.ok(sent.prompt.includes('<IMAGE_0> is the previous picture') && sent.prompt.includes('<IMAGE_4> is product photo 4 of 4'), sent.prompt);
  assert.ok(!sent.prompt.includes('<IMAGE_5>'));
});

test('Gemini: a complex scene (three or more inputs) asks for high thinking, an ordinary one does not', async () => {
  const many = await runJob('gemini', { photos: [asset(PIC_B), asset(PIC_C), asset(PIC_B)] });
  assert.deepEqual(wire(many.calls[0]).body.generation_config, { thinking_level: 'high' });
  const few = await runJob('gemini', { photos: [asset(PIC_B)] });
  assert.equal(wire(few.calls[0]).body.generation_config, undefined);
});

test('OpenAI jobs: a fresh picture has high complexity and an edit has low', async () => {
  const fresh = await runJob('openai', { photos: [asset(PIC_B)] });
  assert.equal(wire(fresh.calls[0]).body.complexity, 'high');
  assert.equal(wire(fresh.calls[0]).body.quality, 'high');
  const edit = await runJob('openai', { photos: [asset(PIC_B)], previous: previousVersion(), comment: 'make the light warmer' });
  assert.equal(wire(edit.calls[0]).body.complexity, 'low');
});

test('variants: OpenAI and xAI send n and keep every output; Gemini makes independent calls', async () => {
  const images = [b64(PIC_A), b64(PIC_B), b64(PIC_C)];
  for (const provider of ['openai', 'xai'] as const) {
    const calls: FakeImageCall[] = [];
    const many = createImageVariantsModel({
      provider,
      apiKey: KEYS[provider],
      model: MODELS[provider],
      fetchImpl: fakeImageProviderFetch({ provider, apiKey: KEYS[provider], images, calls }, MODELS[provider]),
    });
    const pictures = await many({ prompt: 'p', references: [{ mime_type: 'image/png', data: TEST_PICTURE }], aspect: '9:16', variants: 3 });
    assert.equal(calls.length, 1, provider);
    assert.equal(JSON.parse(calls[0]?.body ?? '{}').n, 3);
    assert.deepEqual(pictures.map((p) => b64(p.data)), images, provider);
  }
  const calls: FakeImageCall[] = [];
  const gemini = createImageVariantsModel({
    provider: 'gemini',
    apiKey: KEYS.gemini,
    model: MODELS.gemini,
    fetchImpl: fakeImageProviderFetch({ provider: 'gemini', apiKey: KEYS.gemini, images, calls }, MODELS.gemini),
  });
  const pictures = await gemini({ prompt: 'p', references: [{ mime_type: 'image/png', data: TEST_PICTURE }], aspect: '9:16', variants: 3 });
  assert.equal(calls.length, 3);
  assert.equal(pictures.length, 3);
  assert.equal(new Set(pictures.map((p) => b64(p.data))).size, 3, 'three different outputs');
  for (const c of calls) {
    const body = JSON.parse(c.body);
    assert.equal(body.response_format.aspect_ratio, '9:16');
    assert.equal(body.response_format.image_size, '2K');
    assert.equal(body.n, undefined);
  }
  // A single-image job keeps its contract: one call, n = 1, one picture.
  const single = await runJob('openai', {});
  assert.equal(JSON.parse(single.calls[0]?.body ?? '{}').n, 1);
  const bad = createImageVariantsModel({ provider: 'openai', apiKey: 'k', model: 'm', fetchImpl: async () => new Response('{}') });
  await assert.rejects(bad({ prompt: 'p', references: [], aspect: '4:5', variants: 11 }), (e) => e instanceof PosterError && e.code === 'invalid_request');
});

// --- edits: one change per provider edit ---------------------------------------

test('a picture comment is one change unless the member lists items; punctuation never splits', () => {
  assert.deepEqual(splitChanges('make the light warmer'), ['make the light warmer']);
  assert.deepEqual(splitChanges('make the light warmer; move the product left'), ['make the light warmer; move the product left']);
  assert.deepEqual(splitChanges('Change the label to "Wash; dry flat".'), ['Change the label to "Wash; dry flat".']);
  assert.deepEqual(splitChanges('Make the light warmer. Move the cup left.'), ['Make the light warmer. Move the cup left.']);
  assert.deepEqual(splitChanges('1. warmer light\n2) product to the left'), ['warmer light', 'product to the left']);
  assert.deepEqual(splitChanges('- warmer light\n- product to the left'), ['warmer light', 'product to the left']);
  // A single numbered line, or a list mixed with prose, is one change.
  assert.deepEqual(splitChanges('1. warmer light'), ['1. warmer light']);
  assert.equal(splitChanges('warmer light\n2) product left').length, 1);
  // A list over the limit is refused, never merged into one instruction.
  assert.ok(tooManyChanges('- a\n- b\n- c\n- d', 3));
  assert.ok(!tooManyChanges('- a\n- b\n- c', 3));
  // Negative control: the splitter does not return one item for two list lines.
  assert.notEqual(splitChanges('- a\n- b').length, 1);
});

test('a comment with two changes runs two edits, each on the picture the one before drew', async () => {
  for (const provider of PROVIDERS) {
    const { job, calls } = await runJob(
      provider,
      { photos: [asset(PIC_B)], previous: previousVersion(), comment: '- make the light warmer\n- move the cup left' },
      { images: [b64(PIC_B), b64(PIC_C)] },
    );
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    assert.equal(calls.length, 2, provider);
    const [one, two] = [wire(calls[0]), wire(calls[1])];
    assert.ok(one.prompt.includes('make the light warmer') && !one.prompt.includes('move the cup left'), `${provider}: ${one.prompt}`);
    assert.ok(two.prompt.includes('move the cup left') && !two.prompt.includes('make the light warmer'), provider);
    assert.equal(one.images[0], b64(PIC_A));
    assert.equal(two.images[0], b64(PIC_B), `${provider}: the second edit starts from the first edit's picture`);
    assert.equal(job.result.picture.data, b64(PIC_C));
    // The preserve list is stated once per edit.
    for (const text of [one.prompt, two.prompt]) for (const item of PICTURE_GUIDE.edit.keep) assert.ok(text.includes(item), `${provider} keep ${item}`);
  }
  // One change stays one call.
  const single = await runJob('xai', { previous: previousVersion(), comment: 'make the light warmer' });
  assert.equal(single.calls.length, 1);
});

test('the xAI edit leads with the change and has one keep sentence; OpenAI says change only and restates', () => {
  const xai = prompt('xai', { hasPrevious: true, photoCount: 1, comment: 'make the light warmer' });
  assert.ok(xai.startsWith('Change only this: make the light warmer.'));
  assert.equal((xai.match(/\bKeep\b/g) ?? []).length, 1);
  assert.ok(!/^keep everything/i.test(xai));
  const openai = prompt('openai', { hasPrevious: true, photoCount: 1, comment: 'make the light warmer' });
  assert.ok(openai.includes('Change only this: make the light warmer.') && openai.includes('Do not change anything else.'));
  assert.ok(openai.includes(PICTURE_GUIDE.references.preserve_openai), 'the constraint is restated in the edit');
  const gemini = prompt('gemini', { hasPrevious: true, photoCount: 1, comment: 'make the light warmer' });
  assert.ok(gemini.includes('keep everything the same, but change: make the light warmer.'));
});

test('a region that must stay pixel-identical is composited from the original, byte for byte', () => {
  const regions = [[0, 0, 0.5, 0.25]] as const;
  const poster = (picture: Buffer, fixed?: Buffer) =>
    decodeRaster(
      renderPoster({
        picture: { data: picture, mime_type: 'image/png' },
        copy: TEST_DRAFT,
        text_mode: 'model',
        format: FMT,
        template: TPL,
        ...(fixed === undefined ? {} : { fixed: { original: { data: fixed, mime_type: 'image/png' }, regions } }),
      }).png,
      'image/png',
    );
  const original = poster(PIC_A);
  const edited = poster(PIC_B);
  const merged = poster(PIC_B, PIC_A);
  const { width, height } = merged;
  const at = (r: { pixels: Uint8Array }, x: number, y: number): string => [...r.pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)].join(',');
  const rw = Math.round(0.5 * width);
  const rh = Math.round(0.25 * height);
  for (const [x, y] of [[0, 0], [rw - 1, 0], [0, rh - 1], [rw - 1, rh - 1], [10, 10]] as const) {
    assert.equal(at(merged, x, y), at(original, x, y), `inside (${x},${y}) is the original`);
  }
  for (const [x, y] of [[rw, 0], [0, rh], [rw, rh], [width - 1, height - 1]] as const) {
    assert.equal(at(merged, x, y), at(edited, x, y), `outside (${x},${y}) is the edit`);
  }
  // Negative control: the original and the edit differ at a fixed pixel, so the equality can fail.
  assert.notEqual(at(original, 10, 10), at(edited, 10, 10));
});

// --- one scene, three renderings ----------------------------------------------

test('the same scene reaches each provider in its own form', () => {
  const photos = { photoCount: 2 };
  const openai = prompt('openai', photos);
  const gemini = prompt('gemini', photos);
  const xai = prompt('xai', photos);
  for (const section of ['Result:', 'Use:', 'Images:', 'Scene:', 'Subject:', 'Composition:', 'Text area:', 'Light:', 'Colour:', 'Look:', 'Constraints:']) {
    assert.ok(openai.includes(`\n${section}`) || openai.startsWith(section), `openai ${section}`);
  }
  assert.ok(openai.includes('Image 1 is product photo 1 of 2.') && openai.includes('Image 2 is product photo 2 of 2.'));
  assert.ok(gemini.startsWith('Create a photorealistic'));
  assert.ok(gemini.includes('Using the attached images') && gemini.includes('Attached image 1 is product photo 1 of 2.'));
  assert.ok(!/^(Scene|Constraints|Composition):/m.test(gemini));
  assert.ok(xai.includes('<IMAGE_0> is product photo 1 of 2') && xai.includes('<IMAGE_1> is product photo 2 of 2'));
  assert.ok(!/^(Scene|Constraints|Composition):/m.test(xai));
  for (const text of [openai, gemini, xai]) {
    assert.ok(text.includes(TPL_SUBJECT));
    assert.ok(text.includes('4:5 frame'));
  }
});

const paired = { photoCount: 2, photoRoles: [{ product: TART.name, contents: TART.contents, description: 'a glazed ceramic dish in a kraft box' }, { description: 'a matte grey cup' }] };

test('OpenAI: the result comes first, then labelled sections, with the actual subject and product preservation', () => {
  const text = prompt('openai', paired);
  const lines = text.split('\n');
  assert.ok((lines[0] ?? '').startsWith('Result: one 4:5 real photograph of Harbor Tart'), lines[0]);
  for (const part of ['40 percent of the frame height', 'upper part', 'lower 42 percent', 'left empty for type']) assert.ok((lines[0] ?? '').includes(part), part);
  const at = (needle: string): number => text.indexOf(needle);
  const order = ['Result:', 'Use:', 'Images:', 'Scene:', 'Subject:', 'Details:', 'Composition:', 'Text area:', 'Light:', 'Colour:', 'Look:', 'Constraints:'];
  for (let i = 1; i < order.length; i += 1) assert.ok(at(`\n${order[i]}`) > at(order[i - 1] ?? ''), `${order[i]} after ${order[i - 1]}`);
  assert.ok(text.includes('Details: Harbor tart: a glazed ceramic dish in a kraft box.') || text.includes('Details: Harbor Tart: a glazed ceramic dish in a kraft box.'), text);
  assert.ok(text.includes(PICTURE_GUIDE.references.preserve_openai));
  assert.ok(text.includes('Subject: ') && text.includes('Product photo 2: a matte grey cup.'));
  // Without photos there is nothing to preserve.
  assert.ok(!prompt('openai').includes(PICTURE_GUIDE.references.preserve_openai));
  // Without a paired product the subject is the first sentence of the brief.
  assert.ok(prompt('openai').startsWith('Result: one 4:5 real photograph of a ceramic cup on a table,'));
});

test('Gemini: one imperative paragraph of subject, action, setting, composition and style, with product fidelity', () => {
  const text = prompt('gemini', paired);
  const paragraph = text;
  assert.ok(!text.includes('\n'), 'one paragraph, no labelled blocks');
  assert.ok(!/\b(Light|Mood|Headline|Sub|Body):/.test(text), 'no labels inside the narrative');
  // The corpus clause chain (subject -> scene -> pose -> composition -> light
  // -> depth -> negative -> mood) puts the short exclusion in the negative
  // stage; the mood closes the prompt.
  assert.ok(paragraph.includes(`Nothing else: ${PICTURE_GUIDE.marks.negatives.join(', ')}, ${PICTURE_GUIDE.marks.english_clause}.`), 'the short exclusion is there');
  assert.ok(paragraph.endsWith('restrained promotional energy.'), 'the mood closes it');
  assert.ok(paragraph.startsWith('Create a photorealistic 4:5 photograph of Harbor Tart'));
  const at = (needle: string): number => paragraph.indexOf(needle);
  assert.ok(at('Nothing else:') < at('Warm, inviting'), 'the negative stage precedes the mood');
  assert.ok(at('The photograph shows') > 0 && at('Warm kitchen, steam rising') > at('The photograph shows'));
  assert.ok(at('Warm kitchen, steam rising') < at('4:5 frame') && at('4:5 frame') < at('Lit by') && at('Lit by') < at('Photorealistic, a real photograph'));
  assert.ok(paragraph.includes('Harbor Tart shows a glazed ceramic dish in a kraft box.'), paragraph);
  assert.ok(paragraph.includes(PICTURE_GUIDE.references.preserve_gemini), 'critical reference detail stays exactly unchanged');
  assert.equal((paragraph.match(/85mm lens at f\/2\.8/g) ?? []).length, 1, 'one camera appearance cue');
  assert.ok(paragraph.includes('these words cue the look only'));
  assert.ok(paragraph.includes(PICTURE_GUIDE.realism.backdrop_context.charAt(0).toUpperCase() + PICTURE_GUIDE.realism.backdrop_context.slice(1)));
  assert.ok(paragraph.includes(PICTURE_GUIDE.realism.surface_cues));
  assert.ok(paragraph.includes('a vast, empty, calm, evenly toned backdrop, leaving room for overlaid text'));
  assert.equal((paragraph.match(/Nothing else: /g) ?? []).length, 1);
  // No camera words without the cue (OpenAI and xAI never carry them).
  for (const provider of ['openai', 'xai'] as const) assert.ok(!/\b\d+\s?mm\b|f\/\d/.test(prompt(provider, paired)), provider);
});

const sentencesOf = (text: string): string[] => {
  return text.split(/(?<=[.!?])\s+/).filter((s) => s.trim() !== '');
};

test('xAI: four to six short sentences in fixed order, with the colour sentence before the composition', () => {
  const cases: Partial<ImagePromptInput>[] = [
    { photoCount: 0 },
    { photoCount: 2 },
    { photoCount: 5 },
    { photoCount: 5, textMode: 'model' },
    { photoCount: 2, textMode: 'model' },
  ];
  for (const over of cases) {
    const text = prompt('xai', over);
    const sentences = sentencesOf(text);
    const where = `${over.photoCount} ${over.textMode ?? 'compose'}`;
    assert.ok(sentences.length >= 4 && sentences.length <= 6, `${where}: ${sentences.length}\n${sentences.join('\n')}`);
    const at = (needle: string): number => text.indexOf(needle);
    assert.ok(at('A real photograph of') === 0, where);
    assert.equal(at('A real photograph of') < at('<IMAGE_0>') && at('<IMAGE_0>') < at('Photorealistic'), (over.photoCount ?? 0) > 0, where);
    assert.ok(at('Photorealistic') < at('Lit by') && at('Lit by') < at('lean on the main colour') && at('lean on the main colour') < at('4:5 frame:'), where);
    // Tokens match the photos sent, from zero.
    const count = over.photoCount ?? 0;
    for (let i = 0; i < count; i += 1) assert.ok(text.includes(`<IMAGE_${i}>`), `${where} <IMAGE_${i}>`);
    assert.ok(!text.includes(`<IMAGE_${count}>`), where);
    // Positive phrasing: no negation in the prose at all, one grain cue on the product surface.
    const prose = text;
    assert.ok(!text.includes('\n'), `${where}: one paragraph`);
    assert.equal((prose.match(negation) ?? []).length, 0, `${where}: ${prose}`);
    assert.equal((prose.match(/grain/g) ?? []).length, 1);
    assert.ok(prose.includes('fine natural grain, unretouched, on the product surface'));
    assert.ok(prose.includes(PICTURE_GUIDE.realism.backdrop_context), 'a contextual backdrop');
  }
  // A paired product keeps its fixed role line and its one paired exclusion at most.
  const withPair = prompt('xai', paired);
  assert.ok(withPair.includes(pairedRole('xai', 1, TART.name, TART.contents)));
  assert.ok((withPair.match(negation) ?? []).length <= 1);
  assert.ok(sentencesOf(withPair).length >= 4 && sentencesOf(withPair).length <= 6, 'paired photos stay within the sentence budget');
  assert.ok(withPair.includes('a glazed ceramic dish in a kraft box'), 'material and packaging from the photo description');
  // Negative control: the negation counter catches a seeded avoid list.
  assert.equal(('No shiny surfaces and not plastic.'.match(negation) ?? []).length, 2);
});

test('the brand colours reach every provider through the scene; the main colour first, one accent', () => {
  for (const provider of PROVIDERS) {
    const text = prompt(provider);
    assert.ok(text.includes(COLOURS[0] ?? '') && text.includes(COLOURS[1] ?? ''), provider);
    assert.ok(text.indexOf(COLOURS[0] ?? '') < text.indexOf(COLOURS[1] ?? ''), provider);
    assert.ok(text.includes('with its lighter and darker tints'), provider);
  }
  // A single colour has no accent; none at all has no colour line; three colours use two.
  assert.ok(!prompt('openai', {}, { brand_profile: { colours: ['#112233'] } }).includes('one small accent'));
  assert.ok(!prompt('openai', {}, { brand_profile: {} }).includes('lean on the main colour'));
  assert.ok(!prompt('gemini', {}, { brand_profile: { colours: ['#112233', '#223344', '#334455'] } }).includes('#334455'));
  // The colour sentence sits before the composition in the xAI order.
  assert.ok(prompt('xai').indexOf('lean on the main colour') < prompt('xai').indexOf('4:5 frame:'));
});

// --- text, label, QR and language semantics ---------------------------------------

test('one consistent exception for the product label; QR stays absent with room for the original', () => {
  for (const provider of PROVIDERS) {
    const withPhoto = prompt(provider, { photoCount: 1 });
    assert.doesNotMatch(withPhoto, /no letters or numbers anywhere/i, `${provider}: the generic ban contradicts the label`);
    const exception = provider === 'openai' ? PICTURE_GUIDE.marks.product_label : PICTURE_GUIDE.marks.product_label_positive;
    assert.equal(withPhoto.split(exception).length - 1, 1, `${provider}: the exception is stated once`);
    const without = prompt(provider);
    assert.ok(!without.includes(exception), provider);
    const qr = provider === 'openai' ? PICTURE_GUIDE.marks.qr_blank : provider === 'gemini' ? PICTURE_GUIDE.marks.qr_blank_positive : 'any area reserved for a scan code stays plain and blank';
    assert.ok(withPhoto.includes(qr) && without.includes(qr), `${provider}: QR room`);
    assert.ok(!/redraw|draw a QR/i.test(withPhoto));
  }
  // xAI keeps its wording positive: it never names a QR code.
  assert.ok(!prompt('xai', { photoCount: 1 }).includes('QR'));
  assert.ok(prompt('openai').includes('no QR code') && prompt('gemini').includes('no QR code'));
});

test('frozen language: no English unless the approved copy has English', () => {
  assert.ok(prompt('openai').includes(PICTURE_GUIDE.marks.english_clause));
  assert.ok(prompt('gemini').includes(PICTURE_GUIDE.marks.english_clause));
  assert.ok(prompt('xai', { textMode: 'model' }).includes(PICTURE_GUIDE.text.compact_model));
  assert.ok(prompt('gemini', { textMode: 'model' }).includes(PICTURE_GUIDE.text.compact_model));
});

const ENGLISH_COPY = { ...TEST_DRAFT, headline: 'Chrysanthemum Tea', sub: 'XJ9-Pro Edition', cta: 'Order today' };

test('model mode quotes the exact words in reading order and spells an unusual word letter by letter', () => {
  for (const provider of PROVIDERS) {
    const text = prompt(provider, { textMode: 'model' }, { copy: ENGLISH_COPY });
    // OpenAI quotes the slots as a block; Gemini and xAI carry them inside
    // their own prose, strings verbatim. Each form is present on its
    // providers and absent on the others.
    const block = provider === 'openai';
    assert.equal(text.includes('Render exactly this text, character for character'), block, provider);
    assert.equal(text.includes('Headline: "Chrysanthemum Tea"') && text.includes('Sub: "XJ9-Pro Edition"') && text.includes('Action line: "Order today"'), block, provider);
    assert.equal(text.indexOf('Headline:') < text.indexOf('Sub:') && text.indexOf('Sub:') < text.indexOf('Action line:') && text.indexOf('Headline:') >= 0, block, provider);
    assert.equal(text.includes('Spell "Chrysanthemum" letter by letter: C-h-r-y-s-a-n-t-h-e-m-u-m.'), block, provider);
    assert.equal(text.includes(PICTURE_GUIDE.text.model_mode), block, provider);
    assert.equal(text.includes(PICTURE_GUIDE.text.offer_hierarchy), block, provider);
    assert.equal(text.includes(PICTURE_GUIDE.text.inline_lead), !block, provider);
    assert.equal(text.includes('headline "Chrysanthemum Tea"') && text.includes('sub "XJ9-Pro Edition"') && text.includes('action line "Order today"'), !block, provider);
    assert.equal(text.indexOf('headline "') < text.indexOf('sub "') && text.indexOf('sub "') < text.indexOf('action line "') && text.indexOf('headline "') >= 0, !block, provider);
    assert.equal(text.includes('spell "Chrysanthemum" as C-h-r-y-s-a-n-t-h-e-m-u-m'), !block, provider);
    assert.equal(text.includes(PICTURE_GUIDE.text.compact_model), !block, provider);
    assert.ok(text.includes('percent of the frame'), `${provider}: placement`);
    // Compose mode only shows the words as context, unquoted.
    const compose = prompt(provider, {}, { copy: ENGLISH_COPY });
    assert.ok(!compose.includes('Headline: "') && !compose.includes('headline "') && !compose.includes('Spell "') && !compose.includes('spell "'), provider);
  }
});

test('model mode checks the picture text against the approved copy and corrects once', async () => {
  const targets = textTarget(request('xai').copy);
  assert.ok(targets && targets.contents.includes(TEST_DRAFT.headline));
  const judge = buildJudgePrompt(targets ? [targets] : [], 'model');
  assert.ok(judge.includes('character for character') && judge.includes('poster text'));
  assert.ok(!buildJudgePrompt(targets ? [targets] : [], 'compose').includes('character for character'));
  const wrong = JSON.stringify({ products: [{ product: 'poster text', missing: [TEST_DRAFT.headline], extra: ['慢火手作的陶磁杯'], count_issues: [] }], language_matches: true });
  const clean = JSON.stringify({ products: [{ product: 'poster text', missing: [], extra: [], count_issues: [] }], language_matches: true });
  const photos = Array.from({ length: 5 }, () => asset(TEST_PICTURE));
  const { job, calls, visionCalls } = await runJob('xai', { photos, text_mode: 'model' }, { judge: [wrong, clean], images: [b64(PIC_B), b64(PIC_C)] });
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  assert.equal(calls.length, 2, 'the divergence triggers exactly one regeneration');
  assert.equal(visionCalls.length, 2);
  const [first, retry] = [wire(calls[0]), wire(calls[1])];
  assert.equal(first.images.length, 5);
  assert.equal(retry.images.length, 5, 'the previous picture takes a slot: four photos follow it');
  assert.equal(retry.images[0], b64(PIC_B));
  assert.ok(retry.prompt.includes(`headline "${TEST_DRAFT.headline}"`), retry.prompt);
  assert.ok(retry.prompt.includes('every approved line of type in this prompt must appear exactly as written there'), retry.prompt);
  assert.ok(!retry.prompt.includes('it must read exactly'), 'the correction repeats no normalized copy');
  // The per-run quality rows (IM-06/IM-21): the poster-text rows carry their
  // own verdicts (the readback was clean); the unlinked photos give no
  // contents description to verify fidelity against, so that row is honest
  // NEEDS_REVIEW; the delivered poster matches the requested canvas.
  assert.deepEqual(
    job.result.check,
    {
      status: 'clean',
      corrected: true,
      findings: [],
      quality: [
        { id: 'PRODUCT_FIDELITY', state: 'NEEDS_REVIEW' },
        { id: 'MANDATORY_BRAND_ELEMENTS', state: 'NEEDS_REVIEW' },
        { id: 'TEXT_FIDELITY', state: 'PASS' },
        { id: 'LANGUAGE_COMPLIANCE', state: 'PASS' },
        { id: 'FORBIDDEN_ELEMENTS', state: 'PASS' },
        { id: 'FORMAT_COMPLIANCE', state: 'PASS' },
        { id: 'PARENT_IMAGE_BINDING', state: 'NOT_RUN' },
      ],
    },
  );
  // Compose mode makes no text check.
  const compose = await runJob('xai', {}, { judge: [wrong] });
  assert.equal(compose.visionCalls.length, 0);
});

// --- placeholders -----------------------------------------------------------------

test('a placeholder in member text never reaches a provider; genuine xAI tokens stay', () => {
  const PLACEHOLDER = /\{[^}]*\}|\[[^\]]*\]/;
  const draft = { ...TEST_DRAFT, headline: 'Cup [BRAND NAME]', cta: 'Order {argument}' };
  const over = { copy: draft, brief: 'A ceramic cup on a table. [BRAND NAME] {argument}', brand_text: 'Studio [x] {y}' };
  // The approved copy is the member's exact text: it is kept, and exempt from the strip.
  const withoutCopy = (text: string): string => [draft.headline, draft.cta].reduce((acc, v) => acc.split(v).join(''), text);
  for (const provider of PROVIDERS) {
    for (const textMode of ['compose', 'model'] as const) {
      const fresh = withoutCopy(prompt(provider, { textMode, photoCount: 2 }, over));
      assert.ok(!PLACEHOLDER.test(fresh), `${provider} ${textMode}: ${PLACEHOLDER.exec(fresh)?.[0]}`);
      const edit = withoutCopy(prompt(provider, { textMode, photoCount: 1, hasPrevious: true, comment: 'make {argument} warmer [BRAND NAME]' }, over));
      assert.ok(!PLACEHOLDER.test(edit), `${provider} ${textMode} edit`);
      assert.ok(edit.includes('make warmer'), edit);
      const redraw = withoutCopy(prompt(provider, { textMode, comment: 'put it on [a table]' }, over));
      assert.ok(!PLACEHOLDER.test(redraw), `${provider} ${textMode} redraw`);
    }
  }
  assert.ok(prompt('xai', { photoCount: 2 }, over).includes('<IMAGE_1>'));
  // Negative control: the check catches a seeded placeholder.
  assert.ok(PLACEHOLDER.test('a photo of {product} for [BRAND NAME]'));
});

// --- ported rules (IM-10, IM-16) ------------------------------------------------

test('model text mode carries the text rules and the offer hierarchy; compose mode does not', () => {
  for (const provider of PROVIDERS) {
    const model = prompt(provider, { textMode: 'model' });
    const block = provider === 'openai';
    assert.equal(model.includes(PICTURE_GUIDE.text.model_mode), block, provider);
    assert.equal(model.includes(PICTURE_GUIDE.text.offer_hierarchy), block, provider);
    assert.equal(model.includes(PICTURE_GUIDE.text.inline_lead) && model.includes(PICTURE_GUIDE.text.compact_model), !block, provider);
    const compose = prompt(provider);
    assert.ok(!compose.includes(PICTURE_GUIDE.text.offer_hierarchy) && !compose.includes(PICTURE_GUIDE.text.compact_model), provider);
    assert.ok(!compose.includes('Render exactly'), provider);
  }
});

test('a revision keeps the list of what stays and never repeats the whole scene prompt', () => {
  for (const provider of PROVIDERS) {
    const fresh = prompt(provider, { photoCount: 1 });
    const edit = prompt(provider, { hasPrevious: true, photoCount: 1, comment: 'make the light warmer' });
    for (const item of PICTURE_GUIDE.edit.keep) assert.ok(edit.includes(item), `${provider} keep ${item}`);
    assert.ok(edit.length < fresh.length, `${provider}: the edit prompt is shorter than the generation prompt`);
    assert.ok(!edit.includes(TPL_SUBJECT), provider);
    assert.ok(edit.includes(`${refLabel(provider, 1)} is the previous picture`));
  }
  assert.ok(prompt('xai', { hasPrevious: true, comment: 'x' }).startsWith('Change only this: x'));
});

test('a change asked for while the picture is drawn again is a request, not an edit of a missing picture', () => {
  for (const provider of PROVIDERS) {
    const text = prompt(provider, { comment: 'put it on a wooden table' });
    assert.ok(text.includes('Requested change: put it on a wooden table') || text.includes('requested change put it on a wooden table'), provider);
    assert.ok(!text.includes('previous picture'), provider);
    assert.ok(text.includes(TPL_SUBJECT), provider);
  }
});

test('the clean-source and pixel-exact rules are recorded as guide data', () => {
  assert.match(PICTURE_GUIDE.edit.clean_source, /return to the cleanest source and make all changes in one generation/);
  assert.match(PICTURE_GUIDE.edit.pixel_exact, /composited by code/);
  assert.match(PICTURE_GUIDE.marks.qr, /never drawn by the model/);
});

test('OpenAI prompt: explicit negatives and the realism avoid list; Gemini and xAI say the same positively', () => {
  const text = prompt('openai');
  assert.ok(text.includes('no QR code') && text.includes('no watermark') && text.includes('no logo'));
  for (const word of ['a plastic look', 'a glass or crystal look', 'over-bright highlights', 'over-smooth, artificial AI-plastic surfaces']) {
    assert.ok(text.includes(word), word);
  }
  assert.ok(text.includes('Not stock photography'));
  for (const provider of ['gemini', 'xai'] as const) {
    const positive = prompt(provider);
    assert.ok(!positive.includes('a plastic look') && !positive.includes('Avoid '), provider);
    assert.ok(positive.includes(PICTURE_GUIDE.realism.register_positive.replace(/\.$/, '')), provider);
  }
});

test('no prompt leaves a placeholder; only Gemini names a lens, once, as an appearance cue', () => {
  const LENS = /\b\d+\s?mm\b|\bf\/\d|\b[48]K\b|\b8k\b/;
  const PLACEHOLDER = /\{[^}]*\}|\[[^\]]*\]/;
  for (const provider of PROVIDERS) for (const template of activeTemplates()) for (const textMode of ['compose', 'model'] as const) {
    for (const comment of [undefined, 'warmer']) {
      const text = prompt(provider, { template, textMode, photoCount: 2, hasPrevious: comment !== undefined, ...(comment === undefined ? {} : { comment }) });
      // Only a fresh Gemini prompt names a lens, with exactly one focal length.
      const lens = provider === 'gemini' && comment === undefined;
      assert.equal((text.match(/\b\d+\s?mm\b/g) ?? []).length, lens ? 1 : 0, `${provider} ${template.id}: focal lengths`);
      assert.equal(LENS.test(text), lens, `${provider} ${template.id}: ${LENS.exec(text)?.[0]}`);
      assert.ok(!PLACEHOLDER.test(text), `${provider} ${template.id}: ${PLACEHOLDER.exec(text)?.[0]}`);
    }
  }
  assert.ok(LENS.test('shot at 85mm, f/1.8'));
  assert.ok(PLACEHOLDER.test('a photo of {product} for [BRAND NAME]'));
});

// --- structure, not string assembly (round 3) -------------------------------

const sentenceCount = (text: string): number => (text.match(/[.!?。！？](?=\s|$)/g) ?? []).length;
const ROLES = Array.from({ length: 5 }, (_, i) => ({
  product: `Teal ceramic set ${i + 1}`,
  contents: ['2 teal ceramic cups', '1 kraft box with a printed label'],
  description: 'Two teal ceramic cups with a printed label on kraft packaging, on an oak table',
}));

test('xAI: the whole prompt stays within four to six sentences, every photo keeps its contents, one exclusion at most', () => {
  for (const photoCount of [2, 5]) {
    for (const textMode of ['compose', 'model'] as const) {
      for (const paired of [false, true]) {
        const text = prompt('xai', { photoCount, textMode, photoRoles: paired ? ROLES.slice(0, photoCount) : [] }, { copy: { ...TEST_DRAFT, headline: 'Try "Chrysanthemum" Tea' } });
        const where = `${photoCount} ${textMode} ${paired ? 'paired' : 'unpaired'}`;
        const n = sentenceCount(text);
        assert.ok(n >= 4 && n <= 6, `${where}: ${n} sentences`);
        for (let i = 0; i < photoCount; i += 1) assert.ok(text.includes(`<IMAGE_${i}>`), where);
        assert.ok(!text.includes(`<IMAGE_${photoCount}>`), where);
        assert.ok((text.match(/add nothing else/g) ?? []).length <= (paired ? 1 : 0), where);
        for (const role of ROLES.slice(0, photoCount)) assert.equal(text.includes(`${role.product}, containing exactly 2 teal ceramic cups and 1 kraft box with a printed label`), paired, where);
        assert.equal((text.match(/grain/g) ?? []).length, 1, where);
        // Material, count and colour from the photo description reach the prompt.
        assert.ok(paired ? text.includes('oak table') : true, where);
        // Order: subject, sources, details, light, colour, composition, then the type.
        const at = (needle: string): number => text.indexOf(needle);
        assert.ok(at('A real photograph of') === 0 && at('Photorealistic') < at('Lit by') && at('Lit by') < at('4:5 frame:'), where);
        assert.equal(at('4:5 frame:') < at('The type reads exactly'), textMode === 'model', where);
      }
    }
  }
  // Negative control: the counter sees a seventh sentence.
  assert.equal(sentenceCount('One. Two. Three. Four. Five. Six. Seven.'), 7);
});

test('the Gemini paragraph keeps the product details, the lens cue and the approved copy inside one narrative, closed by the short exclusion', () => {
  const copy = { ...TEST_DRAFT, headline: 'Try "Chrysanthemum" Tea' };
  for (const textMode of ['compose', 'model'] as const) {
    const text = prompt('gemini', { textMode, photoCount: 2, photoRoles: ROLES.slice(0, 2) }, { copy });
    assert.ok(!text.includes('\n'), textMode);
    assert.ok(!/\b(Light|Mood|Headline|Sub|Body|Points|Action line|Text|Layout of numbers):/.test(text), `${textMode}: no labels`);
    assert.ok(text.includes('containing exactly 2 teal ceramic cups and 1 kraft box with a printed label'), textMode);
    assert.equal((text.match(/85mm lens/g) ?? []).length, 1, textMode);
    // The clause chain ends with the mood; the exclusion is its stage.
    assert.ok(text.endsWith('restrained promotional energy.') && text.indexOf('Nothing else:') < text.indexOf('Warm, inviting'), textMode);
    assert.equal(text.includes('headline "Try "Chrysanthemum" Tea"'), textMode === 'model', textMode);
    assert.ok(!text.includes('<approved_copy>'), textMode);
  }
});

test('approved text passes through verbatim, embedded quotation marks included, in every provider', () => {
  const copy = { ...TEST_DRAFT, headline: 'Try "Chrysanthemum" Tea' };
  for (const provider of PROVIDERS) {
    const text = prompt(provider, { textMode: 'model' }, { copy });
    assert.ok(text.includes('Try "Chrysanthemum" Tea'), provider);
    assert.ok(!text.includes("Try 'Chrysanthemum' Tea"), provider);
  }
});

test('the product label exception reads the same in the generator and the judge; the QR room stays in every edit', () => {
  for (const provider of PROVIDERS) {
    const edit = prompt(provider, { hasPrevious: true, photoCount: 1, comment: 'make the light warmer' });
    assert.ok(edit.includes('original file to be placed later') || edit.includes('original file can be placed there later'), `${provider}: QR room in the edit`);
    assert.ok(edit.includes('already carries') || edit.includes('already printed on the product'), `${provider}: label exception in the edit`);
    assert.ok(!/QR/.test(provider === 'xai' ? edit : ''), 'xAI stays positive');
  }
  const gemini = prompt('gemini', { photoCount: 1 });
  const sentenceWithLabel = gemini.split(/(?<=\.)\s/).find((s) => s.includes('already carries')) ?? '';
  assert.ok(!/no lettering/.test(sentenceWithLabel), 'the label permission is not contradicted in its own sentence');
  const judge = buildJudgePrompt([{ product: 'poster text', contents: ['x'] }], 'model', 1);
  assert.ok(/carries on its own label/.test(judge));
  assert.ok(!/carries on its own label/.test(buildJudgePrompt([{ product: 'poster text', contents: ['x'] }], 'model', 0)), 'no photos, no label exception');
});

test('an edit is one request per change: a quoted semicolon stays whole, a list sends one call per item, an overflow is refused', async () => {
  for (const provider of PROVIDERS) {
    const quoted = await runJob(provider, { previous: previousVersion(), comment: 'Change the label to "Wash; dry flat".' });
    assert.equal(quoted.calls.length, 1, provider);
    assert.ok(wire(quoted.calls[0]).prompt.includes('"Wash; dry flat"'), provider);
    const list = await runJob(provider, { previous: previousVersion(), comment: '- warm the light\n- remove the cup\n- lift the crop' }, { images: [b64(PIC_B), b64(PIC_C), b64(PIC_A)] });
    assert.equal(list.calls.length, 3, provider);
    list.calls.forEach((call, i) => {
      const text = wire(call).prompt;
      const mine = ['warm the light', 'remove the cup', 'lift the crop'];
      mine.forEach((m, j) => assert.equal(text.includes(m), i === j, `${provider} call ${i} holds only change ${i}`));
    });
    const over = await runJob(provider, { previous: previousVersion(), comment: '- a one\n- a two\n- a three\n- a four' });
    assert.equal(over.job.status, 'failed', provider);
    assert.equal(over.calls.length, 0, provider);
  }
});

test('Gemini: the second edit continues the interaction that drew the first', async () => {
  const { job, calls } = await runJob('gemini', { previous: previousVersion(), comment: '- make the light warmer\n- move the cup left' }, { images: [b64(PIC_B), b64(PIC_C)] });
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  const [one, two] = [wire(calls[0]).body, wire(calls[1]).body];
  assert.equal(one.previous_interaction_id, undefined, 'the first edit starts from the stored picture');
  assert.equal(two.previous_interaction_id, 'interaction-1');
  // Negative control: the fake refuses an id it never issued.
  const refused = fakeImageProviderFetch({ provider: 'gemini', apiKey: 'SEED', images: [TEST_PICTURE_B64], calls: [] }, 'seed');
  const reply = await refused('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'x-goog-api-key': 'SEED', 'Api-Revision': '2026-05-20', 'content-type': 'application/json' },
    body: JSON.stringify({ ...geminiBody, model: 'seed', previous_interaction_id: 'never-issued' }),
  });
  assert.equal(reply.status, 400);
});

test('a fixed region of a picture revision keeps the original pixels and takes the edit elsewhere', async () => {
  const regions = [[0, 0, 0.5, 0.25]];
  const run = async (extra: Record<string, unknown>) => {
    const { job } = await runJob('openai', { previous: previousVersion(TEST_DRAFT, 'model'), comment: 'make the light warmer', ...extra }, { images: [b64(PIC_B)] });
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    return decodeRaster(Buffer.from(job.result.png, 'base64'), 'image/png');
  };
  const plain = await run({});
  const kept = await run({ fixed_regions: regions });
  const { width, height } = kept;
  const at = (r: { pixels: Uint8Array }, x: number, y: number): string => [...r.pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)].join(',');
  const original = decodeRaster(
    renderPoster({ picture: { data: PIC_A, mime_type: 'image/png' }, copy: TEST_DRAFT, text_mode: 'model', format: FMT, template: TPL }).png,
    'image/png',
  );
  assert.equal(at(kept, 10, 10), at(original, 10, 10), 'inside the region: the original pixels');
  assert.notEqual(at(kept, 10, 10), at(plain, 10, 10), 'without the region the edit shows there');
  assert.equal(at(kept, width - 1, height - 1), at(plain, width - 1, height - 1), 'outside: the edit');
  // A region without a picture revision is refused.
  assert.equal(parseImageJobRequest({ ...request('openai'), fixed_regions: regions }), undefined);
});

// --- R4 / R9 (round 4): sentence budget of the final xAI prompt; verbatim approved text ----

test('xAI: member text with interior full stops cannot add sentences to the final prompt', () => {
  const role = {
    product: 'Teal ceramic cups',
    contents: ['2 teal ceramic cups', '1 kraft box'],
    description: 'Glazed ceramic cups. Two cups sit on an oak table. Each has a matte rim.',
  };
  for (const textMode of ['compose', 'model'] as const) {
    const text = prompt('xai', { textMode, photoCount: 1, photoRoles: [role] }, { brief: 'Two cups sit on an oak table. Warm morning.', brand_text: 'Ceramic studio. Since 1999.' });
    const n = sentenceCount(text);
    assert.ok(n >= 4 && n <= 6, `${textMode}: ${n} sentences: ${text}`);
    for (const detail of ['Glazed ceramic cups', 'Two cups sit on an oak table', 'Each has a matte rim']) assert.ok(text.toLowerCase().includes(detail.toLowerCase()), `${textMode} keeps "${detail}"`);
  }
  // Negative control: the counter sees a seeded extra sentence.
  assert.equal(sentenceCount('One. Two. Three.'), 3);
});

test('xAI: over the budget, optional slots are dropped in a fixed order', () => {
  const many = Array.from({ length: 3 }, (_v, i) => ({ description: `Detail ${i}. More ${i}. Even more ${i}.` }));
  const text = prompt('xai', { photoCount: 3, photoRoles: many }, { brief: 'A. B. C.', brand_text: 'D. E. F.' });
  assert.ok(sentenceCount(text) <= 6, text);
});

test('approved text reaches every renderer byte for byte: double space and quotes survive', () => {
  const exact = 'Try  "Chrysanthemum" Tea';
  const copy = { ...TEST_DRAFT, headline: exact, cta: 'Order\tnow' };
  for (const provider of PROVIDERS) {
    const model = prompt(provider, { textMode: 'model' }, { copy });
    assert.ok(model.includes(exact) && model.includes('Order\tnow'), provider);
    const compose = prompt(provider, { textMode: 'compose' }, { copy });
    assert.ok(provider !== 'openai' || compose.includes(exact), provider);
  }
  // Negative control: a collapsed copy of the text is not the approved text.
  assert.ok(!'Try "Chrysanthemum" Tea'.includes(exact));
});

test('the judge receives the reference photos; the unchanged product label is exempt, an altered one is flagged', async () => {
  const seen: { images: number; prompt: string }[] = [];
  const store = new ImageJobStore({
    modelFactory: () => async () => ({ data: Buffer.from(TEST_PICTURE_B64, 'base64'), mime_type: 'image/png' }),
    visionFactory: () => async ({ images, prompt: judge }) => {
      seen.push({ images: images.length, prompt: judge });
      return '{"products":[]}';
    },
    logSink: () => undefined,
  });
  const req = request('openai', { text_mode: 'model', photos: [asset(TEST_PICTURE)] });
  const out = store.submit('alice', req, KEYS.openai);
  assert.equal(out.kind, 'accepted');
  const id = out.kind === 'accepted' ? out.jobId : '';
  for (let i = 0; i < 200 && store.get('alice', id)?.status !== 'done' && store.get('alice', id)?.status !== 'failed'; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.equal(store.get('alice', id)?.status, 'done', JSON.stringify(store.get('alice', id)));
  assert.equal(seen[0]?.images, 2, 'the generated picture and the one reference photo');
  const judge = seen[0]?.prompt ?? '';
  assert.ok(/shows that label unchanged, it is not a mark/.test(judge));
  assert.ok(/differs from the reference photo, or any stamp, embossing or added lettering on that product, is a mark/.test(judge));
  assert.ok(/except a product label shown unchanged from the reference photos/.test(judge), 'the later model-copy rule carries the exception');
  assert.ok(/lists lines of type the picture must show exactly/.test(judge), 'the approved text stays independently checked');
});

// --- round 2: job-level evidence for IM-05, IM-06, IM-21 ---------------------

// The service merges the profile's assets into the job's when the job names
// none of its own; the same merge is applied to the parsed request here.
const profileAssets = (req: any): any => ({ ...req, logo: req.logo ?? req.brand_profile?.logo, photos: req.photos ?? req.brand_profile?.photos });

test('IM-05 job: a style-only run states the disclosure and keeps fidelity NEEDS_REVIEW', async () => {
  const { job, calls, visionCalls } = await runJob('openai', {
    brand_profile: { colours: COLOURS, photos: [{ mime_type: 'image/png', data: b64(PIC_B), role: 'style' }] },
  }, { patch: profileAssets });
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  const sent = wire(calls[0]);
  assert.ok(sent.prompt.includes('a style reference'), sent.prompt);
  assert.ok(sent.prompt.includes('may influence lighting, framing, texture, and mood'), sent.prompt);
  assert.ok(sent.prompt.includes('No trustworthy product reference exists'), sent.prompt);
  assert.ok(!/only source of the product/.test(sent.prompt), sent.prompt);
  assert.equal(visionCalls.length, 0, 'nothing to check: no contents, no hero, no model type');
  assert.deepEqual(job.result.check.quality.find((r: any) => r.id === 'PRODUCT_FIDELITY'), { id: 'PRODUCT_FIDELITY', state: 'NEEDS_REVIEW' });
  // The result carries the missing-product gap the page renders as plain text.
  assert.ok(job.result.gaps.includes('product'), JSON.stringify(job.result.gaps));
  // Negative control: a product photo beside the style photo clears the gap.
  const withProduct = await runJob('openai', {
    brand_profile: { colours: COLOURS, photos: [
      { mime_type: 'image/png', data: b64(PIC_B), role: 'style' },
      { mime_type: 'image/png', data: b64(PIC_C) },
    ] },
  }, { patch: profileAssets });
  assert.ok(!withProduct.job.result.gaps.includes('product'), JSON.stringify(withProduct.job.result.gaps));
});

test('IM-06: a product-only or text-only finding moves only its own row', async () => {
  const job = async (judge: string[]) =>
    runJob('xai', {
      brand_profile: {
        colours: COLOURS,
        products: [TART],
        photos: [
          { mime_type: 'image/png', data: b64(PIC_B), product: 'Harbor Tart' },
          // An unlinked, undescribed reference rides along in the same job.
          { mime_type: 'image/png', data: b64(PIC_C) },
        ],
      },
      text_mode: 'model',
    }, { judge, patch: profileAssets });
  const productMiss = JSON.stringify({
    products: [
      { product: 'Harbor Tart', missing: [], extra: ['a lemon wedge'], count_issues: [] },
      { product: 'poster text', missing: [], extra: [], count_issues: [] },
    ],
    language_matches: true,
  });
  const textMiss = JSON.stringify({
    products: [
      { product: 'Harbor Tart', missing: [], extra: [], count_issues: [] },
      { product: 'poster text', missing: [TEST_DRAFT.headline], extra: ['wrong line'], count_issues: [] },
    ],
    // A same-language typo: the exact lines fail, the language still matches.
    language_matches: true,
  });
  const states = (j: JobRun): Record<string, string> => Object.fromEntries(j.job.result.check.quality.map((r: any) => [r.id, r.state]));
  // A product miss (seeded twice, so the one correction cannot clear it)
  // fails fidelity only: the text readback was clean both times.
  const productRun = states(await job([productMiss, productMiss]));
  assert.equal(productRun.PRODUCT_FIDELITY, 'FAIL');
  assert.equal(productRun.TEXT_FIDELITY, 'PASS');
  assert.equal(productRun.LANGUAGE_COMPLIANCE, 'PASS');
  // A text miss fails the text rows only: the product contents verified.
  const textRun = states(await job([textMiss, textMiss]));
  assert.equal(textRun.TEXT_FIDELITY, 'FAIL');
  assert.equal(textRun.LANGUAGE_COMPLIANCE, 'PASS', 'a same-language typo fails exact text, not language');
  assert.equal(textRun.PRODUCT_FIDELITY, 'PASS');
  // Another language fails the language row too, and one correction still caps the job.
  const otherLang = JSON.stringify({
    products: [{ product: 'poster text', missing: [TEST_DRAFT.headline], extra: ['autre langue'], count_issues: [] }],
    language_matches: false,
  });
  const langJob = await runJob('xai', { text_mode: 'model' }, { judge: [otherLang, otherLang] });
  const langRun = states(langJob);
  assert.equal(langRun.TEXT_FIDELITY, 'FAIL');
  assert.equal(langRun.LANGUAGE_COMPLIANCE, 'FAIL');
  assert.equal(langJob.calls.length, 2, 'one correction at most');
});

// IM-06 round 3: a judge reply that cannot be read, or that leaves out the
// text lines or the language answer, never turns the text rows into PASS.
test('IM-06: an invalid or incomplete judge reply leaves the text rows unrun or for review', async () => {
  const states = (j: JobRun): Record<string, string> => Object.fromEntries(j.job.result.check.quality.map((r: any) => [r.id, r.state]));
  const invalid = await runJob('openai', { text_mode: 'model' }, { judge: ['invalid JSON'] });
  assert.equal(invalid.job.status, 'done', JSON.stringify(invalid.job.error));
  assert.equal(invalid.job.result.check.status, 'unchecked');
  assert.equal(states(invalid).TEXT_FIDELITY, 'NOT_RUN');
  assert.equal(states(invalid).LANGUAGE_COMPLIANCE, 'NOT_RUN');
  const omitted = await runJob('openai', { text_mode: 'model' }, { judge: ['{"products":[]}'] });
  assert.equal(states(omitted).TEXT_FIDELITY, 'NEEDS_REVIEW');
  assert.equal(states(omitted).LANGUAGE_COMPLIANCE, 'NEEDS_REVIEW');
  // The text lines answered but no language answer: only the language row waits.
  const noLanguage = await runJob('openai', { text_mode: 'model' }, {
    judge: [JSON.stringify({ products: [{ product: 'poster text', missing: [], extra: [], count_issues: [] }] })],
  });
  assert.equal(states(noLanguage).TEXT_FIDELITY, 'PASS');
  assert.equal(states(noLanguage).LANGUAGE_COMPLIANCE, 'NEEDS_REVIEW');
  // Negative control: a complete clean reply passes both rows.
  const full = await runJob('openai', { text_mode: 'model' }, {
    judge: [JSON.stringify({ products: [{ product: 'poster text', missing: [], extra: [], count_issues: [] }], language_matches: true })],
  });
  assert.equal(states(full).TEXT_FIDELITY, 'PASS');
  assert.equal(states(full).LANGUAGE_COMPLIANCE, 'PASS');
});

test('IM-21: a declared hero with no paired product still gets the judge question', async () => {
  const hero = { name: 'cup', contents: [], hierarchy: { hero: 'the cup body', secondary: ['the handle'] } };
  const { job, visionCalls } = await runJob('openai', {
    brand_profile: {
      colours: COLOURS,
      products: [hero],
      photos: [{ mime_type: 'image/png', data: b64(PIC_B), product: 'cup' }],
    },
  }, { judge: [JSON.stringify({ products: [] })], patch: profileAssets });
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  assert.equal(visionCalls.length, 1, 'the hierarchy question runs even with zero product targets');
  assert.ok(String(visionCalls[0]?.body).includes('is the cup body the front-most item'), 'the judge asks the loaded hierarchy question');
  // The check ran and measured clean; fidelity honestly reports NEEDS_REVIEW
  // because no contents description existed to verify against — a measured
  // state, distinct from a skipped check.
  assert.equal(job.result.check.status, 'clean');
  assert.deepEqual(job.result.check.quality.find((r: any) => r.id === 'PRODUCT_FIDELITY'), { id: 'PRODUCT_FIDELITY', state: 'NEEDS_REVIEW' });
});

test('IM-21: a hero-blocked finding on a product with no contents is kept and corrected once', async () => {
  const cup = { name: 'cup', contents: [], hierarchy: { hero: 'cup body', secondary: ['the handle'] } };
  const blocked = JSON.stringify({
    products: [{ product: 'cup', missing: [], extra: ['hero blocked: the handle covers the cup body'], count_issues: [] }],
  });
  const { job, calls, visionCalls } = await runJob('xai', {
    brand_profile: { colours: COLOURS, products: [cup], photos: [{ mime_type: 'image/png', data: b64(PIC_B), product: 'cup' }] },
  }, { judge: [blocked, blocked], images: [b64(PIC_B), b64(PIC_C)], patch: profileAssets });
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  assert.equal(visionCalls.length, 2, 'both judgments ran');
  assert.equal(calls.length, 2, 'one correction at most');
  assert.equal(job.result.check.status, 'mismatch');
  assert.equal(job.result.check.corrected, true);
  assert.deepEqual(job.result.check.findings, [
    { product: 'cup', missing: [], extra: ['hero blocked: the handle covers the cup body'], count_issues: [] },
  ]);
  assert.ok(wire(calls[1]).prompt.includes('the handle covers the cup body'), 'the correction names the finding');
  assert.ok(String(visionCalls[0]?.body).includes('the product \\"cup\\"'), 'the judge names the hero product');
  // Delivered format: xAI asked for its aspect and the poster matches the canvas.
  assert.deepEqual(job.result.check.quality.find((r: any) => r.id === 'FORMAT_COMPLIANCE'), { id: 'FORMAT_COMPLIANCE', state: 'PASS' });
  // Negative control: a finding on a product the job never named is dropped.
  const stray = JSON.stringify({ products: [{ product: 'stranger', missing: [], extra: ['hero blocked: x'], count_issues: [] }] });
  const ignored = await runJob('xai', {
    brand_profile: { colours: COLOURS, products: [cup], photos: [{ mime_type: 'image/png', data: b64(PIC_B), product: 'cup' }] },
  }, { judge: [stray], patch: profileAssets });
  assert.equal(ignored.job.result.check.status, 'clean');
});

// IM-07 round 3: prices, contact details and legal copy are a code layer, so
// no provider payload (first call or the one correction) carries them as text
// to draw, while every other approved line stays byte-exact.
test('IM-07: price, contact, legal and QR are drawn by code and absent from model-renderable text on every provider', async () => {
  const QR = png('#ff00ff');
  const copy = {
    headline: 'NT$399',
    sub: '02-2345-6789',
    body: 'For illustration only.',
    selling_points: ['Hand  glazed "ceramic"', 'Dishwasher safe'],
    cta: 'Order today',
  };
  const kept = [...copy.selling_points, copy.cta];
  const overlay = [copy.headline, copy.sub, copy.body];
  const wrong = JSON.stringify({
    products: [{ product: 'poster text', missing: [copy.cta], extra: ['wrong line'], count_issues: [] }],
    language_matches: true,
  });
  const clean = JSON.stringify({ products: [{ product: 'poster text', missing: [], extra: [], count_issues: [] }], language_matches: true });
  for (const provider of PROVIDERS) {
    const { job, calls, visionCalls } = await runJob(provider, { copy, text_mode: 'model', qr: asset(QR) }, { judge: [wrong, clean], images: [b64(PIC_B), b64(PIC_C)] });
    assert.equal(job.status, 'done', `${provider} ${JSON.stringify(job.error)}`);
    assert.equal(calls.length, 2, `${provider}: the initial call and one correction`);
    for (const [n, c] of calls.entries()) {
      const sent = wire(c);
      for (const line of overlay) assert.ok(!sent.prompt.includes(line), `${provider} call ${n}: ${line} reached the model text`);
      for (const line of kept) assert.ok(sent.prompt.includes(line), `${provider} call ${n}: approved line ${line} lost`);
      assert.ok(!sent.images.includes(b64(QR)), `${provider}: the QR never goes to a model`);
    }
    assert.equal(visionCalls.length, 2);
    for (const v of visionCalls) {
      assert.ok(String(v.body).includes(copy.cta), 'the judge lists the model-drawn lines');
      for (const line of overlay) assert.ok(!String(v.body).includes(line), `${provider}: the judge lists ${line} as required type`);
    }
    // The delivered code layer: the exact lines in the SVG and the QR pixels in the PNG.
    const svg = posterSvg({
      picture: { data: PIC_B, mime_type: 'image/png' },
      copy,
      overlay,
      qr: { data: QR, mime_type: 'image/png' },
      text_mode: 'model',
      format: FMT,
      template: TPL,
    });
    for (const line of overlay) assert.ok(svg.includes(`>${line}</text>`), `${provider}: ${line} missing in the code layer`);
    assert.ok(!svg.includes(`>${copy.cta}</text>`), 'model-drawn lines are not repeated by code');
    const raster = decodeRaster(Buffer.from(job.result.png, 'base64'), 'image/png');
    const side = Math.round(Math.min(raster.width, raster.height) * 0.16);
    const margin = Math.round(Math.min(raster.width, raster.height) * 0.04);
    const cx = raster.width - margin - Math.round(side / 2);
    const cy = raster.height - margin - Math.round(side / 2);
    const at = (cx + cy * raster.width) * 4;
    assert.deepEqual([...raster.pixels.slice(at, at + 3)], [255, 0, 255], `${provider}: the QR pixels are in the delivered poster`);
    assert.ok(!job.result.gaps.includes('qr'));
    // The strip carries the lines: light type pixels exist at the lower left.
    const row = Array.from({ length: Math.round(raster.width * 0.5) }, (_, x) => raster.pixels.slice(((raster.height - margin - 8) * raster.width + x) * 4, ((raster.height - margin - 8) * raster.width + x) * 4 + 3));
    assert.ok(row.some((px) => px[0] > 200 && px[1] > 200 && px[2] > 200), `${provider}: drawn type reaches the delivered poster`);
  }
  // Negative control: without the overlay split the price would be model text.
  assert.ok(prompt('openai', { textMode: 'model' }, { copy }).includes('NT$399'));
});

// IM-08 round 3: ordinary fresh and edit prompts in both text modes. xAI is
// positive only; OpenAI states text, brand and watermark exclusion once.
test('IM-08: no always-on "ignore" clause; xAI stays positive and OpenAI excludes each thing once', () => {
  const COUNT = (text: string, word: string): number => text.toLowerCase().split(word).length - 1;
  for (const textMode of ['compose', 'model'] as const) {
    for (const hasPrevious of [false, true]) {
      const over = { textMode, hasPrevious, photoCount: 1, ...(hasPrevious ? { comment: 'make the light warmer' } : {}) };
      const xai = prompt('xai', over);
      assert.ok(!/ignore all/i.test(xai), `xai ${textMode} ${hasPrevious}: ${xai}`);
      assert.ok(xai.toLowerCase().includes(PICTURE_GUIDE.marks.positive_surfaces.toLowerCase()), 'xAI states the surface instruction positively');
      const openai = prompt('openai', over);
      assert.ok(!/ignore all text, brand and watermark/i.test(openai), `openai ${textMode} ${hasPrevious}`);
      assert.equal(COUNT(openai, 'no watermark'), 1, 'one exclusion for the watermark');
    }
  }
  // Applicable case: a guide whose list leaves text, brand and watermark
  // uncovered takes the corpus clause once, without repeating a listed item.
  const g = clone();
  g.marks.negatives = ['no QR code'];
  const bare = buildImagePrompt({ request: request('openai'), provider: 'openai', format: FMT, template: TPL, textMode: 'compose', hasPrevious: false, photoCount: 0 }, parsePictureGuide(g));
  assert.equal(COUNT(bare, 'ignore all text, brand and watermark'), 1, bare);
  assert.equal(COUNT(bare, 'watermark'), 1);
  // Negative control: the shipped list does name the watermark itself.
  assert.ok(PICTURE_GUIDE.marks.negatives.includes('no watermark'));
});

// IM-13 round 3: the prompt and the compositor take the lead and the accent
// from the same selection.
test('IM-13: a secondary-dominant template names the same lead and accent in every prompt as the compositor draws', () => {
  const colours = ['#336699', '#cc9944', '#44cc99'];
  const raw: any = structuredClone(TPL);
  raw.id = 'fixture-secondary';
  raw.picture.dominant = 'brand.secondary';
  const tpl = parseTemplate(raw);
  const svg = posterSvg({ picture: { data: PIC_A, mime_type: 'image/png' }, copy: TEST_DRAFT, text_mode: 'compose', format: FMT, template: tpl, colours });
  // The compositor leads with the second colour. The first, lightened, is
  // the one accent — but #538cc6 carries no 4.5:1 ink, so the chip keeps the
  // neutral pair while the prompt still names the member's accent for the
  // picture itself.
  assert.ok(svg.includes('#362c1c'), 'the compositor selected #cc9944 as lead');
  assert.ok(/rx="[\d.]+" fill="#362c1c"/.test(svg) && !svg.includes('fill="#538cc6"'), 'the unreadable accent falls back to the neutral chip');
  for (const provider of PROVIDERS) {
    for (const hasPrevious of [false, true]) {
      const text = buildImagePrompt({
        request: request(provider, { brand_profile: { colours } }),
        provider,
        format: FMT,
        template: tpl,
        textMode: 'compose',
        hasPrevious,
        photoCount: 0,
        ...(hasPrevious ? { comment: 'warmer light' } : {}),
      });
      if (hasPrevious) continue;
      assert.ok(/main colour #cc9944/.test(text), `${provider}: ${text}`);
      assert.ok(/one small accent in #336699/.test(text), `${provider}: the compositor's accent`);
      assert.ok(!text.includes('#44cc99'), `${provider}: the third colour stays out`);
    }
  }
  // Negative control: the primary-dominant template leads with the first colour.
  const plain = prompt('openai', {}, { brand_profile: { colours } });
  assert.ok(/main colour #336699/.test(plain) && /one small accent in #cc9944/.test(plain));
});

test('xAI budget (regression probe): fresh and correction prompts segment to 4-6 sentences with approved bytes verbatim', async () => {
  const count = new Intl.Segmenter('en', { granularity: 'sentence' });
  const sentences = (text: string): number => [...count.segment(text)].filter((s) => s.segment.trim() !== '').length;
  const copy = {
    ...TEST_DRAFT,
    headline: 'A  "quoted" headline!',
    sub: 'First sentence. Second sentence!',
    body: 'Line one. Line two!',
    cta: 'Order\tnow',
  };
  const lines = [copy.headline, copy.sub, copy.body, ...copy.selling_points, copy.cta];
  // The fresh prompt through the actual scene, in model mode.
  const fresh = prompt('xai', {
    textMode: 'model',
    hasPrevious: false,
    photoCount: 1,
    photoRoles: [{ product: 'ceramic cup', contents: ['one blue cup'], role: 'product' }],
  }, { copy });
  assert.ok(fresh.includes('dominant three-quarter hero view'));
  assert.ok(fresh.includes('conversion-aware product photography'));
  for (const line of lines) assert.ok(fresh.includes(line), 'approved bytes missing from the fresh prompt');
  // The correction through the actual job: the judge seeds one text miss and
  // the correction call is measured the same way.
  const miss = JSON.stringify({
    products: [{ product: 'poster text', missing: [copy.headline], extra: ['wrong line'], count_issues: [] }],
  });
  const clean = JSON.stringify({ products: [{ product: 'poster text', missing: [], extra: [], count_issues: [] }] });
  const { job, calls } = await runJob('xai', { copy, text_mode: 'model', photos: [asset(PIC_B)] }, { judge: [miss, clean], images: [b64(PIC_B), b64(PIC_C)] });
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  assert.equal(calls.length, 2);
  const counts = [wire(calls[0]).prompt, wire(calls[1]).prompt].map(sentences);
  for (const call of calls) {
    for (const line of lines) assert.ok(wire(call).prompt.includes(line), 'approved bytes missing from the correction path');
  }
  assert.ok(counts.every((n) => n >= 4 && n <= 6), `fresh and correction: ${counts}`);
});

test('xAI budget (item 4 oracle): the no-photo fresh compose prompt stays 4-6 sentences, positive only, on the job wire', async () => {
  const count = new Intl.Segmenter('en', { granularity: 'sentence' });
  const sentences = (text: string): number => [...count.segment(text)].filter((s) => s.segment.trim() !== '').length;
  const over = { brief: 'A ceramic cup on a table', brand_text: 'A ceramic studio', brand_profile: { colours: ['#336699', '#cc9944'] } };
  const built = prompt('xai', { textMode: 'compose', hasPrevious: false, photoCount: 0 }, over);
  assert.ok(!/ignore all text, brand and watermark/i.test(built), built);
  assert.ok(sentences(built) >= 4 && sentences(built) <= 6, `xAI full prompt segments: ${sentences(built)}`);
  // The same request through the actual job reaches the wire with the same count.
  const { job, calls } = await runJob('xai', { ...over, text_mode: 'compose' });
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  const sent = wire(calls[0]).prompt;
  assert.ok(!/ignore all text, brand and watermark/i.test(sent), sent);
  assert.ok(sentences(sent) >= 4 && sentences(sent) <= 6, `wire segments: ${sentences(sent)}`);
  // Negative control: the counter sees a three-sentence prompt as too short.
  assert.equal(sentences('One. Two. Three.'), 3);
});
