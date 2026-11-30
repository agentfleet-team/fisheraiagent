// Picture guide and provider adapters (agentfleet-team/fisheraiagent#182):
// the guide is validated data, one scene spec renders three ways, and each
// provider call carries its own size, quality and reference shape. Provider
// fakes only; nothing here reaches a network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvedCopyHash, parseImageJobRequest, PROVIDERS, type Provider } from '../src/poster/contract.js';
import { DEFAULT_FORMAT_ID, FORMATS } from '../src/poster/formats.js';
import { buildImagePrompt } from '../src/poster/imageprompt.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { parsePictureGuide, PICTURE_GUIDE } from '../src/poster/pictureguide.js';
import { activeTemplates, LEGACY_TEMPLATE_ID, TEMPLATES } from '../src/poster/templates.js';
import { fakeImageProviderFetch, type FakeImageCall } from './fakes-poster.js';
import { refLabel, TEST_DRAFT, TEST_PICTURE, TEST_PICTURE_B64 } from './poster-image-helpers.js';

const FMT = FORMATS[DEFAULT_FORMAT_ID];
const TPL = TEMPLATES[LEGACY_TEMPLATE_ID];
const MODELS: Record<Provider, string> = { gemini: 'gemini-test', openai: 'openai-test', xai: 'xai-test' };

const request = (provider: Provider) => {
  const parsed = parseImageJobRequest({
    copy: TEST_DRAFT,
    approved_hash: approvedCopyHash(TEST_DRAFT),
    brief: 'A ceramic cup on a table.',
    brand_text: '',
    provider,
  });
  assert.ok(parsed);
  return parsed;
};

const prompt = (provider: Provider, over: Partial<Parameters<typeof buildImagePrompt>[0]> = {}): string =>
  buildImagePrompt({
    request: request(provider),
    provider,
    format: FMT,
    template: TPL,
    textMode: 'compose',
    hasPrevious: false,
    photoCount: 0,
    ...over,
  });

const clone = (): any => JSON.parse(JSON.stringify(PICTURE_GUIDE));

// --- the guide is validated data ---------------------------------------------

test('the picture guide loads with a version id and every size legal', () => {
  assert.equal(PICTURE_GUIDE.id, 'picture-guide');
  assert.ok(PICTURE_GUIDE.version >= 1);
  assert.ok(parsePictureGuide(clone()));
});

test('the guide loader refuses an illegal size, a lowercase image size, a placeholder and an unknown key', () => {
  const bad = (edit: (g: any) => void): void => {
    const g = clone();
    edit(g);
    assert.throws(() => parsePictureGuide(g));
  };
  bad((g) => { g.providers.openai.sizes['4:5'] = '1000x1250'; });
  bad((g) => { g.providers.openai.sizes['4:5'] = '1024x1024'; });
  bad((g) => { g.providers.openai.sizes['9:16'] = '512x912'; });
  bad((g) => { g.providers.gemini.image_size = '1k'; });
  bad((g) => { g.providers.xai.resolution = '4k'; });
  bad((g) => { g.realism.register = 'a photograph of [PRODUCT NAME]'; });
  bad((g) => { g.edit.extra = 'x'; });
  // Negative control: an unchanged copy passes the same check.
  assert.ok(parsePictureGuide(clone()));
});

// --- the provider calls ------------------------------------------------------

async function call(provider: Provider, aspect: '4:5' | '9:16' | '1:1', withPhoto: boolean): Promise<any> {
  const calls: FakeImageCall[] = [];
  const keys: Record<Provider, string> = { gemini: 'SEED-G', openai: 'SEED-O', xai: 'SEED-X' };
  const model = createImageModel({
    provider,
    apiKey: keys[provider],
    model: MODELS[provider],
    fetchImpl: fakeImageProviderFetch({ provider, apiKey: keys[provider], images: [TEST_PICTURE_B64], calls }, MODELS[provider]),
  });
  await model({
    prompt: 'p',
    references: withPhoto ? [{ mime_type: 'image/png', data: TEST_PICTURE }] : [],
    aspect,
  });
  assert.equal(calls.length, 1);
  return { url: calls[0]?.url ?? '', body: JSON.parse(calls[0]?.body ?? '{}') };
}

