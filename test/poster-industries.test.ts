// #241: the industry rows (guides/data/industries.json) drive every industry
// variable. A4 pins the food profile to the outputs captured from main
// e62326ae (the golden file); A1 to A3 and A5 read the rows.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkRevision } from '../src/poster/check.js';
import { CopyJobStore } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { buildDraftPrompt, buildRevisePrompt, SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE } from '../src/poster/prompt.js';
import { fakeProviderFetch } from './fakes-poster.js';
import { foodHit } from './industry-food.js';
import { parseImageJobRequest, approvedCopyHash, INDUSTRY_IDS, type Assumptions, type ReviseRequest } from '../src/poster/contract.js';
import { FORMATS } from '../src/poster/formats.js';
import { buildImagePrompt } from '../src/poster/imageprompt.js';
import { ctaVerbProblems } from '../src/poster/check.js';
import { fieldRuleProblems } from '../src/poster/guide/expert.js';
import { toneFor } from '../src/poster/guide/replystyle.js';
import { menuLabel, MENU_OPTION_LABELS } from '../src/poster/guide/menulabels.js';
import { MEMBER_HINT_ROWS, memberHint } from '../src/poster/guide/memberhints.js';
import { packFor } from '../src/poster/guide/checks.js';
import { EXPERT_GUIDE, compositionsFor, moodsFor, presetsFor } from '../src/poster/expertguide.js';
import { INDUSTRY_ROWS, industryRow, industryRowOf } from '../src/poster/industries.js';
import { TEMPLATES } from '../src/poster/templates.js';

const BRIEF_CJK = '為冬季茶罐做一張海報，介紹茶罐與施工報價';
const copyOf = (cta: string) => ({ headline: '冬季茶罐新上市', sub: '一次看懂冬季茶罐的耐用設計與施工優勢', body: '茶罐耐用，適合長期使用。', selling_points: ['耐用茶罐'], cta });

const FOOD_COPY = { headline: 'Harbor tart, glazed fresh', sub: 'Baked each morning', body: 'A glazed ceramic dish.', selling_points: ['Glazed ceramic dish'], cta: '來店品嚐' };

function imagePrompt(industry: string, provider: 'gemini' | 'openai' | 'xai', photoCount = 0, copy: { cta: string } & Record<string, unknown> = copyOf('來店品嚐'), templateId = 'full-bleed-bottom-band'): string {
  const req = parseImageJobRequest({ copy, approved_hash: approvedCopyHash(copy), brief: 'A glazed tart for the winter tin', brand_text: 'Ceramic studio', provider, brand_profile: { colours: ['#112233'], industry } });
  assert.ok(req, 'the image request parses');
  return buildImagePrompt({ request: req, provider, format: FORMATS['ig-4x5']!, template: TEMPLATES[templateId] as never, textMode: 'compose', hasPrevious: false, photoCount });
}

