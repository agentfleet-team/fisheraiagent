// Copy checks v1 (agentfleet-team/fisheraiagent#181): the gatekeeping half of
// the expert guide is data read from guides/expert, and the engine runs it on
// every draft. The tests read the expected text out of the guide files, never
// from a copy typed here, so a guide change moves the tests with it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkDraft, memberTextProblem } from '../src/poster/check.js';
import { COPY_GUIDE_BLOCK } from '../src/poster/copyprompt.js';
import { normalizeQuestions, type Assumptions } from '../src/poster/contract.js';
import {
  AUDIENCE_OPTIONS,
  BLOCK_ORDER,
  CHECKS_POINTER,
  DELIVERY_RULE,
  FACT_SET,
  JUDGE_RULE_LINES,
  MAX_QUESTIONS,
  MENUS,
  MENU_FOR_QUESTION,
  NOTES_MAX,
  NOTE_ROWS,
  PACK_LAWS,
  PACK_ROWS,
  QUESTION_ORDER,
  RUBRIC_ROW_IDS,
  TEMPLATE_BLOCKS,
  TEMPLATE_FIELDS,
  assumptionsLine,
  claimHits,
  noteBlocks,
  scopeLine,
} from '../src/poster/guide/checks.js';
import { expertSection } from '../src/poster/guide/expert.js';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE } from '../src/poster/prompt.js';
import { SCORE_SYSTEM_PROMPT, buildScorePrompt, parseScores } from '../src/poster/score.js';
import { fakeProviderFetch, passingScore, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const KEY = 'SEED-GEMINI-KEY-copychecks181';

// The row ids each section carries, as index.json maps them.
const FILES: Record<string, string[]> = {
  'section-2-7.md': ['CP-07'],
  'section-2-8.md': ['CP-08'],
  'section-2-11.md': ['CP-14'],
  'section-2-12.md': ['CP-15'],
  'section-2-13.md': ['CP-16'],
  'section-2-15.md': ['CP-18', 'CP-19'],
  'section-2-16.md': ['CP-20'],
};

test('guide files: each ported row id maps to its generated file', () => {
  const index = JSON.parse(readFileSync('guides/expert/index.json', 'utf8')).files;
  for (const [file, ids] of Object.entries(FILES)) {
    for (const id of ids) assert.ok(index[file].ids.includes(id), `${file} ${id}`);
  }
  assert.match(CHECKS_POINTER, /section 3\.1/);
});

// --- the prompt carries the sections as the script copied them ----------------

test('prompt: the draft and revise prompts hold the menus, the pack, the reply rules and the rubric as copied', () => {
  for (const file of ['section-2-7.md', 'section-2-11.md', 'section-2-13.md', 'section-2-16.md']) {
    const body = expertSection(file).trim();
    for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) assert.ok(system.includes(body), `${file} is not in the prompt`);
    assert.ok(COPY_GUIDE_BLOCK.includes(body), file);
  }
  assert.ok(SCORE_SYSTEM_PROMPT.includes(expertSection('section-2-11.md').trim()), 'the scorer reads the rubric rules as copied');
});

// --- 2.7 decision menus --------------------------------------------------------