test('OpenAI: photos go to the edits endpoint as images[] with a legal WxH size', async () => {
  for (const aspect of ['4:5', '9:16', '1:1'] as const) {
    const withPhoto = await call('openai', aspect, true);
    assert.ok(withPhoto.url.endsWith('/v1/images/edits'));
    assert.equal(withPhoto.body.images.length, 1);
    assert.match(withPhoto.body.size, /^\d+x\d+$/);
    assert.equal(withPhoto.body.size, PICTURE_GUIDE.providers.openai.sizes[aspect]);
    const text = await call('openai', aspect, false);
    assert.ok(text.url.endsWith('/v1/images/generations'));
    assert.equal(text.body.images, undefined);
  }
});

test('Gemini: the ratio is named and the image size has an uppercase K', async () => {
  for (const aspect of ['4:5', '9:16', '1:1'] as const) {
    const { body } = await call('gemini', aspect, true);
    assert.equal(body.response_format.aspect_ratio, aspect);
    assert.match(body.response_format.image_size, /^[124]K$/);
  }
});

test('xAI: 3:4 for 4:5 (code crops), quality and resolution pinned, b64_json', async () => {
  const { body, url } = await call('xai', '4:5', true);
  assert.ok(url.endsWith('/v1/images/edits'));
  assert.equal(body.aspect_ratio, '3:4');
  assert.equal(body.quality, 'medium');
  assert.equal(body.resolution, '2k');
  assert.equal(body.response_format, 'b64_json');
  assert.equal(PICTURE_GUIDE.providers.xai.crop_to_requested, true);
  assert.equal((await call('xai', '9:16', false)).body.aspect_ratio, '9:16');
});

// --- one scene, three renderings ----------------------------------------------

test('the same scene reaches each provider in its own form', () => {
  const photos = { photoCount: 2 };
  const openai = prompt('openai', photos);
  const gemini = prompt('gemini', photos);
  const xai = prompt('xai', photos);
  // OpenAI: labelled sections and numbered image roles.
  for (const section of ['Use:', 'Images:', 'Scene:', 'Composition:', 'Text area:', 'Light:', 'Look:', 'Constraints:']) {
    assert.ok(openai.includes(`\n${section}`) || openai.startsWith(section), `openai ${section}`);
  }
  assert.ok(openai.includes('Image 1 is product photo 1 of 2.') && openai.includes('Image 2 is product photo 2 of 2.'));
  // Gemini: a narrative paragraph that opens with a verb and names the attached images.
  assert.ok(gemini.startsWith('Create a photorealistic'));
  assert.ok(gemini.includes('Using the attached images') && gemini.includes('Attached image 1 is product photo 1 of 2.'));
  assert.ok(!/^(Scene|Constraints|Composition):/m.test(gemini));
  // xAI: <IMAGE_n> tokens from zero, no section labels.
  assert.ok(xai.includes('<IMAGE_0> is product photo 1 of 2.') && xai.includes('<IMAGE_1> is product photo 2 of 2.'));
  assert.ok(!/^(Scene|Constraints|Composition):/m.test(xai));
  // The shared facts are in all three.
  for (const text of [openai, gemini, xai]) {
    assert.ok(text.includes(TPL.picture.subject));
    assert.ok(text.includes('4:5 frame'));
  }
});

test('xAI fresh prompt: four to six sentences in fixed order, positive phrasing only', () => {
  const text = prompt('xai');
  const prose = text.split("The member's brief:")[0] ?? '';
  const sentences = prose.split(/(?<=\.)\s+/).filter((s) => s.trim() !== '');
  assert.ok(sentences.length >= 4 && sentences.length <= 6, `${sentences.length}: ${prose}`);
  const at = (needle: string): number => prose.indexOf(needle);
  assert.ok(at('The photograph shows') < at('Photorealistic') && at('Photorealistic') < at('Light:') && at('Light:') < at('frame:'));
  // The one paired exclusion is the plain-surface sentence; everything else is positive.
  assert.ok(prose.includes(PICTURE_GUIDE.marks.positive_surfaces));
  assert.doesNotMatch(prose.replace(PICTURE_GUIDE.marks.positive_surfaces, ''), /\b(No|no|Not|not|without|avoid|Avoid)\b/, prose);
  // Negative control: the check catches a seeded negative.
  assert.match('No shiny surfaces.', /\b(No|no|Not|not|without|avoid|Avoid)\b/);
});

test('Gemini prompt: positive framing with one short closing exclusion and the official empty-space wording', () => {
  const text = prompt('gemini');
  assert.ok(text.includes('a vast, empty, calm, evenly toned backdrop, leaving room for overlaid text'));
  assert.equal((text.match(/Nothing else: no /g) ?? []).length, 1);
  assert.ok(!text.includes('Avoid '));
});

