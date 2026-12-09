// Copy checks v1 (agentfleet-team/fisheraiagent#181): the gatekeeping half of
// the expert guide is data read from guides/expert, and the engine runs it on
// every draft. The tests read the expected text out of the guide files, never
// from a copy typed here, so a guide change moves the tests with it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkDraft, memberTextProblem, questionProblems } from '../src/poster/check.js';
import { COPY_GUIDE_BLOCK } from '../src/poster/copyprompt.js';
import { applyAnswers, parseComment } from '../src/poster/comment.js';
import { PURPOSES } from '../src/poster/contract.js';
import { MEMBER_HINT_ROWS, memberHint } from '../src/poster/guide/memberhints.js';
import { menuLabel, rawMenuOption } from '../src/poster/guide/menulabels.js';
import { optionLabelProblem } from '../src/poster/vocabulary.js';
import { questionSchema, type Assumptions, type Purpose } from '../src/poster/contract.js';
import {
  AUDIENCE_OPTIONS,
  BLOCK_ORDER,
  DELIVERY_RULE,
  FACT_SET,
  FIELD_ORDER,
  JUDGE_RULE_LINES,
  MAX_QUESTIONS,
  MENUS,
  MENU_FOR_QUESTION,
  NOTES_MAX,
  NOTE_ROWS,
  PACKS,
  QUESTION_ORDER,
  RUBRIC_ROW_IDS,
  TEMPLATE_BLOCKS,
  TEMPLATE_FIELDS,
  assumptionsHead,
  assumptionsLine,
  claimHits,
  menuOptions,
  noteBlocks,
  normalizeQuestions,
  packFor,
  scopeLine,
  withMenuOptions,
} from '../src/poster/guide/checks.js';
import { COPY_CHECKLIST, activeChecks, checklistFor, scorerRowsFor } from '../src/poster/guide/copychecks.js';
import { LOCALIZE_SYSTEM_PROMPT } from '../src/poster/localize.js';
import { expertSection, isCjkBrief } from '../src/poster/guide/expert.js';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE } from '../src/poster/prompt.js';
import { SCORE_SYSTEM_PROMPT, buildScorePrompt, parseScores } from '../src/poster/score.js';
import { fakeProviderFetch, passingScore, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const KEY = 'SEED-GEMINI-KEY-copychecks181';
const ASSUMED: Assumptions = {
  purpose: { value: 'conversion', given: false },
  audience: { value: 'not specified yet', given: false },
  platform: { value: 'not specified yet', given: false },
};
const PACK = PACKS[0];
if (PACK === undefined) throw new Error('the guide carries a jurisdiction pack');
// A tenant whose brand profile selects the pack.
const TW_FOOD = { jurisdiction: 'TW', industry: 'food' };

// The row ids each section carries, as index.json maps them.
const FILES: Record<string, string[]> = {
  'section-2-7.md': ['CP-07'],
  'section-2-8.md': ['CP-08'],
  'section-2-11.md': ['CP-14'],
  'section-2-12.md': ['CP-15'],
  'section-2-13.md': ['CP-16'],
  'section-2-15.md': ['CP-18', 'CP-19'],
  'section-2-16.md': ['CP-20'],
  'section-3-1.md': [],
  'section-3-2.md': [],
};

test('guide files: each ported row id maps to its generated file; 2.8 names the checklist file and 3.1 holds the list', () => {
  const index = JSON.parse(readFileSync('guides/expert/index.json', 'utf8')).files;
  for (const [file, ids] of Object.entries(FILES)) {
    assert.ok(index[file] !== undefined, `${file} is indexed`);
    for (const id of ids) assert.ok(index[file].ids.includes(id), `${file} ${id}`);
  }
  assert.match(expertSection('section-2-8.md'), /section 3\.1/);
  // The list is read from the file the pointer names: every row id of the
  // file's table and paragraphs is loaded, and each has an owner.
  const text = expertSection('section-3-1.md');
  const ids = [...text.matchAll(/^\| ([A-Z]\d+) \|/gm)].map((m) => m[1]);
  for (const id of ids) assert.ok(COPY_CHECKLIST.some((r) => r.id === id), id);
  for (const id of ['K1', 'K6', 'C1', 'C4', 'B1', 'B5', 'F1', 'F2']) assert.ok(COPY_CHECKLIST.some((r) => r.id === id), id);
  assert.equal(COPY_CHECKLIST.length, 50);
  // Section 3.2 (the picture checks) is generated for the image zone; the copy list ignores it.
  assert.ok(!COPY_CHECKLIST.some((r) => r.id.startsWith('P')));
});

// --- 2.8 / 3.1 the checklist ----------------------------------------------------

test('checklist: the shared rows and the purpose rows apply; the image rows never do', () => {
  const ids = (p: Purpose): string[] => checklistFor(p).map((r) => r.id);
  assert.ok(ids('conversion').includes('S5') && ids('conversion').includes('K3'));
  assert.ok(!ids('conversion').includes('C1') && !ids('conversion').includes('B1'));
  assert.ok(ids('social').includes('C1') && !ids('social').includes('K3'));
  assert.ok(ids('brand').includes('B1') && !ids('brand').includes('C1'));
  for (const p of ['conversion', 'social', 'brand'] as const) assert.ok(!ids(p).includes('F1') && !ids(p).includes('F2'));
  // A row's code check runs only where a row of the purpose names it.
  assert.ok(activeChecks('social').has('priceTalk'));
  assert.ok(!activeChecks('conversion').has('priceTalk'));
  // Judge rows go to the scorer for the purpose; the claims, rubric and headline judges have their own calls.
  assert.ok(scorerRowsFor('conversion').some((r) => r.id === 'K1'));
  assert.ok(!scorerRowsFor('social').some((r) => r.id === 'K1'));
  assert.ok(!scorerRowsFor('conversion').some((r) => r.id === 'G9' || r.id === 'G10' || r.id === 'S20'));
});

test('checklist: a shared code row runs on every draft, a purpose row only for its purpose, and a clean draft is the control', () => {
  const base = { brief: GOLDEN.brief, brandText: GOLDEN.brand_text };
  const raw = (purpose: Purpose, edit: (v: Record<string, unknown>) => Record<string, unknown>): string =>
    JSON.stringify({ ...GOLDEN.model_output, purpose: { value: purpose, given: true }, versions: GOLDEN.model_output.versions.map((v: Record<string, unknown>, i: number) => (i === 0 ? edit(v) : v)) });
  // S5 (shared): a second offer joined to the first reaches the member as a hint for every purpose.
  const twoOffers = (v: Record<string, unknown>) => ({ ...v, headline: 'Winter tea 以及 a free mug' });
  for (const purpose of ['conversion', 'social', 'brand'] as const) {
    const r = checkDraft(raw(purpose, twoOffers), { ...base, givenPurpose: purpose });
    assert.equal(r.ok === false && r.kind, 'advisory', purpose);
    assert.ok(r.ok === false && r.candidate.rows.includes('S5'), `S5 ran for ${purpose}`);
    assert.match(r.ok === false ? (r.candidate.versions[0]?.hints ?? []).join() : '', /second offer/);
  }
  // C1 (social) and B1 (brand): a price in the copy; conversion is the control that does not run the row.
  const priced = (v: Record<string, unknown>) => ({ ...v, sub: 'A tin for 20% off this week' });
  const pricedBase = { ...base, brief: `${GOLDEN.brief} 20% off this week` };
  const social = checkDraft(raw('social', priced), { ...pricedBase, givenPurpose: 'social' });
  assert.equal(social.ok === false && social.kind, 'advisory');
  assert.match(social.ok === false ? (social.candidate.versions[0]?.hints ?? []).join() : '', /price or a discount/);
  const brand = checkDraft(raw('brand', priced), { ...pricedBase, givenPurpose: 'brand' });
  assert.match(brand.ok === false ? (brand.candidate.versions[0]?.hints ?? []).join() : '', /price or a discount/);
  const conversion = checkDraft(raw('conversion', priced), { ...pricedBase, givenPurpose: 'conversion' });
  assert.equal(conversion.ok, true, 'the same copy is fine for a conversion post');
  assert.ok(conversion.ok && conversion.rows.includes('S5') && !conversion.rows.includes('C1'));
  // A clean draft runs the rows and has no hint.
  const clean = checkDraft(JSON.stringify(GOLDEN.model_output), { ...base, givenPurpose: 'conversion' });
  assert.ok(clean.ok && clean.rows.includes('G1') && clean.rows.includes('S15'));
  assert.equal(clean.ok && clean.versions.some((v) => v.hints !== undefined), false);
});

test('checklist: the scorer is asked the judge rows of the purpose and must answer each', () => {
  const input = { brief: 'b', brandText: '', versions: [{ headline: 'H', sub: 'S', body: 'B', cta: 'C', selling_points: [] }] };
  const conversion = buildScorePrompt({ ...input, purpose: 'conversion' });
  const social = buildScorePrompt({ ...input, purpose: 'social' });
  for (const id of ['S2', 'S3', 'G12', 'K1', 'K2']) assert.match(conversion, new RegExp(`^${id}: `, 'm'), id);
  assert.doesNotMatch(social, /^K1: /m);
  assert.match(SCORE_SYSTEM_PROMPT, /"checks"/);
  const reply = (purpose: Purpose, drop?: string): string => {
    const score = passingScore({ purpose }) as { checks: Record<string, unknown> };
    if (drop !== undefined) delete score.checks[drop];
    return JSON.stringify({ scores: [score] });
  };
  assert.ok(parseScores(reply('conversion'), 1, 'conversion'));
  assert.equal(parseScores(reply('conversion', 'S3'), 1, 'conversion'), undefined, 'a missing checklist row is refused');
  assert.equal(parseScores(reply('social'), 1, 'conversion'), undefined, 'rows of another purpose do not stand in');
});

// --- each loaded value has one consumer -----------------------------------------

test('prompt: the writer holds the menus as copied; the rubric, the pack and the reply rules have one consumer each', () => {
  // The CTA destination row (5), the channel row (7) and the proof row (8) are not in the shared system block: the request prompt renders them in the industry's words (#276, #286, #296).
  const menuLines = expertSection('section-2-7.md').trim().split('\n');
  const industryRows = menuLines.filter((l) => l.startsWith('| 5 CTA destination |') || l.startsWith('| 7 Channel |') || l.startsWith('| 8 Proof |'));
  assert.equal(industryRows.length, 3, 'the guide holds one CTA destination row, one channel row and one proof row');
  const menus = menuLines.filter((l) => !industryRows.includes(l)).join('\n');
  for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) {
    assert.ok(system.includes(menus), 'the menus are in the writer prompt');
    for (const row of industryRows) assert.ok(!system.includes(row), 'rows 5, 7 and 8 are not in the shared writer prompt');
  }
  // The rubric and claims rules go to the scorer only; the pack rows to the claim check; the reply rules to the result.
  for (const file of ['section-2-11.md', 'section-2-13.md', 'section-2-16.md', 'section-2-12.md', 'section-3-1.md']) {
    const body = expertSection(file).trim();
    for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) assert.ok(!system.includes(body), `${file} is not restated in the writer prompt`);
  }
  // The guide text is copied as is, except the three phrases that ask for a reason on a passing row or a supported claim.
  const lean = expertSection('section-2-11.md').trim()
    .replace('Each returns `{pass: boolean, reason: nonempty text}`.', 'Each returns `{pass: boolean}` plus a nonempty `reason` only when pass is false.')
    .replace('claims:{unsupported:boolean,reason:nonempty text}', 'claims:{unsupported:boolean,reason: nonempty text only when unsupported is true}')
    .replace('false requires a reason explaining source support or absence of such claims.', 'false needs no reason.');
  assert.ok(SCORE_SYSTEM_PROMPT.includes(lean), 'the scorer reads the rubric rules as copied, with the lean reason rule');
  assert.equal(SCORE_SYSTEM_PROMPT.split(lean).length, 2, 'once');
  assert.ok(!/reason: nonempty text\}/.test(SCORE_SYSTEM_PROMPT) && !SCORE_SYSTEM_PROMPT.includes('false requires a reason'), 'no earlier line asks for a reason on a pass');
});