// The full writer input of one industry: the system message and the user message of the
// draft call and of the revise call, as the job sends them.
const FOOD_ONLY_VERBS = ['點餐', '入座', '品嚐', '享用'];
const previousDraft = { headline: '施工估價先規劃', sub: '工程估價與現場勘查服務', body: '安排工程估價。', selling_points: [], cta: '立即洽詢' };
const assumed: Assumptions = { purpose: { value: 'conversion', given: true }, audience: { value: '業主', given: false }, platform: { value: 'Facebook', given: false } };
function writerMessages(industry: string): { draft: string; revise: string } {
  const brand_profile = { industry };
  const draft = `${SYSTEM_PROMPT}\n${buildDraftPrompt({ brief: '為新服務做一張海報', brand_text: '提供服務', purpose: 'conversion', brand_profile })}`;
  const request = { brief: '為新服務做一張海報', brand_text: '提供服務', purpose: 'conversion', provider: 'gemini', brand_profile, previous: previousDraft, comment: '改短一點' } as ReviseRequest;
  return { draft, revise: `${SYSTEM_PROMPT_REVISE}\n${buildRevisePrompt(request, assumed)}` };
}
// What no non-food writer message may hold: the food Life Force line, the shared CJK verb list,
// and the food-only verbs (the one "never holds" line names them to bar them).
function assertNoFoodDefaults(text: string, label: string): void {
  assert.doesNotMatch(text, /usually \(2\)/, `${label}: the shared Life Force default`);
  assert.doesNotMatch(text, /Generic zh-TW CTA verbs/, `${label}: the shared CTA verb line`);
  assert.doesNotMatch(text, /usual desires for its category/, `${label}: the food Life Force shortlist`);
  const rest = text.split('\n').filter((l) => !l.startsWith('A call to action never holds')).join('\n');
  for (const verb of FOOD_ONLY_VERBS) assert.ok(!rest.includes(verb), `${label}: ${verb}`);
  assert.ok(!rest.includes('訂位, 預約, 預訂, 下單'), `${label}: the shared verb list`);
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

test('A2: the writer input (system and user message, draft and revise) renders the Life Force and CJK CTA guidance from the selected row', () => {
  // The leak check can fail: the food row's own messages hold the food defaults it must find.
  const food = writerMessages('food');
  for (const [label, text] of [['food draft', food.draft], ['food revise', food.revise]] as const) {
    assert.throws(() => assertNoFoodDefaults(text, label), 'the leak check catches the seeded food defaults');
    assert.match(text, /usual desires for its category are \(2\), \(7\), \(8\)/, label);
    assert.ok(text.includes(`conversion ${industryRow('food').cta_verbs.conversion.join(', ')}`), label);
  }
  for (const industry of ['construction', 'general', 'interior-design']) {
    const row = industryRow(industry);
    const m = writerMessages(industry);
    for (const [label, text] of [[`${industry} draft`, m.draft], [`${industry} revise`, m.revise]] as const) {
      assertNoFoodDefaults(text, label);
      assert.ok(text.includes(`conversion ${row.cta_verbs.conversion.join(', ')}`), `${label}: the row's own conversion verbs`);
      // A row with blocked words states them all; a row without states no list.
      const blocks = row.cta_blocked.length > 0;
      assert.equal(text.includes(`A call to action never holds ${row.cta_blocked.join(', ')} for this brand.`), blocks, `${label}: the blocked words`);
      assert.equal(text.includes('A call to action never holds'), blocks, `${label}: no food-specific blocked list`);
    }
  }
  // The construction writer is told its own verbs even when the source text names none.
  for (const text of Object.values(writerMessages('construction'))) {
    assert.match(text, /洽詢/);
    assert.match(text, /估價/);
  }
  assert.doesNotMatch(writerMessages('general').draft, /估價/);
});

test('A2: every preset a row names exists in the expert guide, and the guide no longer requires the warm mood', () => {
  for (const row of INDUSTRY_ROWS) {
    assert.ok(moodsFor(row).length === row.moods.length && compositionsFor(row).length === row.compositions.length, row.id);
    for (const id of Object.values(row.mood_for_purpose)) assert.ok(row.moods.includes(id), `${row.id}: ${id}`);
  }
  assert.ok(!EXPERT_GUIDE.moods.length || EXPERT_GUIDE.moods.some((m) => m.id === 'PROMOTIONAL_WARMTH'), 'the source still lists the warm mood (#242 owns the source)');
  assert.throws(() => presetsFor(EXPERT_GUIDE.moods, ['NO_SUCH_MOOD'], {}, 'guides/data/industries.json'), /does not hold/);
  const src = readFileSync('src/poster/expertguide.ts', 'utf8');
  assert.match(src, /const REQUIRED_MOODS = \['MATERIAL_FOCUS', 'SOCIAL_ENERGY', 'SEASONAL'\]/, 'no row-selected mood is required globally');
  assert.doesNotMatch(src, /REQUIRED_MOODS = \[[^\]]*PROMOTIONAL_WARMTH/);
});

test('A3: a construction profile ships 立即洽詢 with no CTA problem, and its prompts hold no food mood or warmth words', () => {
  assert.deepEqual(ctaVerbProblems(copyOf('立即洽詢'), 'conversion', BRIEF_CJK, 'construction'), []);
  // Negative control (N1 shape): the same CTA read against the food verbs is refused.
  assert.notDeepEqual(ctaVerbProblems(copyOf('立即洽詢'), 'conversion', BRIEF_CJK, 'food'), [], 'the food verbs do not admit 洽詢');
  const row = industryRow('construction');
  const warmWords = /warm|appetiz|inviting|cozy|gathering|delicious|mouthwater|tasty/i;
  for (const m of moodsFor(row)) assert.ok(!warmWords.test(m.instruction), `construction mood ${m.id}`);
  for (const text of Object.values(writerMessages('construction'))) assert.doesNotMatch(text, /PROMOTIONAL_WARMTH|Warm, inviting|appetiz/i, 'the writer messages');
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

// The job probe of the round notes: the repository fake returns the same draft with one CTA in all
// three versions; the store decides what ships.
async function jobWithCta(industry: string, cta: string, purposeBrief = '為施工估價服務做一張海報'): Promise<string[]> {
  const t = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8')) as { purpose: 'conversion'; model_output: Record<string, any> };
  const output = t.model_output;
  output.audience = { value: '準備施工的業主', given: false };
  output.platform = { value: 'Facebook', given: false };
  output.questions = [];
  output.brief.proposition.value = '工程估價與現場勘查';
  output.versions = (output.versions as Record<string, unknown>[]).map((v, i) => ({
    ...v,
    headline: ['施工估價先規劃', '新案開工先估價', '先看工地再估價'][i],
    sub: '工程估價與現場勘查服務',
    body: '安排工程估價與現場勘查。',
    selling_points: [],
    cta,
    angle: ['估價規劃', '開工準備', '現場勘查'][i],
    feeling: ['放心規劃', '做好準備', '了解現場'][i],
  }));
  const store = new CopyJobStore({
    logSink() {},
    modelFactory: (provider, apiKey) => createCopyModel({
      provider, apiKey, model: 'review-model',
      fetchImpl: fakeProviderFetch({ provider, apiKey, texts: [JSON.stringify(output)], calls: [] }, 'review-model'),
    }),
  });
  const accepted = store.submit('review', { brief: purposeBrief, brand_text: '工程估價與現場勘查', purpose: t.purpose, provider: 'gemini', brand_profile: { industry } }, 'fixture-key');
  assert.equal(accepted.kind, 'accepted');
  if (accepted.kind !== 'accepted') throw new Error('not accepted');
  let view;
  for (let i = 0; i < 200; i += 1) {
    view = store.get('review', accepted.jobId);
    if (view?.status === 'done' || view?.status === 'failed') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(view?.status, 'done');
  const result = view?.result as { versions: { cta: string }[] };
  return result.versions.map((v) => v.cta);
}

test('A5: a general draft with a food-only CTA never ships it, and a CTA that fits ships unchanged', async () => {
  for (const cta of ['立即點餐', '立即入座', '來品嚐', '馬上享用']) {
    const shipped = await jobWithCta('general', cta);
    assert.ok(shipped.length > 0);
    for (const c of shipped) for (const verb of FOOD_ONLY_VERBS) assert.ok(!c.includes(verb), `${cta} -> ${c}`);
  }
  // Seeded control: the same job with a CTA the row admits ships it in all three versions, so the assertion above can fail.
  assert.deepEqual(await jobWithCta('construction', '立即洽詢'), ['立即洽詢', '立即洽詢', '立即洽詢']);
  assert.deepEqual(await jobWithCta('general', '立即預約'), ['立即預約', '立即預約', '立即預約']);
  // The food row blocks nothing: its food-only CTA still ships (A4).
  assert.deepEqual(await jobWithCta('food', '立即點餐'), ['立即點餐', '立即點餐', '立即點餐']);
});

test('A5: a revision that writes a food-only CTA into a general draft is refused, an unwritten CTA is not', () => {
  const revise = (changes: Record<string, unknown>, industry: string) =>
    checkRevision(JSON.stringify({ changes }), {
      brief: '為施工估價服務做一張海報', brandText: '工程估價與現場勘查', comment: '改短一點', previous: { ...previousDraft, cta: '立即預約' }, industry,
      assumptions: assumed, questions: [], lockedFields: new Set(), replacements: {}, givenPurpose: 'conversion',
    });
  const refused = revise({ cta: '立即點餐' }, 'general');
  assert.equal(refused.ok === false && refused.kind, 'unreadable');
  assert.match(refused.ok ? '' : refused.problems.join(), /holds "點餐"/);
  assert.equal(revise({ cta: '立即預約' }, 'general').ok, true, 'control: a CTA the row admits passes');
  assert.equal(revise({ headline: '先看工地再估價' }, 'general').ok, true, 'the CTA was not written');
  assert.notEqual(revise({ cta: '立即點餐' }, 'food').ok === false && revise({ cta: '立即點餐' }, 'food').kind, 'unreadable', 'the food row blocks no CTA word');
});


// #242 acceptance: the picture and member-facing words are industry-row data.
const AUDIT_FOOD_WORDS = /plain surface|supporting prop|warm light|\bglaze\b|\bcrumb\b|\bportion\b|口感|訂位|到店|店家|fast food|速食|煙燻|front of the shop|food-beverage|appetiz/i;

test('242-A1: every industry row carries the picture and member wording fields; the general ones are neutral', () => {
  for (const row of INDUSTRY_ROWS) {
    assert.ok(row.subject_kind.length > 0 && row.subject.length > 0 && row.light.length > 0, row.id);
    assert.ok(row.surface_words.length >= 2, row.id);
    assert.ok(row.hint_words.zh.length > 0 && row.hint_words.en.length > 0, row.id);
    assert.ok(row.business_noun.zh.length > 0 && row.business_noun.en.length > 0, row.id);
  }
  const row = industryRow('general');
  const strings = [
    row.subject_kind,
    row.subject,
    row.light,
    ...row.surface_words,
    row.hint_words.zh,
    row.hint_words.en,
    row.business_noun.zh,
    row.business_noun.en,
    row.action_words.zh,
    row.action_words.en,
  ].join('\n');
  assert.doesNotMatch(strings, AUDIT_FOOD_WORDS, strings);
});

test('242-A2: a construction profile puts the construction subject and light into every template prompt', () => {
  const row = industryRow('construction');
  for (const templateId of ['full-bleed-bottom-band', 'full-bleed-mood-gradient', 'hero-top-band', 'split-panel-join-qr']) {
    for (const provider of ['gemini', 'openai', 'xai'] as const) {
      const prompt = imagePrompt('construction', provider, 0, copyOf('立即洽詢'), templateId);
      assert.ok(prompt.includes(row.subject), `${templateId} ${provider}: subject`);
      assert.ok(prompt.includes(row.light), `${templateId} ${provider}: light`);
      assert.doesNotMatch(prompt, /plain surface|supporting prop|warm light|\bglaze\b|\bcrumb\b|\bportion\b/i, `${templateId} ${provider}`);
    }
  }
});

test('242-A4: general and construction member hints and menu labels use the row wording', () => {
  for (const industry of ['general', 'construction']) {
    for (const key of MEMBER_HINT_ROWS) {
      for (const language of ['zh', 'en'] as const) {
        const text = memberHint(key, language, industry) ?? '';
        assert.doesNotMatch(text, /口感|訂位|到店|店家/, `${industry} ${key} ${language}: ${text}`);
      }
    }
    assert.ok((memberHint('6.forbidden', 'zh', industry) ?? '').includes('場景或心情'), industry);
    assert.ok((memberHint('6.forbidden', 'en', industry) ?? '').includes('the scene or the mood'), industry);
    for (const key of Object.keys(MENU_OPTION_LABELS)) {
      for (const language of ['zh', 'en'] as const) {
        const text = menuLabel(key, language, industry);
        assert.doesNotMatch(text, /口感|訂位|到店|店家/, `${industry} ${key} ${language}: ${text}`);
      }
    }
  }
  // Seeded control shape (N3): the food row still says 口感, so this scan can fail.
  assert.match(memberHint('6.forbidden', 'zh', 'food') ?? '', /口感/);
});

test('242-A5: web member wording is neutral and the category filter can list general', () => {
  for (const file of ['web-poster/app.js', 'web-poster/index.html', 'web-poster/setup-checklist.js']) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /Shop name|店名|你這一類的店|不是速食|煙燻|front of the shop/, file);
  }
  const app = readFileSync('web-poster/app.js', 'utf8');
  assert.match(app, /flatMap\(templateCategories\)/, 'the filter options flatten every template category list');
  assert.match(app, /templateCategories\(tpl\)\.includes\(category\)/, 'the filter matches one category inside the list');
  for (const tpl of Object.values(TEMPLATES).filter((t) => t.status === 'active')) assert.ok(tpl.category.includes('general'), tpl.id);
});

// #242 R1: every food member hint and menu label equals main a7be7ace, key by key (the golden
// fixture was dumped from the base export). The golden food output does not trigger every row.
test('242-R1: food member hints and menu labels are byte-identical to main a7be7ace for every key', () => {
  const golden = JSON.parse(readFileSync('test/fixtures/poster/industry/food-member-wording.json', 'utf8')) as Record<string, string>;
  const now: Record<string, string> = {};
  for (const key of MEMBER_HINT_ROWS) for (const language of ['zh', 'en'] as const) now[`hint ${key} ${language}`] = String(memberHint(key, language, 'food'));
  for (const key of Object.keys(MENU_OPTION_LABELS)) for (const language of ['zh', 'en'] as const) now[`menu ${key} ${language}`] = String(menuLabel(key, language, 'food'));
  assert.deepEqual(now, golden);
});

test('A4: the food profile output is byte-identical to the golden captured from main e62326ae', () => {
  const golden = JSON.parse(readFileSync('test/fixtures/poster/industry/food-golden.json', 'utf8')) as Record<string, unknown>;
  const now = foodSnapshot();
  assert.deepEqual(Object.keys(now), Object.keys(golden));
  for (const key of Object.keys(golden)) assert.equal(JSON.stringify(now[key]), JSON.stringify(golden[key]), `food golden: ${key}`);
});

// #243: a non-food industry never holds food wording in its row data or member strings (rule 57).
const NON_FOOD_IDS = ['construction', 'manufacturing', 'interior-design', 'professional-services', 'general'] as const;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
const ROWS_FILE = new URL('../guides/data/industries.json', import.meta.url);
const rowFile = (): { rows: Array<{ id: string } & Record<string, Json>> } => JSON.parse(readFileSync(ROWS_FILE, 'utf8'));

// Every string value of a row, with its path. Keys are not scanned.
const stringValues = (value: Json, path: string): Array<[string, string]> => {
  if (typeof value === 'string') return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => stringValues(v, `${path}[${i}]`));
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => stringValues(v, `${path}.${k}`));
  return [];
};
const foodInRows = (rows: Array<{ id: string } & Record<string, Json>>): string[] =>
  rows
    .filter((r) => (NON_FOOD_IDS as readonly string[]).includes(r.id))
    .flatMap((r) => stringValues(r, r.id))
    .filter(([, text]) => foodHit(text) !== undefined)
    .map(([path, text]) => `${path}: ${text}`);

