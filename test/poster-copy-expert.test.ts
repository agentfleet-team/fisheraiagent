import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkDraft, checkRevision, sellingPointText } from '../src/poster/check.js';
import { COPY_GUIDE_BLOCK, FRAME_OF } from '../src/poster/copyprompt.js';
import {
  BRIEF_FIELD_LINES,
  CONSULTANT_DUTY_LINES,
  FIELD_RULES,
  GENERATION_RULE_LINES,
  HOOKS,
  MAX_FAB,
  NINE,
  PLAYBOOKS,
  VARIANT_FORMULAS,
  checkedBody,
  cjkLength,
  expertSection,
  fieldRuleProblems,
  isCjkBrief,
  sentenceCount,
} from '../src/poster/guide/expert.js';
import { brandSourceText, buildDraftPrompt, buildRevisePrompt, SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE } from '../src/poster/prompt.js';
import type { Assumptions, BrandProfile } from '../src/poster/contract.js';

// The six guide files this ticket wires (index.json maps the row ids).
const FILES: Record<string, string[]> = {
  'section-2-4.md': ['CP-04'],
  'section-2-5.md': ['CP-05'],
  'section-2-9.md': ['CP-10', 'CP-11', 'CP-12'],
  'section-2-10.md': ['CP-13'],
  'section-2-14.md': ['CP-17'],
  'section-2-15.md': ['CP-19'],
};

// --- the guide is data read from the files ----------------------------------

test('expert: the draft and revise prompts hold every section body as the script copied it', () => {
  for (const file of Object.keys(FILES)) {
    const body = expertSection(file).trim();
    assert.ok(body.length > 200, file);
    for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) assert.ok(system.includes(body), `${file} is not in the prompt`);
    assert.ok(COPY_GUIDE_BLOCK.includes(body), file);
  }
});

test('expert: a hand-edited section is refused, and the refusal can fail', () => {
  const text = readSection('section-2-9.md');
  const index = { 'section-2-9.md': { sha256: sha(expertSection('section-2-9.md')) } };
  assert.equal(checkedBody('section-2-9.md', text, index), expertSection('section-2-9.md'));
  const edited = text.replace('headline 4-14', 'headline 4-40');
  assert.notEqual(edited, text);
  assert.throws(() => checkedBody('section-2-9.md', edited, index), /differs from its recorded sha256/);
  assert.throws(() => checkedBody('section-2-9.md', text, {}), /no entry/);
});

test('expert: the menus and numbers the engine reads are the ones in the files', () => {
  assert.deepEqual(HOOKS, ['self-identification', 'question', 'ease', 'supplied-number', 'curiosity']);
  assert.deepEqual(VARIANT_FORMULAS, ['4U', 'BAB', 'PAS', 'AIDA']);
  assert.deepEqual(FRAME_OF, { conversion: '4Ps', social: 'BAB', brand: 'AIDA' });
  assert.deepEqual(NINE.cjkBands, { headline: { min: 4, max: 14 }, sub: { min: 8, max: 24 }, cta: { min: 2, max: 8 } });
  assert.deepEqual(NINE.ctaPrefixes, ['', '立即', '來', '請', '歡迎']);
  assert.equal(FIELD_RULES.bodySentencesMax, 2);
  assert.equal(FIELD_RULES.propositionSentencesMax, 1);
  assert.equal(FIELD_RULES.sellingPointsMax, 3);
  assert.equal(MAX_FAB, 3);
  assert.ok(NINE.ctaVerbs.conversion.includes('預約'));
  assert.ok(NINE.ctaVerbs.social.includes('收藏'));
  assert.deepEqual(NINE.ctaVerbs.brand, ['了解']);
  assert.match(NINE.claimPattern, /冠軍/);
});

test('expert: the playbook table gives each purpose its eight rows', () => {
  for (const purpose of ['conversion', 'social', 'brand'] as const) {
    assert.equal(Object.keys(PLAYBOOKS[purpose]).length, 8, purpose);
    assert.ok(COPY_GUIDE_BLOCK.includes(PLAYBOOKS[purpose].goal), purpose);
  }
  assert.match(PLAYBOOKS.conversion.copy, /one offer, one proof/);
  assert.equal(BRIEF_FIELD_LINES.length, 7);
  assert.equal(GENERATION_RULE_LINES.length, 19);
  assert.equal(CONSULTANT_DUTY_LINES.length, 6);
});