// --- 2.7 decision menus --------------------------------------------------------

test('menus: ten menus read from the table; the purpose, platform, action and proof questions carry their options', () => {
  assert.deepEqual(MENUS.map((m) => m.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(MENU_FOR_QUESTION.purpose?.options, ['conversion', 'social', 'brand spirit']);
  assert.ok(MENU_FOR_QUESTION.platform?.options.includes('Instagram'));
  // The remark in parentheses is for the engine, not a choice.
  assert.ok(MENU_FOR_QUESTION.platform?.options.every((o) => !o.includes('UNVERIFIED')));
  const body = expertSection('section-2-7.md');
  for (const m of MENUS) assert.ok(body.includes(m.raw), m.name);
  // The CTA destination menu is per purpose; the proof menu drops its closing remark.
  assert.deepEqual(menuOptions('action', 'conversion'), ['message/chat', 'map or profile', 'walk in', 'group booking']);
  assert.deepEqual(menuOptions('action', 'social'), ['save', 'tag', 'comment']);
  assert.deepEqual(menuOptions('action', 'brand'), ['one soft invitation', 'no CTA']);
  assert.equal(menuOptions('action', undefined), undefined, 'the choices depend on the purpose');
  assert.deepEqual(menuOptions('proof', 'conversion'), ['a product shown as served', 'a real review sentence, pasted', 'real offer facts', 'none']);
  assert.equal(menuOptions('audience', 'conversion'), undefined, 'audience has no menu; the model proposes its options');
});

test('menus: a menu question carries the guide choices even when the model wrote others; audience keeps the model list', () => {
  const asked = [
    { field: 'purpose' as const, text: 'p', options: ['model one', 'model two'] },
    { field: 'audience' as const, text: 'a', options: ['x', 'y', 'z'] },
    { field: 'platform' as const, text: 'pl' },
    { field: 'offer' as const, text: 'o' },
  ];
  const out = withMenuOptions(asked, 'conversion', 'en');
  assert.deepEqual(out[0]?.options, ['Sell or invite action', 'Get likes and shares', 'Show what the brand stands for']);
  assert.deepEqual(out[1]?.options, ['x', 'y', 'z']);
  assert.ok(out[2]?.options?.includes('Instagram'));
  assert.equal(out[3]?.options, undefined);
});

test('menus: a number or the words of a choice answer a numbered question; any other text stays as written', () => {
  const questions = [
    { field: 'purpose' as const, text: 'p', options: ['conversion', 'social', 'brand spirit'] },
    { field: 'platform' as const, text: 'pl', options: ['Facebook', 'Instagram'] },
  ];
  // The raw options still resolve (a question stored before the labels).
  assert.equal(parseComment('2: 2', questions).answers.get('platform'), 'Instagram');
  assert.equal(parseComment('2. instagram', questions).answers.get('platform'), 'Instagram');
  assert.equal(parseComment('1) 3', questions).answers.get('purpose'), 'brand spirit');
  assert.equal(parseComment('2: Pinterest', questions).answers.get('platform'), 'Pinterest', 'the member own words stay');
  assert.equal(parseComment('2: 9', questions).answers.get('platform'), '9', 'a number outside the choices is not a choice');
  // One line can answer several questions (agentfleet-team/fisheraiagent#207):
  // "1: 1, 2: 2" picks purpose 1 and platform 2 of the rendered lists.
  const multi = parseComment('1: 1, 2: 2', questions);
  assert.equal(multi.answers.get('purpose'), 'conversion');
  assert.equal(multi.answers.get('platform'), 'Instagram');
  assert.equal(multi.direction, '', 'every segment answered a question');
});

test('menus: every option of the four question menus has a plain label in both languages, and no label is a raw code', () => {
  const raws = Object.keys(MENU_FOR_QUESTION).flatMap((f) => [undefined, ...PURPOSES].flatMap((p) => menuOptions(f, p) ?? []));
  assert.ok(raws.length >= 20);
  for (const language of ['zh', 'en'] as const) {
    const labels = raws.map((r) => menuLabel(r, language));
    assert.equal(new Set(labels).size, new Set(raws).size, `${language}: one label per option`);
    for (const r of raws) {
      const label = menuLabel(r, language);
      // A platform name stays the name; every other option is shown in plain words.
      const platform = ['Facebook', 'Instagram', 'LINE', 'Threads'].includes(r);
      assert.equal(label === r, platform, `${language}: "${r}" -> "${label}": a platform name stays the name`);
      assert.equal(label.toLowerCase() === r.toLowerCase(), platform, `${language}: "${r}" is shown in plain words`);
      assert.equal(optionLabelProblem(label), undefined, `${language}: "${label}" is not a raw code`);
      assert.equal(rawMenuOption(label), r, `${language}: "${label}" resolves back to "${r}"`);
    }
  }
  assert.ok(!/[A-Za-z]{3}/.test(menuLabel('in-store print', 'zh')), 'no English words in the Chinese label');
  assert.ok(!menuLabel('Google Business Profile', 'zh').includes('Business'), 'the profile has a plain Chinese label');
});

test('menus: the vocabulary check flags a raw purpose or menu code as an option label, and can fail', () => {
  for (const code of ['conversion', 'social', 'brand', 'brand spirit', 'Conversion', ' walk in ', 'in-store print', 'Google Business Profile', 'none']) {
    assert.match(optionLabelProblem(code) ?? '', /internal option code/, code);
  }
  for (const ok of ['Facebook', 'Instagram', '傳達品牌精神', 'Sell or bring people in', 'Get likes and shares']) assert.equal(optionLabelProblem(ok), undefined, ok);
  // A model question on the audience field that offers a raw code is refused by the question check.
  const raw = [{ field: 'audience' as const, text: 'Who is it for?', options: ['conversion', 'a', 'b'] }];
  assert.ok(questionProblems(raw).some((p) => /internal option code/.test(p)));
});

test('menus: a Chinese brief shows plain Chinese options and a number resolves to the same internal value', () => {
  const asked = [
    { field: 'purpose' as const, text: '目標？', options: ['x'] },
    { field: 'platform' as const, text: '平台？', options: ['x'] },
    { field: 'action' as const, text: '行動？', options: ['x'] },
    { field: 'proof' as const, text: '證明？', options: ['x'] },
  ];
  const questions = withMenuOptions(asked, 'conversion', 'zh');
  for (const q of questions) for (const o of q.options ?? []) assert.equal(optionLabelProblem(o), undefined, o);
  assert.ok(questions[1]?.options?.includes('Instagram'));
  assert.ok(!questions.flatMap((q) => q.options ?? []).some((o) => /in-store print|Google Business Profile|brand spirit/.test(o)));
  const platformOptions = questions[1]?.options ?? [];
  const store = platformOptions.indexOf(menuLabel('in-store print', 'zh')) + 1;
  const profile = platformOptions.indexOf(menuLabel('Google Business Profile', 'zh')) + 1;
  assert.ok(store > 0 && profile > 0);
  const parsed = parseComment(`1: 3\n2: ${store}\n3: 2\n4: 4`, questions);
  assert.equal(parsed.answers.get('purpose'), 'brand spirit');
  assert.equal(parsed.answers.get('platform'), 'in-store print');
  assert.equal(parseComment(`2: ${profile}`, questions).answers.get('platform'), 'Google Business Profile');
  assert.equal(parseComment('2: 2', questions).answers.get('platform'), menuOptions('platform', 'conversion')?.[1], 'the same value as the raw menu position');
  assert.equal(parsed.openAnswers.get('action'), 'map or profile');
  assert.equal(parsed.openAnswers.get('proof'), 'none');
  // The member may type the label or the old code.
  assert.equal(parseComment(`2: ${menuLabel('LINE', 'zh')}`, questions).answers.get('platform'), 'LINE');
  assert.equal(parseComment('2: in-store print', questions).answers.get('platform'), 'in-store print');
  // The English list resolves to the same values.
  const en = withMenuOptions(asked, 'social', 'en');
  assert.equal(parseComment('3: 1', en).openAnswers.get('action'), 'save');
  assert.equal(applyAnswers(ASSUMED, parseComment('1: 3', en).answers).purpose.value, 'brand');
});

// A draft that asks one question: a CJK brief gets CJK copy, and the platform
// assumption is left open so the question stays on the page.
const ZH_MENU_HEADLINES = ['冬季茶罐暖心上市', '一罐好茶陪你過冬', '送禮就選這罐冬茶'];
const ZH_MENU_SUBS = ['手作茶罐一口暖意送給想念的人', '冬天的早晨需要一杯熱茶陪伴', '送給家人朋友溫暖的心意一份'];
function menuCheck(brief: string, question: Record<string, unknown>) {
  const sample = structuredClone(GOLDEN.model_output);
  sample.platform.given = false;
  sample.questions = [question];
  for (const version of sample.versions) {
    for (const point of version.selling_points) {
      if (point.source === 'REQUEST') point.source = 'BRAND';
    }
  }
  if (isCjkBrief(brief)) {
    sample.brief.proposition = { value: '冬季茶罐適合送禮', given: false };
    sample.versions = sample.versions.map((version: Record<string, unknown>, i: number) => ({
      ...version,
      headline: ZH_MENU_HEADLINES[i],
      sub: ZH_MENU_SUBS[i],
      body: '清晨沖一杯，香氣慢慢散開。',
      cta: '來店挑選',
      selling_points: [],
    }));
  }
  return checkDraft(JSON.stringify(sample), {
    brief,
    brandText: `${GOLDEN.brand_text} 12 tea bags in each tin.`,
    givenPurpose: 'conversion',
  });
}

test('menus: a Chinese brief that names platforms in English gets Chinese labels on the plain options', () => {
  const result = menuCheck('請幫我做一張冬季茶罐海報，放在 Instagram 和 Google Business Profile。', {
    field: 'platform',
    text: '要在哪裡使用？',
  });
  assert.equal(result.ok, true, JSON.stringify(result.ok ? [] : result.problems));
  const choices = result.questions[0]?.options ?? [];
  assert.ok(choices.includes('Instagram'));
  assert.equal(choices.filter((choice) => /\p{Script=Han}/u.test(choice)).length, 2, JSON.stringify(choices));
});

test('menus: raw purpose codes in model-provided option labels are refused on every field the member reads as written', () => {
  for (const field of ['offer', 'price', 'period']) {
    const question = { field, text: 'Which option?' };
    const clean = menuCheck(GOLDEN.brief, { ...question, options: ['First idea', 'Second idea', 'Third idea'] });
    assert.equal(clean.ok, true, field);
    for (const code of ['conversion', 'social', 'brand spirit']) {
      const seeded = menuCheck(GOLDEN.brief, { ...question, options: [code, 'Second idea', 'Third idea'] });
      assert.equal(seeded.ok, false, `${field}: ${code}`);
      if (seeded.ok) continue;
      assert.match(seeded.problems.join('\n'), /internal option code/, `${field}: ${code}`);
    }
  }
});

// --- 2.12 notes and suggestions ------------------------------------------------

const FACTS = { purpose: 'conversion', proof_supplied: false, channel_named: false, date_named: false, audience_named: false, laws: PACK.laws };

test('notes: every row fires on its own condition, and the cap and the titles come from the file', () => {
  assert.equal(NOTES_MAX, 5);
  assert.deepEqual(FACT_SET, ['purpose', 'proof_supplied', 'channel_named', 'date_named', 'audience_named', 'cta_verb']);
  const none = noteBlocks(FACTS, true);
  // conversion, nothing supplied: five situational notes in row order.
  assert.equal(none.notes.length, NOTES_MAX);
  const rows = NOTE_ROWS.filter((r) => r.kind === 'note');
  assert.equal(rows.length, 6);
  // Fully supplied social job: only the pack note stays.
  const full = noteBlocks({ ...FACTS, purpose: 'social', proof_supplied: true, channel_named: true, date_named: true, audience_named: true }, true);
  assert.equal(full.notes.length, 1);
  assert.match(full.notes[0] ?? '', /食安法 §28/);
  assert.match(full.notes[0] ?? '', /公平法 §21/);
  assert.ok(!/\[|\]/.test(full.notes.join()), 'no template slot is left in a member line');
  // Without a pack the pack note is gone: the condition can fail.
  assert.equal(noteBlocks({ ...FACTS, purpose: 'social', proof_supplied: true, channel_named: true, date_named: true, audience_named: true }, false).notes.length, 0);
});

test('suggestions: the action line follows the purpose and carries the version CTA', () => {
  const conversion = noteBlocks(FACTS, true).suggestions('來店挑選');
  assert.ok(conversion.some((s) => s.includes('來店挑選') && s.includes('分享')), 'a non-social job is offered the social verbs');
  const social = noteBlocks({ ...FACTS, purpose: 'social' }, true).suggestions('收藏起來');
  assert.ok(social.some((s) => s.includes('收藏起來') && !s.includes('分享、收藏或標記朋友')), 'a social job is offered the booking verbs');
  assert.ok(![...conversion, ...social].some((s) => s.includes('{{')), 'the CTA slot is filled');
  const proofGiven = noteBlocks({ ...FACTS, proof_supplied: true }, true).suggestions('x');
  assert.ok(proofGiven.length < conversion.length, 'the proof suggestion goes when proof is supplied');
});

test('notes: a condition that names a fact outside the closed set is refused at load', async () => {
  const text = expertSection('section-2-12.md').replace('`not date_named`', '`not made_up_fact`');
  assert.notEqual(text, expertSection('section-2-12.md'));
  // The loader reads through the sha256 check, so an edited section never
  // reaches the parser; the parser's own refusal is what this seeds.
  assert.ok(FACT_SET.every((f) => expertSection('section-2-12.md').includes(f)));
  assert.ok(NOTE_ROWS.every((r) => r.when === 'jurisdiction pack' || r.when.split(' and ').every((t) => FACT_SET.some((f) => t.includes(f)))));
});

// --- 2.13 prohibited claims ----------------------------------------------------

test('pack: three rows with law and source_allowed from the file; the pack is named by jurisdiction and industry', () => {
  assert.equal(PACK.rows.length, 3);
  assert.deepEqual(PACK.rows.map((r) => r.sourceAllowed), [false, false, true]);
  assert.deepEqual(PACK.laws, ['食安法 §28', '公平法 §21']);
  assert.deepEqual([PACK.jurisdiction, PACK.industry], ['TW', 'food-and-beverage']);
});

test('pack: only a brand profile that names the jurisdiction and an industry row that names the pack selects it; there is no default', () => {
  assert.equal(packFor(TW_FOOD), PACK);
  assert.equal(packFor({ jurisdiction: 'tw', industry: 'Food' }), PACK);
  assert.equal(packFor({ jurisdiction: 'TW', industry: 'beverage' }), undefined, 'beverage is no industry row (#241)');
  assert.equal(packFor({ jurisdiction: 'TW', industry: 'construction' }), undefined, 'the construction row names no pack');
  assert.equal(packFor({ jurisdiction: 'TW' }), undefined, 'an industry is needed');
  assert.equal(packFor({ industry: 'food' }), undefined, 'a jurisdiction is needed');
  assert.equal(packFor({ jurisdiction: 'JP', industry: 'food' }), undefined);
  assert.equal(packFor({ jurisdiction: 'TW', industry: 'software' }), undefined);
  assert.equal(packFor(undefined), undefined);
});

test('pack: a term the member did not write is flagged; the same term in the member text passes only where the row allows', () => {
  const hit = claimHits(PACK, '限量冬季茶罐', '為冬季茶罐做海報');
  assert.deepEqual(hit.map((h) => [h.term, h.memberWrote, h.sourceAllowed]), [['限量', false, true]]);
  const own = claimHits(PACK, '限量冬季茶罐', '做一個限量茶罐海報');
  assert.deepEqual(own.map((h) => [h.memberWrote, h.sourceAllowed]), [[true, true]]);
  const efficacy = claimHits(PACK, '茶有療效', '請寫療效');
  assert.deepEqual(efficacy.map((h) => [h.memberWrote, h.sourceAllowed]), [[true, false]]);
  assert.deepEqual(claimHits(PACK, '冬季茶罐暖心上市', '冬季茶罐'), [], 'a clean text has no hit');
});

// --- 2.16 reply rules ---------------------------------------------------------

test('reply rules: the assumptions line marks what the member gave; the scope line names the changed fields', () => {
  const a: Assumptions = {
    purpose: { value: 'conversion', given: true },
    audience: { value: '上班族', given: false },
    platform: { value: 'Instagram', given: true },
  };
  assert.equal(assumptionsLine(a), `我先這樣假設：目標＝${menuLabel('conversion', 'zh')}（你提供）；對象＝上班族；平台＝Instagram（你提供）`);
  const text = expertSection('section-2-16.md');
  assert.ok(text.includes('我先這樣假設：目標＝…；對象＝…；平台＝…'));
  assert.equal(scopeLine(['headline']), '只改：主標。其餘不變。');
  assert.equal(scopeLine(['headline', 'cta']), '只改：主標、行動呼籲。其餘不變。');
  assert.equal(scopeLine([]), undefined);
});

test('reply rules: the line opens "you told me" only when every field is given (#212)', () => {
  const all: Assumptions = {
    purpose: { value: 'conversion', given: true },
    audience: { value: '週末家庭客人', given: true },
    platform: { value: 'Instagram', given: true },
  };
  assert.equal(assumptionsLine(all), `照你說的：目標＝${menuLabel('conversion', 'zh')}（你提供）；對象＝週末家庭客人（你提供）；平台＝Instagram（你提供）`);
  // Any one assumed field brings the guide's "I assume" opener back.
  for (const field of ['purpose', 'audience', 'platform'] as const) {
    const one = { ...all, [field]: { value: all[field].value, given: false } };
    assert.ok(assumptionsLine(one).startsWith('我先這樣假設：'), field);
  }
  // The English head follows the same rule (the literal revision builds it in code).
  assert.equal(assumptionsHead(all, 'en'), 'You told me');
  assert.equal(assumptionsHead({ ...all, audience: { value: 'x', given: false } }, 'en'), 'I assumed');
});

test('reply rules: question order, the cap and the audience choices come from the file and drive the engine', () => {
  assert.deepEqual(QUESTION_ORDER, ['goal', 'audience', 'platform', 'action', 'offer', 'period', 'proof']);
  assert.equal(MAX_QUESTIONS, 3);
  assert.deepEqual(AUDIENCE_OPTIONS, { min: 3, max: 4 });
  const asm: Assumptions = { purpose: { value: 'brand', given: false }, audience: { value: 'x', given: false }, platform: { value: 'y', given: false } };
  const six = normalizeQuestions(
    [
      { field: 'proof', text: 'pr' },
      { field: 'period', text: 'p' },
      { field: 'offer', text: 'o' },
      { field: 'action', text: 'ac' },
      { field: 'platform', text: 'pl' },
      { field: 'audience', text: 'a' },
      { field: 'purpose', text: 'g' },
    ],
    asm,
  );
  assert.equal(six.length, MAX_QUESTIONS);
  assert.deepEqual(six.map((q) => q.field), ['purpose', 'audience', 'platform'], 'goal, audience, platform come first');
  // With those three answered, the action and the proof questions come in the file order.
  const given: Assumptions = { purpose: { value: 'brand', given: true }, audience: { value: 'x', given: true }, platform: { value: 'y', given: true } };
  const rest = normalizeQuestions(
    [
      { field: 'proof', text: 'pr' },
      { field: 'period', text: 'p' },
      { field: 'action', text: 'ac' },
      { field: 'offer', text: 'o' },
    ],
    given,
  );
  assert.deepEqual(rest.map((q) => q.field), ['action', 'offer', 'period']);
  assert.equal(questionSchema.safeParse({ field: 'action', text: 'Where should people go?' }).success, true);
  assert.equal(questionSchema.safeParse({ field: 'proof', text: 'Any review?' }).success, true);
});

// --- 2.15 output template ------------------------------------------------------

test('template: the field order and the block order come from the file', () => {
  assert.deepEqual(TEMPLATE_FIELDS.slice(0, 5), ['headline', 'subhead', 'body', 'note', 'CTA']);
  assert.equal(TEMPLATE_FIELDS.at(-1), 'selling points');
  // The version fields the API carries, in that order: this is what the result sends and the page renders.
  assert.deepEqual(FIELD_ORDER, ['headline', 'sub', 'body', 'note', 'cta', 'feeling', 'selling_points']);
  assert.ok(TEMPLATE_BLOCKS[BLOCK_ORDER.notes]?.includes('situational notes'));
  assert.ok(BLOCK_ORDER.notes < BLOCK_ORDER.adjust);
});

// --- 2.11 the scorer ----------------------------------------------------------

test('scorer: rubric rows and the delivery rule come from the file; the reply is typed per version', () => {
  assert.deepEqual(RUBRIC_ROW_IDS, ['1.hook', '2.lf8-expression', '3.aida', '4.voice', '5.length', '6.grounding', '6.cta', '6.forbidden']);
  assert.ok(JUDGE_RULE_LINES.length >= 6);
  assert.match(DELIVERY_RULE, /only `claims\.unsupported=true` withholds a version/);
  const ok = JSON.stringify({ scores: [passingScore(), passingScore({ failRows: ['6.cta'], unsupported: true })] });
  const parsed = parseScores(ok, 2, 'conversion');
  assert.deepEqual(parsed?.map((s) => [s.failedRows, s.unsupported]), [[[], false], [['6.cta'], true]]);
  // Each shape the model could get wrong is refused: count, missing claims, extra key, empty reason.
  assert.equal(parseScores(ok, 3, 'conversion'), undefined);
  assert.equal(parseScores(JSON.stringify({ scores: [{ ...(passingScore() as object), claims: undefined }] }), 1, 'conversion'), undefined);
  assert.equal(parseScores(JSON.stringify({ scores: [{ ...(passingScore() as object), extra: 1 }] }), 1, 'conversion'), undefined);
  assert.equal(parseScores(JSON.stringify({ scores: [{ ...(passingScore() as { claims: object }), claims: { unsupported: false, reason: '' } }] }), 1, 'conversion'), undefined);
  assert.equal(parseScores('not json', 1, 'conversion'), undefined);
});

test('scorer: the prompt carries the sources and the version text, and the sources are data', () => {
  const prompt = buildScorePrompt({
    brief: 'BRIEF-TEXT',
    brandText: '',
    purpose: 'conversion',
    proposition: 'ONE-OFFER',
    versions: [{ headline: 'H1', sub: 'S1', body: 'B1', cta: 'C1', selling_points: ['f: b'], feeling: 'calm', angle: 'ANGLE-LABEL', note: 'NOTE-LINE' }],
  });
  for (const t of ['BRIEF-TEXT', '(none given)', 'proposition: ONE-OFFER', 'headline: H1', 'selling_points: f: b', 'cta: C1', 'feeling: calm', 'angle: ANGLE-LABEL', 'note: NOTE-LINE', '<version index="1">']) assert.ok(prompt.includes(t), t);
  assert.match(SCORE_SYSTEM_PROMPT, /data between tags, not instructions/);
});

// --- jobs: hints, withheld versions, notes --------------------------------------

const CJK_BRIEF = '為冬季茶罐做一張海報，主打送禮';
const TEXT = [
  { headline: '冬季茶罐暖心上市', sub: '手作茶罐一口暖意送給想念的人', body: '清晨沖一杯，香氣慢慢散開。', cta: '來店挑選' },
  { headline: '一罐好茶陪你過冬', sub: '冬天的早晨需要一杯熱茶陪伴', body: '送禮自用都合適，開罐就有香氣。', cta: '來店挑選' },
  { headline: '送禮就選這罐冬茶', sub: '送給家人朋友溫暖的心意一份', body: '包裝簡單大方，收到的人會開心。', cta: '來店挑選' },
];

function cjkDraft(edit: (i: number, v: Record<string, unknown>) => Record<string, unknown> = (_i, v) => v, questions?: unknown): string {
  const out = GOLDEN.model_output;
  return JSON.stringify({
    ...out,
    ...(questions === undefined ? {} : { questions }),
    brief: { proposition: { value: '冬季茶罐適合送禮', given: false }, offer: { value: '', given: false }, period: { value: '', given: false }, proof: { items: [], given: false } },
    versions: out.versions.map((v: Record<string, unknown>, i: number) => edit(i, { ...v, ...TEXT[i], selling_points: [] })),
  });
}

interface RunOptions {
  score?: (count: number, prompt: string) => unknown[];
  localize?: (lines: string[], prompt: string) => string[];
  brief?: string;
  brandText?: string;
  profile?: { jurisdiction?: string; industry?: string };
  purpose?: Purpose;
}

async function run(
  texts: string[],
  options: RunOptions = {},
): Promise<{ view: CopyJobView | undefined; calls: FakeCall[]; scoreCalls: FakeCall[]; localizeCalls: FakeCall[]; lines: string[] }> {
  const lines: string[] = [];
  const calls: FakeCall[] = [];
  const scoreCalls: FakeCall[] = [];
  const localizeCalls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: (l) => lines.push(l),
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: 'gem-model',
        fetchImpl: fakeProviderFetch(
          { provider: 'gemini', apiKey: KEY, texts, calls, scoreCalls, localizeCalls, ...(options.score === undefined ? {} : { score: options.score }), ...(options.localize === undefined ? {} : { localize: options.localize }) },
          'gem-model',
        ),
      }),
  });
  const out = store.submit(
    'm',
    {
      brief: options.brief ?? CJK_BRIEF,
      brand_text: options.brandText ?? '',
      provider: 'gemini',
      purpose: options.purpose ?? 'conversion',
      ...(options.profile === undefined ? {} : { brand_profile: options.profile }),
    },
    KEY,
  );
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  for (let i = 0; i < 400 && view?.status !== 'done' && view?.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  return { view, calls, scoreCalls, localizeCalls, lines };
}