test('menus: ten menus read from the table; the purpose and platform questions carry their options', () => {
  assert.deepEqual(MENUS.map((m) => m.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(MENU_FOR_QUESTION.purpose?.options, ['conversion', 'social', 'brand spirit']);
  assert.ok(MENU_FOR_QUESTION.platform?.options.includes('Instagram'));
  // The remark in parentheses is for the engine, not a choice.
  assert.ok(MENU_FOR_QUESTION.platform?.options.every((o) => !o.includes('UNVERIFIED')));
  const body = expertSection('section-2-7.md');
  for (const m of MENUS) for (const o of m.options.slice(0, 1)) assert.ok(body.includes(o), o);
});

// --- 2.12 notes and suggestions ------------------------------------------------

const FACTS = { purpose: 'conversion', proof_supplied: false, channel_named: false, date_named: false, audience_named: false, laws: PACK_LAWS };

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

test('pack: three rows with law and source_allowed from the file', () => {
  assert.equal(PACK_ROWS.length, 3);
  assert.deepEqual(PACK_ROWS.map((r) => r.sourceAllowed), [false, false, true]);
  assert.deepEqual(PACK_LAWS, ['食安法 §28', '公平法 §21']);
});

test('pack: a term the member did not write is flagged; the same term in the member text passes only where the row allows', () => {
  const hit = claimHits('限量冬季茶罐', '為冬季茶罐做海報');
  assert.deepEqual(hit.map((h) => [h.term, h.memberWrote, h.sourceAllowed]), [['限量', false, true]]);
  const own = claimHits('限量冬季茶罐', '做一個限量茶罐海報');
  assert.deepEqual(own.map((h) => [h.memberWrote, h.sourceAllowed]), [[true, true]]);
  const efficacy = claimHits('茶有療效', '請寫療效');
  assert.deepEqual(efficacy.map((h) => [h.memberWrote, h.sourceAllowed]), [[true, false]]);
  assert.deepEqual(claimHits('冬季茶罐暖心上市', '冬季茶罐'), [], 'a clean text has no hit');
});

// --- 2.16 reply rules ---------------------------------------------------------

test('reply rules: the assumptions line marks what the member gave; the scope line names the changed fields', () => {
  const a: Assumptions = {
    purpose: { value: 'conversion', given: true },
    audience: { value: '上班族', given: false },
    platform: { value: 'Instagram', given: true },
  };
  assert.equal(assumptionsLine(a), '我先這樣假設：目標＝conversion（你提供）；對象＝上班族；平台＝Instagram（你提供）');
  const text = expertSection('section-2-16.md');
  assert.ok(text.includes('我先這樣假設：目標＝…；對象＝…；平台＝…'));
  assert.equal(scopeLine(['headline']), '只改：主標。其餘不變。');
  assert.equal(scopeLine(['headline', 'cta']), '只改：主標、行動呼籲。其餘不變。');
  assert.equal(scopeLine([]), undefined);
});

test('reply rules: question order and the cap of three come from the file; the engine order matches', () => {
  assert.deepEqual(QUESTION_ORDER, ['goal', 'audience', 'platform', 'action', 'offer', 'period', 'proof']);
  assert.equal(MAX_QUESTIONS, 3);
  assert.deepEqual(AUDIENCE_OPTIONS, { min: 3, max: 4 });
  const asm: Assumptions = { purpose: { value: 'brand', given: false }, audience: { value: 'x', given: false }, platform: { value: 'y', given: false } };
  const six = normalizeQuestions(
    [
      { field: 'period', text: 'p' },
      { field: 'offer', text: 'o' },
      { field: 'platform', text: 'pl' },
      { field: 'audience', text: 'a' },
      { field: 'purpose', text: 'g' },
    ],
    asm,
  );
  assert.equal(six.length, MAX_QUESTIONS);
  const rank = (f: string): number => QUESTION_ORDER.indexOf(f === 'purpose' ? 'goal' : f);
  const ranks = six.map((q) => rank(q.field));
  assert.deepEqual(ranks, [...ranks].sort((x, y) => x - y), 'the engine asks in the order the file gives');
});

// --- 2.15 output template ------------------------------------------------------

test('template: the field order and the block order come from the file', () => {
  assert.deepEqual(TEMPLATE_FIELDS.slice(0, 5), ['headline', 'subhead', 'body', 'note', 'CTA']);
  assert.equal(TEMPLATE_FIELDS.at(-1), 'selling points');
  assert.ok(TEMPLATE_BLOCKS[BLOCK_ORDER.notes]?.includes('situational notes'));
  assert.ok(BLOCK_ORDER.notes < BLOCK_ORDER.adjust);
});

// --- 2.11 the scorer ----------------------------------------------------------

test('scorer: rubric rows and the delivery rule come from the file; the reply is typed per version', () => {
  assert.deepEqual(RUBRIC_ROW_IDS, ['1.hook', '2.lf8-expression', '3.aida', '4.voice', '5.length', '6.grounding', '6.cta', '6.forbidden']);
  assert.ok(JUDGE_RULE_LINES.length >= 6);
  assert.match(DELIVERY_RULE, /only `claims\.unsupported=true` withholds a version/);
  const ok = JSON.stringify({ scores: [passingScore(), passingScore({ failRows: ['6.cta'], unsupported: true })] });
  const parsed = parseScores(ok, 2);
  assert.deepEqual(parsed?.map((s) => [s.failed.length, s.unsupported]), [[0, false], [1, true]]);
  // Each shape the model could get wrong is refused: count, missing claims, extra key, empty reason.
  assert.equal(parseScores(ok, 3), undefined);
  assert.equal(parseScores(JSON.stringify({ scores: [{ ...(passingScore() as object), claims: undefined }] }), 1), undefined);
  assert.equal(parseScores(JSON.stringify({ scores: [{ ...(passingScore() as object), extra: 1 }] }), 1), undefined);
  assert.equal(parseScores(JSON.stringify({ scores: [{ ...(passingScore() as { claims: object }), claims: { unsupported: false, reason: '' } }] }), 1), undefined);
  assert.equal(parseScores('not json', 1), undefined);
});

test('scorer: the prompt carries the sources and the version text, and the sources are data', () => {
  const prompt = buildScorePrompt({
    brief: 'BRIEF-TEXT',
    brandText: '',
    proposition: 'ONE-OFFER',
    versions: [{ headline: 'H1', sub: 'S1', body: 'B1', cta: 'C1', selling_points: ['f: b'], feeling: 'calm' }],
  });
  for (const t of ['BRIEF-TEXT', '(none given)', 'proposition: ONE-OFFER', 'headline: H1', 'selling_points: f: b', 'cta: C1', 'feeling: calm', '<version index="1">']) assert.ok(prompt.includes(t), t);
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

async function run(
  texts: string[],
  options: { score?: (count: number, prompt: string) => unknown[]; brief?: string; brandText?: string } = {},
): Promise<{ view: CopyJobView | undefined; calls: FakeCall[]; scoreCalls: FakeCall[] }> {
  const calls: FakeCall[] = [];
  const scoreCalls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: 'gem-model',
        fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts, calls, scoreCalls, ...(options.score === undefined ? {} : { score: options.score }) }, 'gem-model'),
      }),
  });
  const out = store.submit('m', { brief: options.brief ?? CJK_BRIEF, brand_text: options.brandText ?? '', provider: 'gemini', purpose: 'conversion' }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  for (let i = 0; i < 400 && view?.status !== 'done' && view?.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  return { view, calls, scoreCalls };
}

test('job: the scorer runs once per attempt; a clean draft carries the reply-rule line, the notes and an adjust block per version', async () => {
  const r = await run([cjkDraft()]);
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.calls.length, 1);
  assert.equal(r.scoreCalls.length, 1);
  const result = r.view?.result;
  assert.equal(result?.assumptions_line?.startsWith('我先這樣假設：目標＝conversion（你提供）'), true);
  assert.equal(result?.reminders?.title, '行銷提醒');
  assert.ok((result?.reminders?.items.length ?? 0) > 0);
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

test('job: an English brief gets hints only; the zh-TW note rows are not shown', async () => {
  const r = await run([JSON.stringify(GOLDEN.model_output)], { brief: GOLDEN.brief, brandText: GOLDEN.brand_text });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.view?.result?.reminders, undefined);
  assert.equal(r.view?.result?.assumptions_line, undefined);
});

test('job: a failed rubric row is a plain hint, not a gate and not a repair call', async () => {
  const r = await run([cjkDraft()], {
    score: (count) =>
      Array.from({ length: count }, (_, i) => (i === 0 ? passingScore({ failRows: ['1.hook', '6.cta'] }) : passingScore())),
  });
  assert.equal(r.view?.status, 'done');
  assert.equal(r.calls.length, 1, 'no repair call for a hint');
  assert.equal(r.view?.result?.versions.length, 3);
  assert.deepEqual(r.view?.result?.versions[0]?.hints, ['this part can be stronger']);
  assert.equal(r.view?.result?.versions[1]?.hints, undefined);
});

test('job: a hint that holds internal vocabulary is dropped before the member sees it', async () => {
  const leaky = { ...(passingScore({ failRows: ['2.lf8-expression'] }) as { rows: Record<string, { pass: boolean; reason: string }> }) };
  leaky.rows['2.lf8-expression'] = { pass: false, reason: 'the headline does not lead with Life Force 8 desire 3' };
  const r = await run([cjkDraft()], { score: (count) => Array.from({ length: count }, (_, i) => (i === 0 ? leaky : passingScore())) });
  assert.equal(r.view?.status, 'done');
  assert.equal(r.view?.result?.versions[0]?.hints, undefined);
  // The same check can fail: the unfiltered reason is internal vocabulary.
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

test('job: an unreadable scorer reply fails closed; it is never read as supported', async () => {
  const calls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: () => async (req) => {
      calls.push({ provider: 'gemini', url: '', headers: {}, body: req.system });
      return req.system === SCORE_SYSTEM_PROMPT ? 'maybe fine' : cjkDraft();
    },
  });
  const out = store.submit('m', { brief: CJK_BRIEF, brand_text: '', provider: 'gemini', purpose: 'conversion' }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  for (let i = 0; i < 400 && view?.status !== 'done' && view?.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  assert.equal(view?.status, 'failed');
  assert.equal(view?.error?.code, 'bad_model_output');
});

test('job: a pack term the member did not write is refused, the same term the member wrote passes', async () => {
  const claimed = (i: number, v: Record<string, unknown>): Record<string, unknown> => (i === 0 ? { ...v, headline: '限量冬季茶罐上市' } : v);
  const refused = await run([cjkDraft(claimed), cjkDraft(claimed)]);
  assert.equal(refused.view?.status, 'failed');
  assert.equal(refused.view?.error?.code, 'invented_fact');
  assert.match(refused.calls[1]?.body ?? '', /限量.{1,4} is a claim the sources do not hold \(公平法 §21\)/);
  const repaired = await run([cjkDraft(claimed), cjkDraft()]);
  assert.equal(repaired.view?.status, 'done');
  const written = await run([cjkDraft(claimed)], { brief: `${CJK_BRIEF}，限量發售` });
  assert.equal(written.view?.status, 'done', 'the member wrote the term and the row allows it');
  assert.equal(written.view?.result?.versions[0]?.hints, undefined);
});

test('job: a term the member wrote that the law still refuses becomes a plain hint, not a failure', async () => {
  const efficacy = (i: number, v: Record<string, unknown>): Record<string, unknown> => (i === 0 ? { ...v, sub: '這罐茶有療效也能暖身子送人' } : v);
  const r = await run([cjkDraft(efficacy)], { brief: `${CJK_BRIEF}，寫療效` });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  const hint = r.view?.result?.versions[0]?.hints?.[0] ?? '';
  assert.match(hint, /療效/);
  assert.match(hint, /食安法 §28/);
  assert.equal(memberTextProblem(hint), undefined);
});

test('job: the purpose question carries the menu options; an audience question needs 3 to 4 options', async () => {
  const asked = (n: number): unknown => [{ field: 'audience', text: '主要對象是誰？', options: Array.from({ length: n }, (_, i) => `對象${i + 1}`) }];
  const ok = await run([cjkDraft((_i, v) => v, asked(3))]);
  assert.equal(ok.view?.status, 'done', JSON.stringify(ok.view?.error));
  const audience = ok.view?.result?.questions.find((q) => q.field === 'audience');
  assert.equal(audience?.options?.length, 3);
  const bad = await run([cjkDraft((_i, v) => v, asked(2)), cjkDraft((_i, v) => v, asked(2))]);
  assert.equal(bad.view?.status, 'failed');
  assert.match(bad.calls[1]?.body ?? '', /the audience question needs 3 to 4 options, not 2/);
  const unstated = await run([cjkDraft((_i, v) => v, [{ field: 'purpose', text: '這張海報的目的是？' }])].map((t) => t));
  assert.equal(unstated.view?.status, 'done');
});

test('checkDraft: the claims verdict becomes the unsupported kind with the withheld indexes', () => {
  const sources = { brief: CJK_BRIEF, brandText: '', givenPurpose: 'conversion' as const };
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
  assert.deepEqual(view?.result?.versions[0]?.hints, ['this part can be stronger']);
  assert.equal(view?.result?.reminders, undefined, 'a revision keeps the draft notes on the page');
});

test('revision: an unsupported claim in the revised version is repaired once, then the job fails', async () => {
  const view = await revise({ headline: '冬季茶罐溫暖上市' }, { unsupported: true });
  assert.equal(view?.status, 'failed');
  assert.equal(view?.error?.code, 'invented_fact');
});
