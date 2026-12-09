// Image zone (agentfleet-team/fisheraiagent#183): the picture-expert presets
// and rules are shared versioned data — parsed from guides/expert/ verbatim
// and fed to the scene spec. These tests pin the ported behavior per row id.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { imageSuggestions } from '../src/poster/changemenu.js';
import { parseImageJobRequest, approvedCopyHash } from '../src/poster/contract.js';
import { COMPOSITION_IDS, EXPERT_GUIDE, MOOD_IDS, compositionsFor, fillInstruction, loadExpertGuide, moodsFor } from '../src/poster/expertguide.js';
import { INDUSTRY_ROWS, industryRowOf } from '../src/poster/industries.js';
import { FORMATS, checkPlacements } from '../src/poster/formats.js';
import { photoRoles, buildJudgePrompt } from '../src/poster/imagecheck.js';
import { buildImagePrompt } from '../src/poster/imageprompt.js';
import { activeTemplates, lightSpecOk, pictureFor, safeAreaBox, TEMPLATES } from '../src/poster/templates.js';
import { copyExpertDir, rewrite } from './expert-fixture-helpers.js';
import { TEST_DRAFT } from './poster-image-helpers.js';

const PROVIDERS = ['openai', 'gemini', 'xai'] as const;

const request = (over: Record<string, unknown> = {}) =>
  parseImageJobRequest({ copy: TEST_DRAFT, approved_hash: approvedCopyHash(TEST_DRAFT), brand_text: 'A small studio', provider: 'openai', ...over })!;

// The warm mood and composition wording are the food row's (#241): these prompts name a food brand.
const FOOD: Record<string, unknown> = { brand_profile: { industry: 'food' } };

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

// IM-03 (#192): a subject name that carries its own article keeps the preset's
// determiner — the fill drops the article instead of doubling it.
test('IM-03: a subject name with its own article never doubles the preset article', () => {
  const over = { brief: 'A ceramic cup on a table. Warm kitchen light.' };
  for (const provider of PROVIDERS) {
    const text = prompt(provider, over);
    assert.ok(text.includes('the full ceramic cup on a table'), `${provider}: the product fill drops the article`);
    assert.ok(!/\b(the|a|an)\s+(a|an|the)\b/i.test(text), `${provider}: adjacent articles`);
    assert.ok(!/\bthe full (a|an|the)\b/i.test(text), `${provider}: the frame article and the fill article both kept`);
  }
  // Negative controls: each check fails on a seeded string.
  assert.ok(/\b(the|a|an)\s+(a|an|the)\b/i.test('A a hand action moment'));
  assert.ok(/\bthe full (a|an|the)\b/i.test('with the full a ceramic cup'));
});