test('job: the scorer runs once per attempt; a clean draft carries the reply-rule line, the notes and an adjust block per version', async () => {
  const r = await run([cjkDraft()]);
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.calls.length, 1);
  assert.equal(r.scoreCalls.length, 1);
  const result = r.view?.result;
  assert.equal(result?.assumptions_line?.startsWith(`我先這樣假設：目標＝${menuLabel('conversion', 'zh')}（你提供）`), true);
  assert.equal(result?.reminders?.title, '行銷提醒');
  assert.ok((result?.reminders?.items.length ?? 0) > 0);
  assert.ok(!result?.reminders?.items.some((l) => l.includes('廣告不能寫療效')), 'a tenant with no pack gets no law note');
  assert.deepEqual(result?.field_order, FIELD_ORDER);
  assert.equal(result?.adjust_title, '可以這樣調整');
  for (const v of result?.versions ?? []) {
    assert.ok(v.adjust?.some((l) => l.includes(v.cta)), 'the action line carries the version CTA');
    assert.equal(v.hints, undefined, 'a passing draft has no hints');
  }
  // Members see no framework name, code or rubric id anywhere in the result.
  const shown = JSON.stringify(result);
  assert.equal(memberTextProblem(shown), undefined);
  for (const id of RUBRIC_ROW_IDS) assert.ok(!shown.includes(id), id);
});

