// #241: the industry rows (guides/data/industries.json) drive every industry
// variable. A4 pins the food profile to the outputs captured from main
// e62326ae (the golden file); A1 to A3 and A5 read the rows.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseImageJobRequest, approvedCopyHash, INDUSTRY_IDS } from '../src/poster/contract.js';
import { FORMATS } from '../src/poster/formats.js';
import { buildImagePrompt } from '../src/poster/imageprompt.js';
import { ctaVerbProblems } from '../src/poster/check.js';
import { fieldRuleProblems } from '../src/poster/guide/expert.js';
import { toneFor } from '../src/poster/guide/replystyle.js';
import { menuLabel, MENU_OPTION_LABELS } from '../src/poster/guide/menulabels.js';
import { packFor } from '../src/poster/guide/checks.js';
import { EXPERT_GUIDE, compositionsFor, moodsFor } from '../src/poster/expertguide.js';
import { INDUSTRY_ROWS, industryRow, industryRowOf } from '../src/poster/industries.js';
import { TEMPLATES } from '../src/poster/templates.js';

const BRIEF_CJK = '為冬季茶罐做一張海報，介紹茶罐與施工報價';
const copyOf = (cta: string) => ({ headline: '冬季茶罐新上市', sub: '一次看懂冬季茶罐的耐用設計與施工優勢', body: '茶罐耐用，適合長期使用。', selling_points: ['耐用茶罐'], cta });

const FOOD_COPY = { headline: 'Harbor tart, glazed fresh', sub: 'Baked each morning', body: 'A glazed ceramic dish.', selling_points: ['Glazed ceramic dish'], cta: '來店品嚐' };

function imagePrompt(industry: string, provider: 'gemini' | 'openai' | 'xai', photoCount = 0, copy: { cta: string } & Record<string, unknown> = copyOf('來店品嚐')): string {
  const req = parseImageJobRequest({ copy, approved_hash: approvedCopyHash(copy), brief: 'A glazed tart for the winter tin', brand_text: 'Ceramic studio', provider, brand_profile: { colours: ['#112233'], industry } });
  assert.ok(req, 'the image request parses');
  return buildImagePrompt({ request: req, provider, format: FORMATS['ig-4x5']!, template: TEMPLATES['full-bleed-bottom-band'] as never, textMode: 'compose', hasPrevious: false, photoCount });
}

// The food snapshot: the same outputs, computed by the same calls, as the golden file.
function foodSnapshot(): Record<string, unknown> {
  const food = industryRow('food');
  const out: Record<string, unknown> = {};
  out.ids = INDUSTRY_IDS;
  out.tone = Object.fromEntries((['zh-TW', 'zh-CN', 'en'] as const).map((l) => [l, toneFor(l, 'food')]));
  out.menu = Object.fromEntries(Object.keys(MENU_OPTION_LABELS).map((k) => [k, [menuLabel(k, 'zh', 'food'), menuLabel(k, 'en', 'food')]]));
  out.verbs = Object.fromEntries((['conversion', 'social', 'brand'] as const).map((p) => [p, food.cta_verbs[p]]));
  out.moods = moodsFor(food, EXPERT_GUIDE);
  out.compositions = compositionsFor(food, EXPERT_GUIDE);
  out.moodForPurpose = food.mood_for_purpose;
  out.pack = packFor({ jurisdiction: 'TW', industry: 'food' })?.industry ?? null;
  out.packNone = packFor({ jurisdiction: 'JP', industry: 'food' })?.industry ?? null;
  out.fieldRules = fieldRuleProblems({ headline: '訂位送外帶', sub: 's', body: '歡迎來店', cta: '立即訂位' }, 'conversion', 'poster', 'food');
  out.ctaBody = fieldRuleProblems({ headline: 'h', sub: 's', body: '歡迎訂位。', cta: '立即訂位' }, 'conversion', 'poster', 'food');
  for (const provider of ['gemini', 'openai', 'xai'] as const) {
    for (const photoCount of [0, 2]) out[`prompt-${provider}-${photoCount}`] = imagePrompt('food', provider, photoCount, FOOD_COPY);
  }
  return out;
}

