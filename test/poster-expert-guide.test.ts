// Image zone (agentfleet-team/fisheraiagent#183): the picture-expert presets
// and rules are shared versioned data — parsed from guides/expert/ verbatim
// and fed to the scene spec. These tests pin the ported behavior per row id.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { imageSuggestions } from '../src/poster/changemenu.js';
import { parseImageJobRequest, approvedCopyHash } from '../src/poster/contract.js';
import { COMPOSITION_IDS, EXPERT_GUIDE, MOOD_FOR_PURPOSE, MOOD_IDS, fillInstruction } from '../src/poster/expertguide.js';
import { FORMATS } from '../src/poster/formats.js';
import { photoRoles } from '../src/poster/imagecheck.js';
import { buildImagePrompt } from '../src/poster/imageprompt.js';
import { activeTemplates, pictureFor, safeAreaBox, TEMPLATES } from '../src/poster/templates.js';
import { TEST_DRAFT } from './poster-image-helpers.js';

const PROVIDERS = ['openai', 'gemini', 'xai'] as const;

const request = (over: Record<string, unknown> = {}) =>
  parseImageJobRequest({ copy: TEST_DRAFT, approved_hash: approvedCopyHash(TEST_DRAFT), brand_text: 'A small studio', provider: 'openai', ...over })!;

const prompt = (provider: (typeof PROVIDERS)[number], over: Record<string, unknown> = {}, fmt = 'ig-4x5', template = TEMPLATES['full-bleed-bottom-band']) =>
  buildImagePrompt({ request: request(over) as never, provider, format: FORMATS[fmt]!, template: template as never, textMode: 'compose', hasPrevious: false, photoCount: 0 });

// --- IM-03 / IM-04: composition and mood presets are data-fed -------------

test('IM-03: the template names a composition preset whose instruction reaches every provider prompt', () => {
  const pic = pictureFor(TEMPLATES['full-bleed-bottom-band']!, 'ig-4x5');
  assert.equal(pic.composition, 'HERO_THREE_QUARTER');
  const preset = EXPERT_GUIDE.compositions.find((c) => c.id === pic.composition)!;
  for (const provider of PROVIDERS) {
    const text = prompt(provider);
    assert.ok(text.includes('dominant three-quarter hero view'), `${provider}: preset wording`);
    assert.ok(!/\[[^\]]*\]/.test(text), `${provider}: no unfilled placeholder`);
  }
  // The preset list is the ported table, nothing hand-written.
  assert.deepEqual(COMPOSITION_IDS, ['HERO_THREE_QUARTER', 'TOP_DOWN', 'CLOSE_UP', 'ACTION', 'FULL_SET']);
  assert.ok(preset.instruction.startsWith('A dominant'), 'verbatim source wording');
});

test('IM-04: the purpose picks the default mood; industry-neutral words only', () => {
  assert.deepEqual(MOOD_IDS, ['PROMOTIONAL_WARMTH', 'GATHERING', 'MATERIAL_FOCUS', 'SOCIAL_ENERGY', 'SEASONAL']);
  assert.equal(MOOD_FOR_PURPOSE['conversion'], 'PROMOTIONAL_WARMTH');
  for (const provider of PROVIDERS) {
    const text = prompt(provider);
    assert.ok(text.includes('conversion-aware product photography'), `${provider}: mood preset`);
    assert.ok(!/appetiz/i.test(text), `${provider}: no food-flavoured word`);
  }
  // The instructions are stored verbatim (they may carry a source word);
  // the food noun is neutralised at fill time, never in the stored data.
  const fills = { product: 'the product', category: 'product' };
  for (const m of EXPERT_GUIDE.moods) assert.ok(!/food|dish|meal|cuisine|appetiz/i.test(fillInstruction(m.instruction, fills)), m.id);
});

// --- IM-05: reference roles and conflict priority -------------------------

test('IM-05: a style reference gets the style role and the priority order is stated', () => {
  const req = request({
    brand_profile: { photos: [{ mime_type: 'image/png', data: 'AA==', role: 'style' }] },
    photos: undefined,
  });
  const roles = photoRoles({ ...req, photos: req.brand_profile?.photos } as never);
  assert.equal(roles[0]?.role, 'style');
  for (const provider of PROVIDERS) {
    const text = buildImagePrompt({
      request: { ...req, photos: req.brand_profile?.photos } as never,
      provider,
      format: FORMATS['ig-4x5']!,
      template: TEMPLATES['full-bleed-bottom-band']!,
      textMode: 'compose',
      hasPrevious: false,
      photoCount: 1,
      photoRoles: roles,
    });
    assert.ok(text.includes('PRIMARY_PRODUCT > BRAND_IDENTITY > STYLE > CAMPAIGN_DECORATION'), `${provider}: priority`);
    assert.ok(/style reference/.test(text) && /lighting, framing, texture/.test(text), `${provider}: style role`);
  }
});

// --- IM-08: the corpus craft rules ----------------------------------------