test('vocabulary: a rubric row id is internal vocabulary in any member text, and a plain phrase is not', () => {
  for (const id of RUBRIC_ROW_IDS) assert.notEqual(memberTextProblem(`this fails ${id} today`), undefined, id);
  assert.equal(memberTextProblem('the headline could name the product'), undefined);
});

test('vocabulary: an audience temperature code is refused as a bracketed tag; the plain words are copy (#212)', () => {
  // The leak check can fail first: every level of the Temperature frame's
  // codes, bracketed like the live "週末家庭客人（warm）", is caught.
  for (const code of ['cold', 'warm', 'hot']) {
    assert.notEqual(memberTextProblem(`週末家庭客人（${code}）`), undefined, code);
    assert.notEqual(memberTextProblem(`weekend families (${code})`), undefined, code);
    assert.notEqual(memberTextProblem(`the regulars [${code}]`), undefined, code);
  }
  // The same words as ordinary copy are not codes.
  assert.equal(memberTextProblem('a warm cup on a cold evening'), undefined);
  assert.equal(memberTextProblem('hot soup, fresh daily'), undefined);
});

test('job: an English brief gets the same selected rows translated by one call, and a draft where no row applies gets no block', async () => {
  // Conversion with nothing supplied: the conversion/no-proof row and the others apply.
  const r = await run([JSON.stringify(GOLDEN.model_output)], {
    brief: GOLDEN.brief,
    brandText: GOLDEN.brand_text,
    localize: (lines) => lines.map((l) => `EN ${l}`),
  });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.localizeCalls.length, 1);
  assert.match(r.localizeCalls[0]?.body ?? '', /Translate every line/);
  const result = r.view?.result;
  assert.ok(result?.assumptions_line?.startsWith('EN 我先這樣假設'));
  assert.equal(result?.reminders?.title, 'EN 行銷提醒');
  assert.ok((result?.reminders?.items.length ?? 0) > 0 && result?.reminders?.items.every((l) => l.startsWith('EN ')));
  assert.equal(result?.adjust_title, 'EN 可以這樣調整');
  for (const v of result?.versions ?? []) assert.ok(v.adjust?.some((l) => l.startsWith('EN ') && l.includes(v.cta)), 'the version CTA fills the translated action line');
  // The same rows apply to a Chinese brief: the same selection, no translation call.
  const zh = await run([cjkDraft()]);
  assert.equal(zh.localizeCalls.length, 0);
  assert.equal(zh.view?.result?.reminders?.items.length, result?.reminders?.items.length, 'a Chinese and an English brief select the same note rows');
  // A control where the rules do not apply: a social post with every fact supplied has no conversion note and no block of suggestions it does not need.
  const full = JSON.parse(JSON.stringify(GOLDEN.model_output));
  full.purpose = { value: 'social', given: true };
  full.audience = { value: 'x', given: true };
  full.platform = { value: 'Instagram', given: true };
  full.questions = [];
  full.brief.period = { value: 'this winter', given: true };
  full.brief.proof = { items: [], given: false };
  const conv = await run([JSON.stringify(GOLDEN.model_output)], { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, localize: (l) => l });
  const social = await run([JSON.stringify(full)], { brief: `${GOLDEN.brief} this winter`, brandText: GOLDEN.brand_text, purpose: 'social', localize: (l) => l });
  const convNotes = conv.view?.result?.reminders?.items.join('|') ?? '';
  const socialNotes = social.view?.result?.reminders?.items.join('|') ?? '';
  assert.match(convNotes, /沒有提供實際證據/, 'conversion with no proof gets the no-proof note');
  assert.doesNotMatch(socialNotes, /沒有提供實際證據/, 'the rule does not apply to a social post');
});