test('expert: the menus and the FAB object reach the prompt and the reply shape', () => {
  for (const hook of HOOKS) assert.ok(COPY_GUIDE_BLOCK.includes(hook), hook);
  assert.ok(COPY_GUIDE_BLOCK.includes(`Variant slots (internal): each version names one formula from ${VARIANT_FORMULAS.join(', ')}`));
  assert.match(SYSTEM_PROMPT, /"selling_points" \(array of 0 to 3 objects \{"feature": string, "benefit": string, "source": "REQUEST"\|"BRAND", "quote": string\}\)/);
  assert.match(SYSTEM_PROMPT, /"hook" \(one of the hook menu\), "formula"/);
  assert.match(SYSTEM_PROMPT, /"brief" \(\{"proposition"/);
});

// --- the counters -------------------------------------------------------------

test('expert: the length counters follow the guide rows', () => {
  assert.equal(cjkLength('冬季茶罐 Tea 12'), 4);
  assert.equal(cjkLength('ＡＢＣ１２３'), 0);
  assert.equal(isCjkBrief('為冬季茶罐做海報'), true);
  assert.equal(isCjkBrief('Poster for the winter tin'), false);
  assert.equal(sentenceCount('One. Two! Three?'), 3);
  assert.equal(sentenceCount('It holds 3.5 l. Done.'), 2);
  assert.equal(sentenceCount('一句。兩句。'), 2);
});

// --- checks on a draft ----------------------------------------------------------

const BRIEF_EN = 'Poster for the winter tin. Highlight the smoked black tea and the 12 tea bags in each tin.';
const BRAND_EN = 'Tidewater is a small tea shop. We blend smoked black tea with orange peel and pack it in a reusable tin. Each tin holds 12 tea bags.';

const FAB_EN = [
  { feature: 'smoked black tea with orange peel', benefit: 'a warm, citrus cup', source: 'BRAND', quote: 'We blend smoked black tea with orange peel' },
  { feature: '12 tea bags', benefit: 'enough for the week', source: 'REQUEST', quote: 'the 12 tea bags in each tin' },
  { feature: 'reusable tin', benefit: 'less to throw away', source: 'BRAND', quote: 'pack it in a reusable tin' },
];

const version = (i: number, over: Record<string, unknown> = {}) => ({
  headline: ['A warm cup', 'Winter in a tin', 'Share a tin'][i],
  sub: 'Smoked tea for cold nights',
  body: 'The tin holds smoked black tea. It keeps the tea fresh.',
  selling_points: FAB_EN,
  cta: 'Order a tin',
  angle: ['a cozy night', 'a gift for a friend', 'the tin on the shelf'][i],
  feeling: 'calm',
  hook: ['question', 'curiosity', 'ease'][i],
  formula: ['4U', 'BAB', 'PAS'][i],
  life_forces: [5],
  considered: [5, 2, 7],
  headline_leads: 5,
  ...over,
});

const briefObject = {
  proposition: { value: 'Smoked tea in a tin you can refill.', given: false },
  offer: { value: '', given: false },
  period: { value: '', given: false },
  proof: { items: ['Each tin holds 12 tea bags'], given: true },
};

const out = (over: Record<string, unknown> = {}, versionOver: Record<string, unknown> = {}) =>
  JSON.stringify({
    purpose: { value: 'conversion', given: true },
    audience: { value: 'tea drinkers', given: false },
    platform: { value: 'a shop card', given: false },
    brief: briefObject,
    questions: [],
    versions: [0, 1, 2].map((i) => version(i, versionOver)),
    ...over,
  });

const sourcesEn = { brief: BRIEF_EN, brandText: BRAND_EN, givenPurpose: 'conversion' as const };
const problemsOf = (raw: string, sources: Parameters<typeof checkDraft>[1] = sourcesEn): string => {
  const r = checkDraft(raw, sources);
  return r.ok ? '' : r.problems.join('\n');
};

test('expert check: the base draft passes, so each refusal below is its own', () => {
  const r = checkDraft(out(), sourcesEn);
  assert.equal(r.ok, true, problemsOf(out()));
  if (!r.ok) return;
  assert.equal(r.versions[0]?.selling_points[0], sellingPointText(FAB_EN[0] as never));
  assert.equal(r.strategies[0]?.hook, 'question');
  assert.equal(r.strategies[1]?.formula, 'BAB');
  assert.equal(r.brief?.proof.items[0], 'Each tin holds 12 tea bags');
  assert.equal('hook' in (r.versions[0] ?? {}), false, 'the hook stays internal');
});

test('expert check: a selling point is a FAB object quoted from the brief or the brand text', () => {
  const bad = (over: Record<string, unknown>) => out({}, { selling_points: [{ ...FAB_EN[0], ...over }] });
  assert.match(problemsOf(bad({ quote: 'We blend smoked tea with honey' })), /quote is not a verbatim fragment of the brand text/);
  assert.match(problemsOf(bad({ source: 'REQUEST' })), /quote is not a verbatim fragment of the brief/);
  assert.match(problemsOf(bad({ feature: 'organic' })), /feature is not a verbatim fragment of its quote/);
  assert.equal(checkDraft(bad({}), sourcesEn).ok, true);
  assert.equal(checkDraft(out({}, { selling_points: [] }), sourcesEn).ok, true, 'none is allowed');
  const four = [...FAB_EN, { feature: 'small tea shop', benefit: 'a shop you can visit', source: 'BRAND', quote: 'Tidewater is a small tea shop' }];
  assert.equal(checkDraft(out({}, { selling_points: four }), sourcesEn).ok, false, 'at most three');
  assert.equal(checkDraft(out({}, { selling_points: ['plain string'] }), sourcesEn).ok, false, 'a string is not a FAB object');
});

test('expert check: hook and formula come from the menus, and the three formulas differ', () => {
  assert.equal(checkDraft(out({}, { hook: 'shock' }), sourcesEn).ok, false);
  assert.equal(checkDraft(out({}, { formula: 'AIDCA' }), sourcesEn).ok, false);
  const same = JSON.parse(out()) as { versions: { formula: string }[] };
  for (const v of same.versions) v.formula = '4U';
  assert.match(problemsOf(JSON.stringify(same)), /three different formulas/);
});

test('expert check: the frozen brief holds one proposition and copied facts', () => {
  const withBrief = (over: Record<string, unknown>) => out({ brief: { ...briefObject, ...over } });
  assert.match(problemsOf(withBrief({ proposition: { value: 'Tea 以及 a tin.', given: false } })), /joins a second offer/);
  assert.match(problemsOf(withBrief({ proposition: { value: 'Smoked tea. A tin.', given: false } })), /more than one sentence/);
  assert.match(problemsOf(withBrief({ proof: { items: ['Rated best in town'], given: true } })), /proof "Rated best in town" is not a verbatim fragment/);
  assert.match(problemsOf(withBrief({ offer: { value: 'Buy one get one free', given: false } })), /offer is not a verbatim fragment/);
  assert.equal(checkDraft(withBrief({ offer: { value: 'Each tin holds 12 tea bags', given: true } }), sourcesEn).ok, true);
  assert.equal(checkDraft(out({ brief: undefined }), sourcesEn).ok, false, 'the brief object is required');
});

test('expert check: the body is one or two sentences and never holds the CTA verb', () => {
  assert.match(problemsOf(out({}, { body: 'One. Two. Three.' })), /body has more than 2 sentences/);
  const cjkCta = { brief: '為冬季茶罐做海報', brandText: '', givenPurpose: 'conversion' as const };
  const copy = { headline: '冬季茶罐上市', sub: '煙燻紅茶搭配橙皮', body: '一罐茶。', cta: '立即預約' };
  assert.deepEqual(fieldRuleProblems(copy, 'conversion', cjkCta.brief), []);
  assert.deepEqual(fieldRuleProblems({ ...copy, body: '歡迎預約。' }, 'conversion', cjkCta.brief), ['the body holds the CTA verb "預約"']);
  assert.deepEqual(fieldRuleProblems({ ...copy, body: '歡迎預約。' }, 'social', cjkCta.brief), [], 'the verb list follows the purpose');
});

test('expert check: a CJK brief takes the CJK bands; a Latin brief does not', () => {
  const brief = '為冬季茶罐做海報，強調煙燻紅茶。';
  const copy = { headline: '冬季茶罐上市', sub: '煙燻紅茶搭配橙皮', body: '一罐茶。', cta: '立即預約' };
  assert.deepEqual(fieldRuleProblems(copy, 'conversion', brief), []);
  assert.match(fieldRuleProblems({ ...copy, headline: '茶' }, 'conversion', brief).join(), /headline has 1 CJK characters; the band is 4 to 14/);
  assert.match(fieldRuleProblems({ ...copy, headline: '冬'.repeat(15) }, 'conversion', brief).join(), /headline has 15/);
  assert.match(fieldRuleProblems({ ...copy, sub: '茶' }, 'conversion', brief).join(), /sub has 1/);
  assert.match(fieldRuleProblems({ ...copy, cta: '立即預約冬季茶罐買' }, 'conversion', brief).join(), /cta has 8|cta has 9/);
  assert.deepEqual(fieldRuleProblems({ ...copy, headline: 'Tea' }, 'conversion', 'Poster for tea'), [], 'Latin brief: no band');
});

test('expert check: a headline that joins a second offer is refused', () => {
  const problems = fieldRuleProblems({ headline: '訂位以及外帶', sub: 's', body: 'b', cta: 'c' }, 'conversion', 'poster');
  assert.deepEqual(problems, ['the headline joins a second offer to the first']);
  assert.deepEqual(fieldRuleProblems({ headline: '訂位送外帶', sub: 's', body: 'b', cta: 'c' }, 'conversion', 'poster'), []);
});

// --- revisions: only the fields the model wrote are held to the rules --------

const previous = { headline: 'A warm cup', sub: 'Smoked tea for cold nights', body: 'One. Two. Three.', selling_points: [], cta: 'Order a tin' };
const assumptions: Assumptions = {
  purpose: { value: 'conversion', given: true },
  audience: { value: 'tea drinkers', given: false },
  platform: { value: 'a shop', given: false },
};
const revise = (changes: Record<string, unknown>) =>
  checkRevision(JSON.stringify({ changes }), {
    brief: BRIEF_EN,
    brandText: BRAND_EN,
    comment: 'change it',
    previous,
    assumptions,
    questions: [],
    lockedFields: new Set(),
    replacements: {},
    givenPurpose: 'conversion',
  });

test('expert check: a revision holds only the fields it wrote to the field rules and the FAB shape', () => {
  assert.equal(revise({ headline: 'A warmer cup' }).ok, true, 'the old three-sentence body is not the model\'s change');
  const body = revise({ body: 'One. Two. Three.' });
  assert.equal(body.ok === false && body.problems.join().includes('more than 2 sentences'), true);
  const good = revise({ selling_points: [FAB_EN[1]] });
  assert.equal(good.ok, true);
  if (good.ok) assert.deepEqual(good.versions[0]?.selling_points, ['12 tea bags: enough for the week']);
  const bad = revise({ selling_points: [{ ...FAB_EN[1], quote: 'every tin is free' }] });
  assert.equal(bad.ok === false && bad.problems.join().includes('quote is not a verbatim fragment of the brief'), true);
  assert.equal(revise({ selling_points: ['a string'] }).ok, false);
});

// --- the brand profile audience reaches the prompt and the sources -------------

const PROFILE: BrandProfile = { audience: [{ name: 'Tired commuters', cares: 'a calm break', pain: 'late trains and cold hands' }] };

test('expert prompt: the audience pain from the brand profile is in the prompt and counts as brand text', () => {
  const request = { brief: BRIEF_EN, brand_text: BRAND_EN, purpose: 'conversion' as const, brand_profile: PROFILE };
  const prompt = buildDraftPrompt(request);
  assert.match(prompt, /<audience>\n- Tired commuters; cares about: a calm break; pain or fear: late trains and cold hands\n<\/audience>/);
  assert.equal(buildDraftPrompt({ ...request, brand_profile: undefined }).includes('<audience>'), false);
  assert.ok(brandSourceText(request).includes('late trains and cold hands'));
  assert.equal(brandSourceText({ brand_text: BRAND_EN }), BRAND_EN);
  const revise = buildRevisePrompt({ ...request, previous, comment: 'x' }, assumptions);
  assert.match(revise, /pain or fear: late trains and cold hands/);
  // A FAB quote from the audience line passes only when that line is a source.
  const quote = { feature: 'late trains', benefit: 'a calm break after them', source: 'BRAND', quote: 'pain or fear: late trains and cold hands' };
  const raw = out({}, { selling_points: [quote] });
  assert.equal(checkDraft(raw, { ...sourcesEn, brandText: brandSourceText(request) }).ok, true);
  assert.match(problemsOf(raw), /quote is not a verbatim fragment of the brand text/);
});

// --- helpers ------------------------------------------------------------------------

function readSection(file: string): string {
  return readFileSync(new URL(`../guides/expert/${file}`, import.meta.url), 'utf8');
}
function sha(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