test('IM-04: the purpose picks the default mood; industry-neutral words only', () => {
  assert.deepEqual(MOOD_IDS, ['PROMOTIONAL_WARMTH', 'GATHERING', 'MATERIAL_FOCUS', 'SOCIAL_ENERGY', 'SEASONAL']);
  // The purpose's default mood is per industry row (#241); the food row keeps the warm default.
  assert.equal(industryRowOf('food')?.mood_for_purpose['conversion'], 'PROMOTIONAL_WARMTH');
  assert.equal(industryRowOf('construction')?.mood_for_purpose['conversion'], 'MATERIAL_FOCUS');
  for (const provider of PROVIDERS) {
    const text = prompt(provider, FOOD);
    assert.ok(text.includes('conversion-aware product photography'), `${provider}: mood preset`);
    assert.ok(!/appetiz/i.test(text), `${provider}: no food-flavoured word`);
  }
  // The guide's mood text is stored verbatim (it may carry a food word); a row
  // offers only the presets it names, and every row's offer is free of food words.
  const fills = { product: 'the product', category: 'product' };
  for (const row of INDUSTRY_ROWS) {
    for (const m of moodsFor(row)) assert.ok(!/food|dish|meal|cuisine|appetiz/i.test(fillInstruction(m.instruction, fills)), `${row.id}: ${m.id}`);
  }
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
    const text = prompt(provider, FOOD);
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

// IM-11 round 3: a stale recommended size in the placements table is refused
// for the format that is that row's canvas; the ordinary square is untouched.
test('IM-11: a changed recommended size is refused for the tied format and not for the ordinary square', () => {
  assert.doesNotThrow(() => checkPlacements(FORMATS, EXPERT_GUIDE.placements), 'negative control: the shipped table agrees');
  const dir = fixtureGuide((d) => rewrite(d, '2-27', (b) => b.replace('720x720 recommended', '800x800 recommended')));
  const guide = loadExpertGuide(dir);
  assert.ok(guide.placements.some((p) => p.pixels.includes('800x800 recommended')), 'the fixture reached the loaded table');
  assert.throws(() => checkPlacements(FORMATS, guide.placements), /gbp-square.*800x800/);
  assert.doesNotThrow(() => checkPlacements({ 'square-1x1': FORMATS['square-1x1']! }, guide.placements), 'the ordinary square keeps its canvas');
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
  // The axes and their order come from the generated section: {light,
  // composition preset, mood}.
  assert.deepEqual(menu.map((s) => s.id), ['light', 'composition', 'mood']);
  // The composition suggestion names another preset's filled instruction.
  const composition = menu.find((s) => s.id === 'composition')!;
  assert.ok(/Try another composition/.test(composition.comment));
  assert.ok(!/logo|QR|headline|copy/.test(menu.map((s) => s.comment).join(' ')), 'logo, QR and approved text are never offered');
  // Each suggestion differs from the template's current setting.
  assert.ok(!composition.comment.includes('three-quarter hero view'), 'the suggestion is another composition');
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

// --- round 2: every loaded value reaches one runtime consumer ---------------

// A scratch copy of the guide tree for source-change probes: a section's
// value is edited, the loader is run on it, and the render is driven by the
// fixture guide through the `expert` input.
const fixtureGuide = (edit: (dir: string) => void): string => {
  const dir = copyExpertDir();
  edit(dir);
  return dir;
};
const promptWith = (guide: ReturnType<typeof loadExpertGuide>, provider: (typeof PROVIDERS)[number], over: Record<string, unknown> = {}) =>
  buildImagePrompt({
    request: request(over) as never,
    provider,
    format: FORMATS['ig-4x5']!,
    template: TEMPLATES['full-bleed-bottom-band'] as never,
    textMode: 'compose',
    hasPrevious: false,
    photoCount: 0,
    expert: guide,
  });

// IM-05 (item 1): a style-only set keeps its limited role, states the missing-
// product disclosure in the section's own words, and never claims the style
// input is the only source of the product.
test('IM-05: a style-only set keeps its limited role, states the disclosure, and never claims fidelity', () => {
  const roles = [{ role: 'style' as const, description: 'a bright flat-lay shot' }];
  const styleOver = { brand_profile: { photos: [{ mime_type: 'image/png', data: 'x', role: 'style' }] } };
  for (const provider of PROVIDERS) {
    for (const edit of [false, true] as const) {
      const text = buildImagePrompt({
        request: request(styleOver) as never,
        provider,
        format: FORMATS['ig-4x5']!,
        template: TEMPLATES['full-bleed-bottom-band'] as never,
        textMode: 'compose',
        hasPrevious: edit,
        photoCount: 1,
        photoRoles: roles,
        ...(edit ? { comment: 'warmer light' } : {}),
      });
      assert.ok(text.includes('style reference'), `${provider} ${edit}: style role`);
      assert.ok(/may influence lighting, framing, texture, and mood/.test(text), `${provider} ${edit}: the loaded style grant, verbatim`);
      assert.ok(!/only source of the product/.test(text), `${provider} ${edit}: no product-source claim`);
      // The positive-only renderer (xAI) states the missing-product fact
      // positively: the section's negative wording never reaches it (#192).
      // OpenAI and Gemini carry the section verbatim.
      const positive = provider === 'xai';
      assert.equal(text.includes('the product is drawn generically, matching only the description'), positive, `${provider} ${edit}: the disclosure, positive`);
      assert.equal(/no trustworthy product reference|do not imply exact fidelity/i.test(text), !positive, `${provider} ${edit}: no negative clause`);
      assert.equal(text.includes('No trustworthy product reference exists'), !positive, `${provider} ${edit}: the disclosure, verbatim`);
      assert.equal(text.includes('do not imply exact fidelity'), !positive, `${provider} ${edit}: the fidelity limit, verbatim`);
      assert.ok(text.includes('PRIMARY_PRODUCT > BRAND_IDENTITY > STYLE > CAMPAIGN_DECORATION'), `${provider} ${edit}: priority stays`);
      // A style photo is never labelled a product photo.
      assert.ok(!/is product photo 1 of 1/.test(text), `${provider} ${edit}: no product-photo label`);
    }
  }
});

// IM-07 (item 3): in model mode the composited-only kinds stay a code layer on
// every provider, in the fresh and the correction paths; the approved words
// stay byte-exact.
test('IM-07: the overlay rule is a code layer in fresh and correction paths on every provider', () => {
  const overlay = 'logos, QR codes, legal copy, prices, contact details, and other exact brand-critical text are composited by code after generation; the model draws none of them.';
  const copy = { ...TEST_DRAFT, headline: 'Set A  "deluxe" NT$399!', cta: 'Call 02-2345-6789' };
  for (const provider of PROVIDERS) {
    for (const edit of [false, true] as const) {
      const text = buildImagePrompt({
        request: request({ copy }) as never,
        provider,
        format: FORMATS['ig-4x5']!,
        template: TEMPLATES['full-bleed-bottom-band'] as never,
        textMode: 'model',
        hasPrevious: edit,
        photoCount: 0,
        ...(edit ? { comment: 'warmer light' } : {}),
      });
      assert.ok(text.includes(overlay), `${provider} ${edit}: the overlay rule, verbatim`);
      for (const line of [copy.headline, copy.sub, copy.body, ...copy.selling_points, copy.cta]) {
        assert.ok(text.includes(line), `${provider} ${edit}: approved line byte-exact`);
      }
    }
  }
});

// IM-08 (item 4): the generated clause chain governs the Gemini paragraph's
// stage order; a source change reaches the render.
test('IM-08: the clause chain governs the Gemini stage order, and a source change reaches the render', () => {
  assert.deepEqual(EXPERT_GUIDE.corpus.clauseStages, ['subject', 'scene', 'pose', 'composition', 'light', 'depth', 'negative', 'mood']);
  const gemini = prompt('gemini', FOOD);
  const at = (n: string): number => gemini.indexOf(n);
  assert.ok(at('Create a photorealistic') < at('4:5 frame') && at('4:5 frame') < at('Lit by') && at('Lit by') < at('Nothing else:') && at('Nothing else:') < at('Warm, inviting'));
  // A source fixture with light and composition swapped reorders the render.
  const dir = fixtureGuide((d) => rewrite(d, '2-24', (b) => b.replace('composition -> light', 'light -> composition')));
  const guide = loadExpertGuide(dir);
  const reordered = promptWith(guide, 'gemini', FOOD);
  assert.ok(reordered.indexOf('Lit by') < reordered.indexOf('4:5 frame'), 'the chain reached the render');
});

// IM-08 (item 4): the numeric share's hedge and the negative clause are the
// loaded values, and the light recipe gates the template's light specs.
test('IM-08: the share hedge and the negative clause come from the section; the light recipe gates specs', () => {
  for (const provider of PROVIDERS) assert.ok(prompt(provider).includes('fills about 40 percent'), provider);
  // A source fixture swapping the hedge reaches the prompt.
  const dir = fixtureGuide((d) => rewrite(d, '2-24', (b) => b.replace("'about two thirds'", "'roughly two thirds'")));
  assert.ok(promptWith(loadExpertGuide(dir), 'xai').includes('fills roughly 40 percent'), 'the hedge reached the prompt');
  // The corpus negative clause applies only to what the guide's own negative
  // list leaves uncovered; the shipped list covers it, so no second exclusion
  // reaches an ordinary prompt (the job-level check is in the picture-guide test).
  assert.ok(!prompt('openai').includes('Ignore all text, brand and watermark'), 'covered by the negative list: one exclusion');
  assert.ok(!prompt('gemini').includes('Ignore all text'), 'gemini does not carry it');
  assert.ok(!prompt('xai').includes('Ignore all text'), 'xAI states surfaces positively');
  // Industry-row light specs satisfy direction + quality + a named edge or
  // surface effect (the loader gates the same rows; this is the readback).
  for (const row of INDUSTRY_ROWS) for (const [where, light] of [['base', row.light], ...Object.entries(row.light_overrides ?? {})] as const) {
    assert.ok(lightSpecOk(light), `${row.id} ${where}: ${light}`);
  }
  assert.ok(!lightSpecOk('soft light'), 'no direction and no named effect');
});

// IM-09 (item 5): a reformat edit uses the generated rule in each provider's
// form; a source change reaches the render.
test('IM-09: a reformat edit uses the generated rule in each provider form', () => {
  const over = { comment: 'please make it a 9:16 story' };
  for (const provider of PROVIDERS) {
    const text = buildImagePrompt({
      request: request({}) as never,
      provider,
      format: FORMATS['ig-4x5']!,
      template: TEMPLATES['full-bleed-bottom-band'] as never,
      textMode: 'compose',
      hasPrevious: true,
      photoCount: 0,
      comment: over.comment,
    });
    // Every provider carries the loaded rule; xAI words its tail positively.
    assert.ok(text.includes('reformat by extending and rearranging'), `${provider}: the loaded rule`);
    assert.equal(text.includes('keeping the hierarchy whole'), provider === 'xai', `${provider}: xAI keeps the positive form`);
    assert.equal(text.includes('not by cropping the hierarchy away'), provider !== 'xai', `${provider}: only xAI drops the negative tail`);
  }
  const dir = fixtureGuide((d) => rewrite(d, '2-25', (b) => b.replace('extending and rearranging', 'extending and repositioning')));
  const guide = loadExpertGuide(dir);
  const changed = buildImagePrompt({
    request: request({}) as never,
    provider: 'gemini',
    format: FORMATS['ig-4x5']!,
    template: TEMPLATES['full-bleed-bottom-band'] as never,
    textMode: 'compose',
    hasPrevious: true,
    photoCount: 0,
    comment: 'make it 9:16',
    expert: guide,
  });
  assert.ok(changed.includes('extending and repositioning'), 'the source change reached the render');
});

// IM-11 (item 6): the placements table is the registry's source; a changed
// dimension or safe fraction in the guide is rejected as drift.
test('IM-11: the registry follows the generated placement rows; drift is rejected', () => {
  checkPlacements(FORMATS);
  // A changed safe fraction in the section breaks the story row check.
  const safeDrift = loadExpertGuide(
    fixtureGuide((d) => rewrite(d, '2-27', (b) => b.replace('14% of the top', '20% of the top'))),
  );
  assert.throws(() => checkPlacements(FORMATS, safeDrift.placements), /safe_area/);
  // A changed dimension leaves the LINE canvas uncovered.
  const dimDrift = loadExpertGuide(fixtureGuide((d) => rewrite(d, '2-27', (b) => b.replace('2500x1686', '2500x1700'))));
  assert.throws(() => checkPlacements(FORMATS, dimDrift.placements), /no placements row covers/);
});

// IM-12 (item 7): the generated judge question drives the hierarchy line in
// the prompt (all three providers) and the judge's question.
test('IM-12: the generated wording drives the prompt line and the judge question, xAI included', () => {
  const over = { brand_profile: { products: [{ name: 'cup', contents: ['body'], hierarchy: { hero: 'the cup body', secondary: ['the handle'], accent: ['the label'] } }] } };
  for (const provider of PROVIDERS) {
    const text = prompt(provider, over);
    assert.ok(text.includes('the cup body is the front-most item, with the handle behind it or to the side'), provider);
    assert.ok(text.includes('the label as small touches'), `${provider}: accents tail`);
  }
  const judge = buildJudgePrompt([], 'compose', 0, { hero: 'the cup body', secondary: ['the handle'] });
  assert.ok(judge.includes('is the cup body the front-most item, with the handle behind it or to the side'), 'the judge asks the loaded question');
});

// IM-12 round 3: one consumer fills the loaded question; a source marker
// reaches all three renderers and the judge through it.
test('IM-12: a source marker in the judge question reaches every renderer and the judge through one consumer', () => {
  const src = (f: string): string => readFileSync(fileURLToPath(new URL(`../src/poster/${f}`, import.meta.url)), 'utf8');
  const users = ['imageprompt.ts', 'imagecheck.ts', 'imagejobs.ts', 'compose.ts', 'templates.ts'].filter((f) => src(f).includes('hierarchy.judgeQuestion'));
  assert.deepEqual(users, [], 'only the shared consumer reads the loaded value');
  assert.equal(src('expertguide.ts').split('hierarchy.judgeQuestion').length - 1, 1, 'one consumer fills it');
  const dir = fixtureGuide((d) => rewrite(d, '2-28', (b) => b.replace('front-most [item]', 'closest [item]')));
  const guide = loadExpertGuide(dir);
  const over = { brand_profile: { products: [{ name: 'cup', contents: ['body'], hierarchy: { hero: 'the cup body', secondary: ['the handle'], accent: ['the label'] } }] } };
  for (const provider of PROVIDERS) {
    const text = promptWith(guide, provider, over);
    assert.ok(text.includes('the cup body is the closest item, with the handle behind it or to the side'), provider);
    assert.ok(!text.includes('front-most'), `${provider}: the old wording is gone`);
  }
  const judge = buildJudgePrompt([], 'compose', 0, { hero: 'the cup body', secondary: ['the handle'] }, guide);
  assert.ok(judge.includes('is the cup body the closest item'), 'the judge asks the changed question');
  // Negative control: the shipped guide still says front-most in both.
  assert.ok(promptWith(EXPERT_GUIDE, 'openai', over).includes('front-most'));
});

// IM-17 (item 9): the menu axes and their order come from the generated
// section; a changed order changes the menu.
test('IM-17: the section governs the menu axes and their order', () => {
  assert.deepEqual(EXPERT_GUIDE.menuAxes, ['light', 'composition preset', 'mood']);
  const dir = fixtureGuide((d) => rewrite(d, '2-32', (b) => b.replace('{light, composition preset, mood}', '{mood, light, composition preset}')));
  assert.deepEqual(loadExpertGuide(dir).menuAxes, ['mood', 'light', 'composition preset'], 'the section order is the menu order');
});

// Rule 41 round 3: the full rendered prompts, not only the preset data, carry
// no food or private-client word for a neutral ceramic fixture, while the
// object-mark restriction stays.
test('rule 41: full fresh and edit prompts of every provider stay industry-neutral and keep the object-mark rule', () => {
  const MARKERS = /food|dish|meal|cuisine|appetiz|delicious|tasty|restaurant|menu|hotpot|bakery|coffee/i;
  const neutral = { brief: 'A ceramic cup on a wooden table, warm morning light.', brand_text: 'A small ceramic studio' };
  const roles = [{ product: 'ceramic cup', contents: ['one blue cup'], role: 'product' as const }];
  let scanned = 0;
  for (const template of activeTemplates()) {
    for (const fmt of ['ig-4x5', 'story-9x16']) {
      for (const provider of PROVIDERS) {
        for (const textMode of ['compose', 'model'] as const) {
          for (const hasPrevious of [false, true]) {
            const text = buildImagePrompt({
              request: request(neutral) as never,
              provider,
              format: FORMATS[fmt]!,
              template: template as never,
              textMode,
              hasPrevious,
              photoCount: 1,
              photoRoles: roles,
              ...(hasPrevious ? { comment: 'make the light warmer' } : {}),
            });
            scanned += 1;
            assert.ok(!MARKERS.test(text), `${template.id} ${fmt} ${provider} ${textMode} ${hasPrevious}: ${MARKERS.exec(text)?.[0]}`);
            assert.ok(/every product and its packaging|plain, unmarked surfaces|plain surfaces|unmarked/i.test(text), `${provider}: the object-mark restriction stays`);
          }
        }
      }
    }
  }
  assert.ok(scanned >= 48);
  // Every stored and filled preset passes the same scan.
  const fills = { product: 'the ceramic cup', category: 'product', subject: 'the ceramic cup' };
  // (The food row carries its own warm mood wording, so the scan reads the presets each row offers, not the guide's raw mood text.)
  for (const row of INDUSTRY_ROWS.filter((r) => r.id !== 'food')) {
    for (const preset of [...moodsFor(row), ...compositionsFor(row)]) {
      assert.ok(!MARKERS.test(preset.instruction), `${row.id}/${preset.id}: stored`);
      assert.ok(!MARKERS.test(fillInstruction(preset.instruction, fills)), `${row.id}/${preset.id}: filled`);
    }
  }
  // Negative control: the scan catches a seeded marker and the old wording.
  assert.ok(MARKERS.test('including food and packaging'));
  assert.ok(MARKERS.test('Our Dish menu'));
});

// Rule 41 (item 11), per industry row (#241): the presets a non-food row offers
// carry no food-flavoured word; the food row's warm wording is its own data.
test('rule 41: the presets each non-food row offers are industry-neutral, before any fill', () => {
  for (const row of INDUSTRY_ROWS.filter((r) => r.id !== 'food')) {
    for (const preset of [...moodsFor(row), ...compositionsFor(row)]) {
      assert.ok(!/appetiz|delicious|mouthwater|tasty/i.test(preset.instruction), `${row.id}/${preset.id}: neutral data`);
    }
  }
});

// --- rule 56: a hand edit of any section the loader reads is refused ---

for (const section of ['2-20', '2-21', '2-22', '2-23', '2-24', '2-25', '2-27', '2-28', '2-29', '2-32']) {
  test(`rule 56: an edited body of section-${section} is refused at load`, () => {
    const control = fixtureGuide(() => {});
    assert.ok(loadExpertGuide(control), 'the unchanged copy loads');
    const dir = fixtureGuide(() => {});
    const path = join(dir, `section-${section}.md`);
    writeFileSync(path, `${readFileSync(path, 'utf8')}\nA hand edit.\n`);
    assert.throws(() => loadExpertGuide(dir), /differs from its recorded sha256/);
  });
}