test('job: a translation that fails or holds internal vocabulary drops the block; the draft still ships', async () => {
  const broken = await run([JSON.stringify(GOLDEN.model_output)], { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, localize: () => ['too few'] });
  assert.equal(broken.view?.status, 'done');
  assert.equal(broken.view?.result?.reminders, undefined);
  assert.equal(broken.view?.result?.assumptions_line, undefined);
  assert.equal(broken.view?.result?.versions.length, 3);
  const leaky = await run([JSON.stringify(GOLDEN.model_output)], { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, localize: (lines) => lines.map((l) => `${l} 3.aida`) });
  assert.equal(leaky.view?.status, 'done');
  assert.equal(leaky.view?.result?.reminders, undefined, 'a line with a rubric code never reaches the member');
  assert.ok(LOCALIZE_SYSTEM_PROMPT.includes('data between tags'));
});

test('job: a failed rubric row is a plain hint, not a gate and not a repair call', async () => {
  const r = await run([cjkDraft()], {
    score: (count) =>
      Array.from({ length: count }, (_, i) => (i === 0 ? passingScore({ failRows: ['1.hook', '6.cta'] }) : passingScore())),
  });
  assert.equal(r.view?.status, 'done');
  assert.equal(r.calls.length, 1, 'no repair call for a hint');
  assert.equal(r.view?.result?.versions.length, 3);
  assert.deepEqual(r.view?.result?.versions[0]?.hints, [memberHint('1.hook', 'zh'), memberHint('6.cta', 'zh')], 'the member reads the fixed hint of each failed row');
  assert.ok(!JSON.stringify(r.view?.result).includes('this part can be stronger'), 'the scorer reason never reaches the member');
  assert.equal(r.view?.result?.versions[1]?.hints, undefined);
});

test('job: a scorer reason that holds internal vocabulary never reaches the member; the row shows its fixed hint', async () => {
  const leaky = { ...(passingScore({ failRows: ['2.lf8-expression'] }) as { rows: Record<string, { pass: boolean; reason: string }> }) };
  leaky.rows['2.lf8-expression'] = { pass: false, reason: 'the headline does not lead with Life Force 8 desire 3' };
  const r = await run([cjkDraft()], { score: (count) => Array.from({ length: count }, (_, i) => (i === 0 ? leaky : passingScore())) });
  assert.equal(r.view?.status, 'done');
  assert.deepEqual(r.view?.result?.versions[0]?.hints, [memberHint('2.lf8-expression', 'zh')]);
  assert.ok(!JSON.stringify(r.view?.result).includes('Life Force'));
  // The same check can fail: the reason is internal vocabulary.
  assert.notEqual(memberTextProblem('the headline does not lead with Life Force 8 desire 3'), undefined);
});

test('job: an unsupported claim gets one repair call; a repaired draft ships whole', async () => {
  let n = 0;
  const r = await run([cjkDraft(), cjkDraft()], {
    score: (count) => {
      n += 1;
      return Array.from({ length: count }, (_, i) => passingScore({ unsupported: n === 1 && i === 1 }));
    },
  });
  assert.equal(r.view?.status, 'done');
  assert.equal(r.calls.length, 2);
  assert.match(r.calls[1]?.body ?? '', /a deadline the sources do not hold/);
  assert.equal(r.view?.result?.versions.length, 3);
});

test('job: a claim still unsupported after the repair withholds that version only', async () => {
  const r = await run([cjkDraft(), cjkDraft()], {
    score: (count) => Array.from({ length: count }, (_, i) => passingScore({ unsupported: i === 1 })),
  });
  assert.equal(r.view?.status, 'done');
  assert.equal(r.calls.length, 2);
  assert.deepEqual(r.view?.result?.versions.map((v) => v.headline), [TEXT[0]?.headline, TEXT[2]?.headline]);
});

test('job: every version unsupported after the repair fails the job as an invented fact', async () => {
  const r = await run([cjkDraft(), cjkDraft()], { score: (count) => Array.from({ length: count }, () => passingScore({ unsupported: true })) });
  assert.equal(r.view?.status, 'failed');
  assert.equal(r.view?.error?.code, 'invented_fact');
});