test('OpenAI prompt: explicit negatives, the realism avoid list and the QR rule', () => {
  const text = prompt('openai');
  assert.ok(text.includes('no QR code') && text.includes('no watermark') && text.includes('no logo'));
  for (const word of ['a plastic look', 'a glass or crystal look', 'over-bright highlights', 'over-smooth, artificial AI-plastic surfaces']) {
    assert.ok(text.includes(word), word);
  }
  assert.ok(text.includes('not stock photography') || text.includes('Not stock photography'));
});

// --- ported rules (IM-10, IM-16) ------------------------------------------------

test('the product label nuance applies with photos, in every provider, and not without', () => {
  for (const provider of PROVIDERS) {
    assert.ok(prompt(provider, { photoCount: 1 }).includes(PICTURE_GUIDE.marks.product_label), provider);
    assert.ok(!prompt(provider).includes(PICTURE_GUIDE.marks.product_label), provider);
  }
});

test('model text mode carries the text rules and the offer hierarchy; compose mode does not', () => {
  for (const provider of PROVIDERS) {
    const model = prompt(provider, { textMode: 'model' });
    assert.ok(model.includes(PICTURE_GUIDE.text.model_mode), provider);
    assert.ok(model.includes(PICTURE_GUIDE.text.offer_hierarchy), provider);
    assert.ok(model.includes('Render EXACTLY this text'), provider);
    const compose = prompt(provider);
    assert.ok(!compose.includes(PICTURE_GUIDE.text.offer_hierarchy), provider);
    assert.ok(!compose.includes('Render EXACTLY'), provider);
  }
});

test('a revision keeps the list of what stays and never repeats the whole scene prompt', () => {
  for (const provider of PROVIDERS) {
    const fresh = prompt(provider, { photoCount: 1 });
    const edit = prompt(provider, { hasPrevious: true, photoCount: 1, comment: 'make the light warmer' });
    for (const item of PICTURE_GUIDE.edit.keep) assert.ok(edit.includes(item), `${provider} keep ${item}`);
    assert.ok(edit.length < fresh.length, `${provider}: the edit prompt is shorter than the generation prompt`);
    assert.ok(!edit.includes(TPL.picture.subject), provider);
    assert.ok(edit.includes(`${refLabel(provider, 1)} is the previous picture.`));
  }
  // xAI leads with the change and never opens with "keep everything".
  assert.ok(prompt('xai', { hasPrevious: true, comment: 'x' }).startsWith('Change only this: x'));
  assert.ok(!/^keep everything/i.test(prompt('xai', { hasPrevious: true, comment: 'x' })));
});

test('a change asked for while the picture is drawn again is a request, not an edit of a missing picture', () => {
  for (const provider of PROVIDERS) {
    const text = prompt(provider, { comment: 'put it on a wooden table' });
    assert.ok(text.includes('Requested change: put it on a wooden table'), provider);
    assert.ok(!text.includes('previous picture'), provider);
    assert.ok(text.includes(TPL.picture.subject), provider);
  }
});

test('the clean-source and pixel-exact rules are recorded as guide data', () => {
  assert.match(PICTURE_GUIDE.edit.clean_source, /return to the cleanest source and make all changes in one generation/);
  assert.match(PICTURE_GUIDE.edit.pixel_exact, /composited by code/);
  assert.match(PICTURE_GUIDE.marks.qr, /never drawn by the model/);
});

test('no prompt leaves a placeholder or names a lens, aperture or resolution word', () => {
  const LENS = /\b\d+\s?mm\b|\bf\/\d|\b[48]K\b|\b8k\b/;
  const PLACEHOLDER = /\{[^}]*\}|\[[^\]]*\]/;
  for (const provider of PROVIDERS) for (const template of activeTemplates()) for (const textMode of ['compose', 'model'] as const) {
    for (const comment of [undefined, 'warmer']) {
      const text = prompt(provider, { template, textMode, photoCount: 2, hasPrevious: comment !== undefined, ...(comment === undefined ? {} : { comment }) });
      assert.ok(!LENS.test(text), `${provider} ${template.id}: ${LENS.exec(text)?.[0]}`);
      assert.ok(!PLACEHOLDER.test(text), `${provider} ${template.id}: ${PLACEHOLDER.exec(text)?.[0]}`);
    }
  }
  // Negative controls: both checks catch a seeded value.
  assert.ok(LENS.test('shot at 85mm, f/1.8'));
  assert.ok(PLACEHOLDER.test('a photo of {product} for [BRAND NAME]'));
});