test('IM-08: the prompt keeps the corpus rules — numeric frame share, three-plane depth, light recipe', () => {
  assert.ok(EXPERT_GUIDE.corpus.frameShare.includes('85'), 'ported numeric-share rule');
  for (const provider of PROVIDERS) {
    const text = prompt(provider);
    assert.ok(/\d+ percent of the frame height/.test(text), `${provider}: numeric frame share`);
    assert.ok(/from the (upper|lower) left|direction/.test(text) || /upper left/.test(text), `${provider}: light has a direction`);
  }
  // The three-plane recipe replaced the thin depth wording.
  const openai = prompt('openai');
  assert.ok(openai.includes('three-plane recipe'), 'depth recipe');
  // Camera jargon stays out of the scene spec; the one approved exception is
  // picture-guide.json's camera_appearance line, carried once by Gemini only.
  for (const provider of ['openai', 'xai'] as const) assert.ok(!/\b\d+mm\b|f\/\d/i.test(prompt(provider)), provider);
  assert.equal((prompt('gemini').match(/\b\d+mm\b/g) ?? []).length, 1, 'the camera-appearance line once, Gemini only');
});

// --- IM-11: placements and safe areas --------------------------------------

test('IM-11: placements are data, safe areas are fractions marked roughly, text zones keep clear', () => {
  assert.ok(EXPERT_GUIDE.placements.some((p) => p.pixels === '1440x2560'), 'IG story placement row');
  const story = FORMATS['story-9x16']!;
  assert.deepEqual(story.safe_area, { top: 0.14, bottom: 0.35, side: 0.06, roughly: true });
  assert.equal(EXPERT_GUIDE.safeAreaBasis, 'roughly');
  const safe = safeAreaBox(story)!;
  for (const t of activeTemplates()) {
    for (const z of t.formats['story-9x16']?.zones ?? []) {
      if (z.kind !== 'text') continue;
      const inside = z.box[0] >= safe[0] - 1e-6 && z.box[1] >= safe[1] - 1e-6 && z.box[0] + z.box[2] <= safe[0] + safe[2] + 1e-6 && z.box[1] + z.box[3] <= safe[1] + safe[3] + 1e-6;
      assert.ok(inside, `${t.id} story zone ${z.id} reaches into the unsafe area`);
    }
  }
  // The GBP square and the LINE landscape canvas are ported placements.
  assert.deepEqual(FORMATS['gbp-square']?.canvas, { width: 720, height: 720 });
  assert.deepEqual(FORMATS['line-landscape']?.canvas, { width: 2500, height: 1686 });
  assert.equal(FORMATS['line-landscape']?.fit, 'crop');
});

// --- IM-12: the three-tier hierarchy --------------------------------------

test('IM-12: a product hierarchy puts the hero line in the prompt', () => {
  const text = prompt('openai', {
    brand_profile: { products: [{ name: 'cup', contents: ['body'], hierarchy: { hero: 'the cup body', secondary: ['the handle'], accent: ['the label'] } }] },
  });
  assert.ok(text.includes('the cup body is the front-most item, with the handle behind it or to the side'));
  assert.ok(text.includes('the label as small touches'));
});

// --- IM-17: three numbered one-variable changes ----------------------------

test('IM-17: the change menu offers exactly three one-variable changes', () => {
  const req = request({});
  const menu = imageSuggestions(TEMPLATES['full-bleed-bottom-band']!, 'ig-4x5', req, []);
  assert.equal(menu.length, 3);
  assert.deepEqual(menu.map((s) => s.id), ['composition', 'light', 'mood']);
  // The composition suggestion names another preset's filled instruction.
  assert.ok(/Try another composition/.test(menu[0]!.comment));
  assert.ok(!/logo|QR|headline|copy/.test(menu.map((s) => s.comment).join(' ')), 'logo, QR and approved text are never offered');
  // Each suggestion differs from the template's current setting.
  assert.ok(!menu[0]!.comment.includes('three-quarter hero view'), 'the suggestion is another composition');
});

// --- IM-07: the overlay rule in model mode ----------------------------------

test('IM-07: model mode tells the model that exact brand text is composited by code', () => {
  const text = buildImagePrompt({
    request: request({}) as never,
    provider: 'openai',
    format: FORMATS['ig-4x5']!,
    template: TEMPLATES['full-bleed-bottom-band']!,
    textMode: 'model',
    hasPrevious: false,
    photoCount: 0,
  });
  assert.ok(text.includes('logos, QR codes, legal copy, prices, contact details'), 'the overlay object list, verbatim');
  assert.ok(text.includes('the model draws none of them'));
  // Compose mode states nothing of it — code draws the type and places the logo.
  assert.ok(!prompt('openai').includes('the model draws none of them'));
});

// --- fills are total --------------------------------------------------------

test('every preset fills to a complete instruction with no placeholder left', () => {
  const fills = {
    product: 'the product',
    hero: 'the hero',
    'the hero': 'the hero',
    "the hero's": "the hero's",
    item: 'the item',
    items: 'the items',
    'supporting items': 'the supporting items',
    'secondary items': 'the supporting items',
    secondary: 'the supporting items',
    'context object': 'the context objects',
    material: 'the material',
    detail: 'fine detail',
    'hand or utensil': 'a hand',
    'at the product': 'at the product',
    set: 'the set',
    setting: 'the setting',
    category: 'product',
    gathering: 'gathering',
    'ingredient/material': 'material',
  };
  for (const preset of [...EXPERT_GUIDE.compositions, ...EXPERT_GUIDE.moods]) {
    const filled = fillInstruction(preset.instruction, fills);
    assert.ok(!/\[[^\]]*\]/.test(filled), `${preset.id}: unfilled placeholder in "${filled}"`);
  }
});