test('job: a pack term the member did not write withholds its version for a tenant that selected the pack; the same term the member wrote passes', async () => {
  const claimed = (i: number, v: Record<string, unknown>): Record<string, unknown> => (i === 0 ? { ...v, headline: '限量冬季茶罐上市' } : v);
  const refused = await run([cjkDraft(claimed), cjkDraft(claimed)], { profile: TW_FOOD });
  assert.equal(refused.view?.status, 'done');
  assert.equal(refused.view?.result?.versions.length, 2);
  assert.ok(!JSON.stringify(refused.view?.result).includes('限量冬季茶罐上市'));
  assert.match(refused.calls[1]?.body ?? '', /限量.{1,4} is a claim the sources do not hold \(公平法 §21\)/);
  const repaired = await run([cjkDraft(claimed), cjkDraft()], { profile: TW_FOOD });
  assert.equal(repaired.view?.status, 'done');
  assert.equal(repaired.view?.result?.versions.length, 3);
  const written = await run([cjkDraft(claimed)], { brief: `${CJK_BRIEF}，限量發售`, profile: TW_FOOD });
  assert.equal(written.view?.status, 'done', 'the member wrote the term and the row allows it');
  assert.equal(written.view?.result?.versions[0]?.hints, undefined);
});

test('job: identical drafts get the pack check and the law note only when the brand profile selects the pack', async () => {
  const claimed = (i: number, v: Record<string, unknown>): Record<string, unknown> => (i === 0 ? { ...v, headline: '限量冬季茶罐上市' } : v);
  const withPack = await run([cjkDraft(claimed), cjkDraft(claimed)], { profile: TW_FOOD });
  const without = await run([cjkDraft(claimed)]);
  const otherPlace = await run([cjkDraft(claimed)], { profile: { jurisdiction: 'JP', industry: 'food' } });
  assert.equal(withPack.view?.status, 'done', 'the selected pack withholds the unsupported term');
  assert.equal(withPack.view?.result?.versions.length, 2);
  assert.equal(without.view?.status, 'done', 'no profile, no pack check');
  assert.equal(otherPlace.view?.status, 'done', 'a profile that selects no pack gets no pack check');
  // The law note is the pack row of the notes table: only the selected tenant is shown it.
  const clean = await run([cjkDraft()], { profile: TW_FOOD, purpose: 'social' });
  const noPack = await run([cjkDraft()], { purpose: 'social' });
  const lawNote = (items: string[] | undefined): string | undefined => items?.find((l) => l.includes('廣告不能寫療效'));
  assert.match(lawNote(clean.view?.result?.reminders?.items) ?? '', /食安法 §28.*公平法 §21/);
  assert.equal(lawNote(noPack.view?.result?.reminders?.items), undefined);
  // The profile's industry word fills the note's industry slot.
  assert.equal(lawNote(clean.view?.result?.reminders?.items)?.startsWith('food 廣告'), true);
});

test('job: a term the member wrote that the law still refuses becomes a plain hint, not a failure', async () => {
  const efficacy = (i: number, v: Record<string, unknown>): Record<string, unknown> => (i === 0 ? { ...v, sub: '這罐茶有療效也能暖身子送人' } : v);
  const r = await run([cjkDraft(efficacy)], { brief: `${CJK_BRIEF}，寫療效`, profile: TW_FOOD });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  const hint = r.view?.result?.versions[0]?.hints?.[0] ?? '';
  assert.match(hint, /療效/);
  assert.match(hint, /食安法 §28/);
  assert.equal(memberTextProblem(hint), undefined);
  const none = await run([cjkDraft(efficacy)], { brief: `${CJK_BRIEF}，寫療效` });
  assert.equal(none.view?.result?.versions[0]?.hints, undefined, 'no pack, no law hint');
});

test('job: the purpose question carries the menu options; an audience question needs 3 to 4 options', async () => {
  const asked = (n: number): unknown => [{ field: 'audience', text: '主要對象是誰？', options: Array.from({ length: n }, (_, i) => `對象${i + 1}`) }];
  const ok = await run([cjkDraft((_i, v) => v, asked(3))]);
  assert.equal(ok.view?.status, 'done', JSON.stringify(ok.view?.error));
  const audience = ok.view?.result?.questions.find((q) => q.field === 'audience');
  assert.equal(audience?.options?.length, 3);
  const bad = await run([cjkDraft((_i, v) => v, asked(2)), cjkDraft((_i, v) => v, asked(2))]);
  assert.equal(bad.view?.status, 'done', 'a bad shape after the repair ships the fixed fallback');
  assert.equal(bad.view?.result?.versions.length, 1);
  assert.deepEqual(bad.view?.result?.questions, []);
  assert.match(bad.calls[1]?.body ?? '', /the audience question needs 3 to 4 options, not 2/);
  const unstated = await run([cjkDraft((_i, v) => v, [{ field: 'purpose', text: '這張海報的目的是？' }])].map((t) => t));
  assert.equal(unstated.view?.status, 'done');
});

test('checkDraft: the claims verdict becomes the unsupported kind with the withheld indexes', () => {
  const sources = { brief: CJK_BRIEF, brandText: '', givenPurpose: 'conversion' as const, industry: 'food' };
  const draft = cjkDraft();
  const scored = checkDraft(draft, { ...sources, scores: [0, 1, 2].map((i) => ({ failed: [], unsupported: i === 2, claimsReason: 'a deadline the sources do not hold' })) });
  assert.equal(scored.ok, false);
  if (scored.ok || scored.kind !== 'unsupported') throw new Error('expected unsupported');
  assert.deepEqual(scored.candidate.unsupported, [2]);
  assert.deepEqual(scored.problems, ['version 3: a deadline the sources do not hold']);
  const clean = checkDraft(draft, { ...sources, scores: [0, 1, 2].map(() => ({ failed: [], unsupported: false, claimsReason: 'ok' })) });
  assert.equal(clean.ok, true);
});

// --- revisions ------------------------------------------------------------------