test('A1: one row per id in the #240 list, with a neutral general row; INDUSTRY_IDS is derived from the rows', () => {
  assert.deepEqual(INDUSTRY_IDS, ['general', 'food', 'lodging', 'retail', 'construction', 'manufacturing', 'interior-design', 'professional-services']);
  assert.deepEqual(INDUSTRY_ROWS.map((r) => r.id), [...INDUSTRY_IDS]);
  assert.equal(industryRowOf('general')?.id, 'general');
  assert.deepEqual(industryRowOf('food')?.lf_defaults, [2, 7, 8], "the food row holds the category defaults ('usually (2)' family)");
  for (const row of INDUSTRY_ROWS) {
    assert.ok(row.cta_verbs.conversion.length > 0 && row.moods.length > 0 && row.compositions.length > 0, row.id);
    assert.ok(Object.keys(row.mood_for_purpose).length > 0, row.id);
  }
});

test('A2: the regexes, the neutral-word patch and the food mood map are gone from src; the rows are read by code', () => {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.ts')) files.push(p);
    }
  };
  walk('src');
  const text = files.map((f) => readFileSync(f, 'utf8')).join('\n');
  for (const gone of ['WARM_INDUSTRY', 'FACT_INDUSTRY', 'NEUTRAL_WORDS', 'MOOD_FOR_PURPOSE', 'neutralize(']) {
    assert.ok(!text.includes(gone), `${gone} must be deleted, not kept as a fallback`);
  }
  assert.match(readFileSync('src/poster/industries.ts', 'utf8'), /guides\/data\/industries\.json/);
});

test('A3: a construction profile ships 立即洽詢 with no CTA problem, and its prompts hold no food mood or warmth words', () => {
  assert.deepEqual(ctaVerbProblems(copyOf('立即洽詢'), 'conversion', BRIEF_CJK, 'construction'), []);
  // Negative control (N1 shape): the same CTA read against the food verbs is refused.
  assert.notDeepEqual(ctaVerbProblems(copyOf('立即洽詢'), 'conversion', BRIEF_CJK, 'food'), [], 'the food verbs do not admit 洽詢');
  const row = industryRow('construction');
  const warmWords = /warm|appetiz|inviting|cozy|gathering|delicious|mouthwater|tasty/i;
  for (const m of moodsFor(row)) assert.ok(!warmWords.test(m.instruction), `construction mood ${m.id}`);
  for (const provider of ['gemini', 'openai', 'xai'] as const) {
    const text = imagePrompt('construction', provider);
    assert.doesNotMatch(text, /Warm, inviting|appetiz|delicious|cozy/i, provider);
    assert.match(text, /Premium /, `${provider}: the material mood`);
  }
});

test('A5: a general profile uses neutral words: no food mood, no warmth words, no food-only CTA', () => {
  const general = industryRow('general');
  const foodOnly = ['點餐', '入座', '品嚐', '享用'];
  for (const verb of Object.values(general.cta_verbs).flat()) assert.ok(!foodOnly.includes(verb), verb);
  assert.ok(!general.moods.includes('PROMOTIONAL_WARMTH') && !general.moods.includes('GATHERING'));
  assert.deepEqual(general.mood_overrides, {});
  for (const provider of ['gemini', 'openai', 'xai'] as const) {
    assert.doesNotMatch(imagePrompt('general', provider), /Warm, inviting|appetiz|cozy/i, provider);
  }
  assert.equal(toneFor('en', 'general')[3], toneFor('en', undefined)[3]);
});

test('A4: the food profile output is byte-identical to the golden captured from main e62326ae', () => {
  const golden = JSON.parse(readFileSync('test/fixtures/poster/industry/food-golden.json', 'utf8')) as Record<string, unknown>;
  const now = foodSnapshot();
  assert.deepEqual(Object.keys(now), Object.keys(golden));
  for (const key of Object.keys(golden)) assert.equal(JSON.stringify(now[key]), JSON.stringify(golden[key]), `food golden: ${key}`);
});