test('243-A4: no non-food industry row holds a food word; a seeded word in any field is caught', () => {
  const file = rowFile();
  assert.deepEqual(NON_FOOD_IDS.filter((id) => !file.rows.some((r) => r.id === id)), [], 'every non-food row exists');
  assert.deepEqual(foodInRows(file.rows), []);

  const seeded = (id: string, edit: (row: Record<string, Json>) => void): string[] => {
    const copy: typeof file = JSON.parse(JSON.stringify(file));
    const row = copy.rows.find((r) => r.id === id);
    assert.ok(row, id);
    edit(row);
    return foodInRows(copy.rows);
  };
  const verbs = (row: Record<string, Json>): { conversion: Json[] } => row.cta_verbs as { conversion: Json[] };
  const hits = seeded('construction', (r) => verbs(r).conversion.push('火鍋'));
  assert.ok(hits.some((h) => h.startsWith('construction.cta_verbs.conversion')), hits.join('\n'));
  const surface = seeded('construction', (r) => (r.surface_words as Json[]).push('crumb'));
  assert.ok(surface.some((h) => h.startsWith('construction.surface_words')), surface.join('\n'));
  const hint = seeded('manufacturing', (r) => {
    const words = r.hint_words as { zh: string };
    words.zh = `${words.zh}口感`;
  });
  assert.ok(hint.some((h) => h.startsWith('manufacturing.hint_words.zh')), hint.join('\n'));
});

test('243-A5: member hints and menu labels for manufacturing and interior design hold no food word', () => {
  for (const industry of ['manufacturing', 'interior-design']) {
    for (const key of MEMBER_HINT_ROWS) {
      for (const language of ['zh', 'en'] as const) {
        const text = memberHint(key, language, industry) ?? '';
        assert.equal(foodHit(text), undefined, `${industry} ${key} ${language}: ${text}`);
      }
    }
    for (const key of Object.keys(MENU_OPTION_LABELS)) {
      for (const language of ['zh', 'en'] as const) {
        const text = menuLabel(key, language, industry);
        assert.equal(foodHit(text), undefined, `${industry} ${key} ${language}: ${text}`);
      }
    }
  }
  // The food row still holds food wording, so this scan can fail.
  assert.ok(foodHit(memberHint('6.forbidden', 'zh', 'food') ?? ''));
});