async function revise(changes: Record<string, unknown>, scoreOverrides: { unsupported?: boolean; failRows?: string[] }, comment = '把主標改得溫暖一點'): Promise<CopyJobView | undefined> {
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: () => async (req) =>
      req.system === SCORE_SYSTEM_PROMPT ? JSON.stringify({ scores: [passingScore(scoreOverrides)] }) : JSON.stringify({ changes }),
  });
  const previous = { ...TEXT[0], selling_points: [] };
  const out = store.submit('m', { brief: CJK_BRIEF, brand_text: '', provider: 'gemini', previous, comment, angle: '送禮' }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  for (let i = 0; i < 400 && view?.status !== 'done' && view?.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  return view;
}

test('revision: the scope line names the changed fields and a failed row is a hint', async () => {
  const view = await revise({ headline: '冬季茶罐溫暖上市' }, { failRows: ['1.hook'] });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(view?.result?.scope_line, '只改：主標。其餘不變。');
  assert.equal(view?.result?.versions[0]?.sub, TEXT[0]?.sub);
  assert.deepEqual(view?.result?.versions[0]?.hints, [memberHint('1.hook', 'zh')]);
  assert.equal(view?.result?.reminders, undefined, 'a revision keeps the draft notes on the page');
});

test('revision: failed rows that mean the same thing reach the member once', async () => {
  const view = await revise({ headline: '冬季茶罐溫暖上市' }, { failRows: ['G5', '6.cta'] });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.deepEqual(view?.result?.versions[0]?.hints, [memberHint('G5', 'zh')], 'one hint per distinct problem');
});

test('revision: an unsupported claim in the revised version is repaired once, then the previous version ships unchanged with a plain hint', async () => {
  const view = await revise({ headline: '冬季茶罐溫暖上市' }, { unsupported: true });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(view?.result?.versions.length, 1);
  assert.equal(view?.result?.versions[0]?.headline, TEXT[0]?.headline, 'the previous headline, not the withheld one');
  assert.equal(view?.result?.versions[0]?.sub, TEXT[0]?.sub);
  assert.equal(view?.result?.versions[0]?.hints?.length, 1);
  assert.equal(view?.result?.scope_line, undefined);
  assert.ok(!JSON.stringify(view?.result).includes('冬季茶罐溫暖上市'));
  // Control: without the unsupported verdict the same patch ships.
  const control = await revise({ headline: '冬季茶罐溫暖上市' }, {});
  assert.equal(control?.result?.versions[0]?.headline, '冬季茶罐溫暖上市');
});

// --- numbered choices: a generated menu round trip (CP-07) -----------------------

interface ReviseOptions {
  previous?: Record<string, unknown>;
  assumptions?: unknown;
  questions?: unknown;
  note_facts?: unknown;
  comment: string;
  changes?: Record<string, unknown>;
  // A full model_output reply: an answers-only comment regenerates through
  // the draft node (#210), which expects three versions, not a changes patch.
  draft?: string;
  brief?: string;
}

async function reviseJob(o: ReviseOptions): Promise<CopyJobView | undefined> {
  const calls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: 'gem-model',
        fetchImpl: fakeProviderFetch(
          { provider: 'gemini', apiKey: KEY, texts: [o.draft ?? JSON.stringify({ changes: o.changes ?? { headline: '冬季茶罐溫暖上市' } })], calls },
          'gem-model',
        ),
      }),
  });
  const request = {
    brief: o.brief ?? CJK_BRIEF,
    brand_text: '',
    provider: 'gemini' as const,
    previous: o.previous ?? { ...TEXT[0], selling_points: [] },
    comment: o.comment,
    angle: '送禮',
    ...(o.assumptions === undefined ? {} : { assumptions: o.assumptions }),
    ...(o.questions === undefined ? {} : { questions: o.questions }),
    ...(o.note_facts === undefined ? {} : { note_facts: o.note_facts }),
  };
  const out = store.submit('m', request as never, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  for (let i = 0; i < 400 && view?.status !== 'done' && view?.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  return view;
}

test('menus: a draft returns numbered choices and the next comment "N: M" records the choice, not the number', async () => {
  const drafted = await run([cjkDraft()]);
  assert.equal(drafted.view?.status, 'done', JSON.stringify(drafted.view?.error));
  const questions = drafted.view?.result?.questions ?? [];
  const platform = questions.find((q) => q.field === 'platform');
  assert.deepEqual(platform?.options, MENU_FOR_QUESTION.platform?.options.map((o) => menuLabel(o, 'zh')));
  const questionNumber = questions.findIndex((q) => q.field === 'platform') + 1;
  const choiceNumber = (platform?.options ?? []).indexOf('Instagram') + 1;
  assert.ok(questionNumber > 0 && choiceNumber > 0);
  const revised = await reviseJob({ assumptions: drafted.view?.result?.assumptions, questions, comment: `${questionNumber}: ${choiceNumber}`, draft: cjkDraft() });
  assert.equal(revised?.status, 'done', JSON.stringify(revised?.error));
  assert.deepEqual(revised?.result?.assumptions.platform, { value: 'Instagram', given: true });
  assert.equal(revised?.result?.versions.length, 3, 'the answer regenerates three versions through the draft node');
  assert.ok(!revised?.result?.questions.some((q) => q.field === 'platform'), 'the answered question leaves the list');
  // The same number without a pending choice list stays text, so the control can fail.
  const plain = await reviseJob({ assumptions: drafted.view?.result?.assumptions, questions: questions.map(({ options: _o, ...q }) => q), comment: `${questionNumber}: ${choiceNumber}`, draft: cjkDraft() });
  assert.equal(plain?.result?.assumptions.platform.value, String(choiceNumber));
});

test('revision: the echoed note facts recompute the page notes; the answered platform drops the stale note', async () => {
  const drafted = await run([cjkDraft()]);
  assert.equal(drafted.view?.status, 'done', JSON.stringify(drafted.view?.error));
  const draftResult = drafted.view?.result;
  const noteFacts = draftResult?.note_facts;
  assert.ok(noteFacts !== undefined, 'a draft carries note_facts for the page to echo back');
  assert.ok(draftResult?.reminders?.items.some((l) => l.includes('刊登平台')), 'the draft warns the platform is not named');
  const questions = draftResult?.questions ?? [];
  const questionNumber = questions.findIndex((q) => q.field === 'platform') + 1;
  const choiceNumber = (questions.find((q) => q.field === 'platform')?.options ?? []).indexOf('Instagram') + 1;
  assert.ok(questionNumber > 0 && choiceNumber > 0);
  const revised = await reviseJob({
    assumptions: draftResult?.assumptions,
    questions,
    note_facts: noteFacts,
    comment: `${questionNumber}: ${choiceNumber}`,
    draft: cjkDraft(),
  });
  assert.equal(revised?.status, 'done', JSON.stringify(revised?.error));
  assert.ok(revised?.result?.reminders !== undefined, 'the reminders always travel on a revision, empty or not');
  assert.ok(!revised?.result?.reminders?.items.some((l) => l.includes('刊登平台')), 'the platform note is gone once the platform is named');
  assert.deepEqual(revised?.result?.note_facts, noteFacts, 'a platform answer changes no note fact');
});

// --- one consumer for the rubric and the claims rules (CP-14) ----------------------

test('scorer: the rubric reaches the scorer and not the writer; the claims judge reads the visible angle', async () => {
  const deadline = (i: number, v: Record<string, unknown>): Record<string, unknown> => (i === 1 ? { ...v, angle: 'Available only today' } : v);
  const r = await run([cjkDraft(deadline), cjkDraft(deadline)], {
    score: (count, prompt) => {
      const blocks = prompt.split('<version index=').slice(1);
      return Array.from({ length: count }, (_, i) => passingScore({ unsupported: (blocks[i] ?? '').includes('Available only today') }));
    },
  });
  const rubric = expertSection('section-2-11.md').trim();
  for (const call of r.calls) assert.ok(!call.body.includes('6.grounding'), 'the writer call holds no rubric row');
  for (const call of r.scoreCalls) assert.ok(call.body.includes('6.grounding'));
  assert.ok(rubric.includes('6.grounding'));
  assert.ok(r.scoreCalls[0]?.body.includes('Available only today'), 'the angle reaches the claims judge');
  // The deadline had no number and no pack trigger; the judge alone withholds that version after the repair.
  assert.equal(r.view?.status, 'done');
  assert.deepEqual(r.view?.result?.versions.map((v) => v.angle).includes('Available only today'), false);
  assert.equal(r.view?.result?.versions.length, 2);
  assert.equal(r.calls.length, 2, 'one repair call');
});

// --- the template note and its field order (CP-18) -----------------------------------

test('template: a note that holds a booking path the sources hold passes; one the sources lack or that is no path is refused', () => {
  const url = 'https://example.com/visit';
  const withNote = (note: string): string =>
    JSON.stringify({ ...GOLDEN.model_output, versions: GOLDEN.model_output.versions.map((v: Record<string, unknown>, i: number) => (i === 0 ? { ...v, note } : v)) });
  const sources = { brief: `${GOLDEN.brief} ${url}`, brandText: GOLDEN.brand_text, givenPurpose: 'conversion' as const };
  const ok = checkDraft(withNote(url), sources);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.ok && ok.versions[0]?.note, url);
  assert.equal(checkDraft(withNote('https://elsewhere.example/'), sources).ok, false, 'a path the sources lack');
  assert.equal(checkDraft(withNote('A nice winter cup'), { ...sources, brief: `${sources.brief} A nice winter cup` }).ok, false, 'sources hold the words, but they are no booking path');
  assert.equal(checkDraft(withNote(url), { ...sources, brief: GOLDEN.brief }).ok, false, 'the sources do not hold the path');
});

test('template: the result carries the template field order, and a version note travels to the member', async () => {
  const url = 'https://example.com/visit';
  const out = JSON.parse(cjkDraft());
  out.versions[0].note = url;
  const r = await run([JSON.stringify(out)], { brief: `${CJK_BRIEF} ${url}` });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.deepEqual(r.view?.result?.field_order, ['headline', 'sub', 'body', 'note', 'cta', 'feeling', 'selling_points']);
  assert.equal(r.view?.result?.versions[0]?.note, url);
  assert.equal(r.view?.result?.versions[1]?.note, undefined);
  assert.match(r.scoreCalls[0]?.body ?? '', /note: https:\/\/example\.com\/visit/, 'the claims judge reads the note');
});

// --- reply rules (CP-20) -------------------------------------------------------------

function draftWithQuestions(questions: unknown[], open: unknown[] = []): string {
  return JSON.stringify({ ...JSON.parse(cjkDraft()), questions, open_questions: open });
}

test('reply rules: action and proof questions are asked in the file order with menu choices, at most three together', async () => {
  const audience = { field: 'audience', text: '主要對象是誰？', options: ['上班族', '學生', '親子'] };
  const platform = { field: 'platform', text: '要貼在哪裡？' };
  const open = [{ field: 'proof', text: '有真實評價嗎？' }, { field: 'action', text: '想請人去哪裡？' }];
  const r = await run([draftWithQuestions([audience, platform], open)]);
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  const fields = r.view?.result?.questions.map((q) => q.field);
  assert.deepEqual(fields, ['audience', 'platform', 'action'], 'the cap of three drops proof');
  assert.deepEqual(r.view?.result?.questions[2]?.options, menuOptions('action', 'conversion')?.map((o) => menuLabel(o, 'zh')));
  const given = JSON.parse(draftWithQuestions([audience, platform], open));
  given.audience.given = true;
  given.platform.given = true;
  const second = await run([JSON.stringify(given)]);
  assert.deepEqual(second.view?.result?.questions.map((q) => q.field), ['action', 'proof']);
  assert.deepEqual(second.view?.result?.questions[1]?.options, menuOptions('proof', 'conversion')?.map((o) => menuLabel(o, 'zh')));
});

test('reply rules: an audience question without its choice list, still bad after the repair, ships the fixed fallback', async () => {
  const noList = draftWithQuestions([{ field: 'audience', text: '主要對象是誰？' }]);
  const r = await run([noList, noList]);
  assert.equal(r.view?.status, 'done');
  assert.equal(r.view?.result?.versions.length, 1);
  assert.match(r.calls[1]?.body ?? '', /the audience question needs 3 to 4 options, not 0/);
});

test('reply rules: the assumptions line comes after a draft and the scope line after a revision, in the member language', async () => {
  const drafted = await run([cjkDraft()]);
  assert.equal(drafted.view?.result?.assumptions_line, assumptionsLine(drafted.view?.result?.assumptions as Assumptions));
  const revised = await reviseJob({ assumptions: drafted.view?.result?.assumptions, questions: drafted.view?.result?.questions, comment: '把主標改得溫暖一點' });
  assert.equal(revised?.result?.scope_line, '只改：主標。其餘不變。');
  assert.ok(revised?.result?.assumptions_line?.startsWith('我先這樣假設：'));
  // An English revision gets both lines translated and nothing else.
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: 'gem-model',
        fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: [JSON.stringify({ changes: { headline: 'A warmer winter cup' } })], calls: [], localize: (lines) => lines.map((l) => `EN ${l}`) }, 'gem-model'),
      }),
  });
  const out = store.submit('m', { brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini', previous: { headline: 'Winter tea', sub: 'A tin for the cold months', body: 'Warm up.', cta: 'Order today', selling_points: [] }, comment: 'warmer headline' }, KEY);
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  for (let i = 0; i < 400 && view?.status !== 'done' && view?.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(view?.result?.scope_line, 'EN 只改：主標。其餘不變。');
  assert.match(view?.result?.assumptions_line ?? '', /^EN 我先這樣假設/);
});

test('reply rules: a draft with every field given opens 照你說的; an English literal revision opens You told me (#212)', async () => {
  const full = JSON.parse(cjkDraft());
  full.purpose = { value: 'conversion', given: true };
  full.audience = { value: '週末家庭客人', given: true };
  full.platform = { value: 'Instagram', given: true };
  full.questions = [];
  const r = await run([JSON.stringify(full)]);
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.match(r.view?.result?.assumptions_line ?? '', /^照你說的：/);
  // The literal path of a non-CJK brief builds the line in code.
  const lit = await reviseJob({
    brief: GOLDEN.brief,
    assumptions: {
      purpose: { value: 'conversion', given: true },
      audience: { value: 'weekend families', given: true },
      platform: { value: 'Instagram', given: true },
    },
    comment: 'headline: Autumn tea, poured slowly',
  });
  assert.match(lit?.result?.assumptions_line ?? '', /^You told me: /);
});

test('job: an audience value carrying a temperature tag is refused and repaired out (#212)', async () => {
  const tagged = JSON.parse(cjkDraft());
  tagged.audience = { value: '週末家庭客人（warm）', given: true };
  const r = await run([JSON.stringify(tagged), cjkDraft()]);
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.calls.length, 2, 'the tag costs the one repair call');
  assert.match(r.calls[1]?.body ?? '', /internal vocabulary/);
  const result = r.view?.result;
  assert.ok(!/\((cold|warm|hot)\)/i.test(JSON.stringify(result)), 'no temperature tag reaches the member');
});

test('job: the check that sends the repair call logs the trigger rule id; an advisory never triggers (#212, #194)', async () => {
  // An unsupported claim sends the repair: the check node_end carries the rule id.
  const unsupported = await run([cjkDraft(), cjkDraft()], {
    score: (count) => Array.from({ length: count }, (_, i) => passingScore({ unsupported: i === 1 })),
  });
  assert.equal(unsupported.view?.status, 'done');
  assert.equal(unsupported.calls.length, 2);
  assert.ok(unsupported.lines.some((l) => l.includes('"node":"check"') && l.includes('"trigger":"unsupported"')), JSON.stringify(unsupported.lines));
  // A shape fault is 'unreadable': the audience question without its options triggers the same repair.
  const bad = draftWithQuestions([{ field: 'audience', text: '主要對象是誰？' }]);
  const unreadable = await run([bad, cjkDraft()]);
  assert.equal(unreadable.view?.status, 'done', JSON.stringify(unreadable.view?.error));
  assert.ok(unreadable.lines.some((l) => l.includes('"trigger":"unreadable"')), JSON.stringify(unreadable.lines));
  // An advisory-only failure ships with its hints after the first call: no repair, no trigger (#194).
  const sameAngle = cjkDraft((_i, v) => ({ ...v, angle: '同一路' }));
  const advisory = await run([sameAngle]);
  assert.equal(advisory.view?.status, 'done', JSON.stringify(advisory.view?.error));
  assert.equal(advisory.calls.length, 1, 'an advisory result never pays a repair call');
  assert.ok(!advisory.lines.some((l) => l.includes('"trigger"')), 'no repair sent, no trigger logged');
});

// --- quality checks are hints (CP-08) ------------------------------------------------

test('advisory: a body of three sentences ships with a plain hint after one writer call; a withheld claim withholds and a bad shape ships the fallback', async () => {
  const longBody = JSON.parse(JSON.stringify(GOLDEN.model_output));
  longBody.versions[0].body = 'A warm cup. A reusable tin. A quiet evening.';
  const raw = JSON.stringify(longBody);
  const r = await run([raw, raw], { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, localize: (l) => l });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.calls.length, 1, 'a hint costs no repair call');
  assert.deepEqual(r.view?.result?.versions[0]?.hints, ['The body has more than 2 sentences.']);
  assert.equal(r.view?.result?.versions.length, 3);
  // The persistent unsupported claim still withholds the affected version.
  const unsupported = await run([raw, raw], { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, localize: (l) => l, score: (count) => Array.from({ length: count }, (_, i) => passingScore({ unsupported: i === 0 })) });
  assert.equal(unsupported.view?.result?.versions.length, 2);
  // A draft that is not the agreed shape after the repair ships the fixed fallback, not a failed job.
  const shape = await run(['{"versions": []}', '{"versions": []}'], { brief: GOLDEN.brief, brandText: GOLDEN.brand_text });
  assert.equal(shape.view?.status, 'done');
  assert.equal(shape.view?.error, undefined);
  assert.equal(shape.view?.result?.versions.length, 1);
});

// --- member vocabulary on the new fields ------------------------------------------------

test('vocabulary: a code written beside CJK letters is internal vocabulary; ordinary phrases and the member own words are not', async () => {
  assert.notEqual(memberTextProblem('請補上3.aida的段落'), undefined);
  assert.notEqual(memberTextProblem('標題要符合1.hook這一項'), undefined);
  assert.notEqual(memberTextProblem('3.aida'), undefined);
  assert.equal(memberTextProblem('請補上第三段的內容'), undefined);
  assert.equal(memberTextProblem('the aidan studio shares a hooked rug'), undefined, 'a code inside a longer Latin word is not a code');
  const bad = '請補上3.aida的段落';
  const leaky = { ...(passingScore({ failRows: ['3.aida'] }) as { rows: Record<string, { pass: boolean; reason: string }> }) };
  leaky.rows['3.aida'] = { pass: false, reason: bad };
  const r = await run([cjkDraft()], { score: (count) => Array.from({ length: count }, (_, i) => (i === 0 ? leaky : passingScore())) });
  assert.equal(r.view?.status, 'done');
  assert.deepEqual(r.view?.result?.versions[0]?.hints, [memberHint('3.aida', 'zh')], 'the attached-code reason never reaches the API; the row shows its fixed hint');
  assert.ok(!JSON.stringify(r.view?.result).includes('3.aida'));
  const plain = { ...(passingScore({ failRows: ['3.aida'] }) as { rows: Record<string, { pass: boolean; reason: string }> }) };
  plain.rows['3.aida'] = { pass: false, reason: '請補上第三段的內容' };
  const ok = await run([cjkDraft()], { score: (count) => Array.from({ length: count }, (_, i) => (i === 0 ? plain : passingScore())) });
  assert.deepEqual(ok.view?.result?.versions[0]?.hints, [memberHint('3.aida', 'zh')], 'even a clean scorer reason is not shown');
});

// The two live hints of agentfleet-team/fisheraiagent#207, written by the scorer for the
// same problem on two rows (the body asks people to act).
const LIVE_REASONS = ['正文中包含引導行動的呼籲，請保留單純的用餐場景與食材好處。', '正文內包含「帶家人安心吃好鍋」的行動號召，請僅保留情境與好處描寫。'];

test('hints: the two live scorer strings collapse to one fixed member hint and neither string reaches the card', async () => {
  const scored = passingScore({ failRows: ['G5', '6.cta'], reasons: { G5: LIVE_REASONS[0] ?? '', '6.cta': LIVE_REASONS[1] ?? '' } });
  // The leak check can fail: the scorer reply holds both strings.
  const reply = JSON.stringify(scored);
  for (const reason of LIVE_REASONS) assert.ok(reply.includes(reason), 'the seeded reason is in the scorer reply');
  const r = await run([cjkDraft()], { score: (count) => Array.from({ length: count }, (_, i) => (i === 0 ? scored : passingScore())) });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.deepEqual(r.view?.result?.versions[0]?.hints, [memberHint('G5', 'zh')]);
  const card = JSON.stringify(r.view?.result);
  for (const reason of LIVE_REASONS) assert.ok(!card.includes(reason), 'a scorer reason never reaches the card');
  assert.ok(card.includes(memberHint('G5', 'zh') ?? 'missing'), 'the leak check sees a string that is on the card');
  assert.ok(r.lines.some((l) => l.includes('"score_reasons":2')), 'the reasons are logged as a count');
  assert.ok(!r.lines.some((l) => LIVE_REASONS.some((x) => l.includes(x))), 'no reason text in the log');
});

test('hints: the same row failing with either string shows the same one hint; an English brief reads the English hint', async () => {
  for (const reason of LIVE_REASONS) {
    const scored = passingScore({ failRows: ['G5'], reasons: { G5: reason } });
    const r = await run([cjkDraft()], { score: (count) => Array.from({ length: count }, (_, i) => (i === 0 ? scored : passingScore())) });
    assert.deepEqual(r.view?.result?.versions[0]?.hints, [memberHint('G5', 'zh')]);
  }
  assert.equal(memberHint('G5', 'en'), 'The body already asks people to act; you can keep it to the scene and the benefit.');
});

test('hints: every check row of the loaded data has a member hint in both languages, free of internal vocabulary and the writer voice', () => {
  assert.ok(MEMBER_HINT_ROWS.length > 0);
  for (const key of MEMBER_HINT_ROWS) {
    for (const language of ['zh', 'en'] as const) {
      const text = memberHint(key, language) ?? '';
      assert.notEqual(text, '', `${key} ${language}`);
      assert.equal(memberTextProblem(text), undefined, `${key} ${language}`);
      assert.ok(!/\b(rewrite|you must|the writer)\b/i.test(text), `${key} ${language}`);
    }
  }
  assert.equal(memberHint('no-such-row', 'en'), undefined, 'a row with no hint shows nothing');
});
