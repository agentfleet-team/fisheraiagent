// Owner Life Force 8 and nine learned wants (agentfleet-team/fisheraiagent#214, port map CP-22, section 2.33).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkDraft, checkRevision, memberTextProblem, parseRevision } from '../src/poster/check.js';
import { COPY_GUIDE_BLOCK } from '../src/poster/copyprompt.js';
import { OWNER_LEARNED_WANTS, OWNER_LF8, expertSection } from '../src/poster/guide/expert.js';
import { AVOID_ROW_KEY, memberHint } from '../src/poster/guide/memberhints.js';
import { buildScorePrompt, parseScores } from '../src/poster/score.js';
import { LEARNED_WANTS, LIFE_FORCE_8 } from '../src/poster/guide/lf8.js';
import { passingScore, pointsOf } from './fakes-poster.js';
import { INTERNAL_TERMS } from '../src/poster/vocabulary.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const ORIGINAL = GOLDEN.model_output.versions[0];
const SOURCES = { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, givenPurpose: GOLDEN.purpose };
const draftWith = (patch: Record<string, unknown>): string =>
  JSON.stringify({ ...GOLDEN.model_output, versions: [{ ...ORIGINAL, ...patch }, ...GOLDEN.model_output.versions.slice(1)] });

const OWNER_NAMES = ['求生存', '享受美食', '免於恐懼', '追求性伴侶', '追求舒適生活', '炫耀、優越感', '照顧所愛的人', '獲得社會認同'];
const OWNER_WANTS = ['獲取信息', '滿足好奇心', '保持整潔', '追求效率', '需求便捷', '可靠度/品質', '美與風格', '賺到錢', '物美價廉商品'];

test('loader: section 2.33 gives the owner names, cues, patterns and avoid rules in the owner order', () => {
  assert.deepEqual(OWNER_LF8.map((r) => r.owner_name), OWNER_NAMES);
  assert.deepEqual(OWNER_LEARNED_WANTS.map((r) => r.owner_name), OWNER_WANTS);
  for (const r of OWNER_LF8) for (const v of [r.core_desire, r.brief_cue, r.headline_pattern, r.avoid_rule]) assert.ok(v.length > 3, `${r.id}`);
  for (const r of OWNER_LEARNED_WANTS) for (const v of [r.want, r.brief_cue, r.how_to_add]) assert.ok(v.length > 3, r.owner_name);
  assert.deepEqual(OWNER_LEARNED_WANTS[0]?.pairs_with, [3, 6]);
  assert.ok(expertSection('section-2-33.md').includes('| 4 | 追求性伴侶 |'));
});

test('lf8 data: each row carries its owner detail and every learned want is OWNER confirmed', () => {
  assert.deepEqual(LIFE_FORCE_8.map((f) => f.owner.owner_name), OWNER_NAMES);
  assert.deepEqual(LEARNED_WANTS.map((w) => w.owner.owner_name), OWNER_WANTS);
  for (const w of LEARNED_WANTS) assert.equal(w.confidence, 'OWNER');
  for (const f of LIFE_FORCE_8) assert.equal(f.confidence, 'HIGH');
});

test('prompt: the guide holds the owner table and the one-learned-want rule', () => {
  for (const name of [...OWNER_NAMES, ...OWNER_WANTS]) assert.ok(COPY_GUIDE_BLOCK.includes(name), name);
  assert.match(COPY_GUIDE_BLOCK, /at most one/);
  assert.match(COPY_GUIDE_BLOCK, /"learned_want"/);
});

const shippable = (r: ReturnType<typeof checkDraft>): boolean => r.ok || r.kind === 'advisory';

test('vocabulary: the owner names are ordinary phrases and stay allowed as plain words', () => {
  for (const name of [...OWNER_NAMES, ...OWNER_WANTS]) {
    assert.ok(!INTERNAL_TERMS.includes(name.toLowerCase()), name);
    assert.equal(memberTextProblem(`想${name}就從這裡開始`), undefined, name);
  }
  assert.ok(shippable(checkDraft(draftWith({ headline: '想求生存就從這裡開始' }), SOURCES)));
});

test('vocabulary: a group label or a numbered label is refused, beside CJK text and in the brief too (the seed proves the check can fail)', () => {
  const labels = ['生命原力一：求生存', '加分原力', '八大原力', '第3原力', '第 3 項原力', '原力3', '原力', 'Life Force 8', 'LF-3', 'LF3'];
  for (const l of labels) assert.ok(memberTextProblem(`選這杯${l}現在`) !== undefined, l);
  for (const l of ['加分原力', '第3原力', '生命原力一：求生存']) {
    const echoed = checkDraft(draftWith({ headline: l }), { ...SOURCES, brief: `${GOLDEN.brief} ${l}` });
    assert.equal(shippable(echoed), false, `echoed from the brief: ${l}`);
    assert.equal(shippable(checkDraft(draftWith({ angle: l }), { ...SOURCES, brief: `${GOLDEN.brief} Pack of 3` })), false, `angle: ${l}`);
  }
  assert.ok(shippable(checkDraft(draftWith({ headline: 'Pack of 3' }), { ...SOURCES, brief: `${GOLDEN.brief} Pack of 3` })), 'a grounded number stays');
  const label = memberTextProblem('生命原力');
  assert.ok(label !== undefined, 'the seeded label is caught');
});

test('vocabulary: a label that names an owner phrase is refused (label: phrase)', () => {
  assert.ok(memberTextProblem('Life Force: 享受美食') !== undefined);
});

test('avoid rule: the scorer reads the lead appeal and its avoid rule; a failed answer is one advisory hint, never a block', () => {
  const lead = OWNER_LF8.find((r) => r.id === 8);
  const prompt = buildScorePrompt({ brief: 'b', brandText: '', purpose: 'conversion', versions: [{ headline: 'h', sub: 's', body: 'b', cta: 'c', selling_points: [], life_forces: [8, 5] }] });
  assert.ok(prompt.includes(`avoid_rule: ${lead?.avoid_rule}`));
  assert.ok(!buildScorePrompt({ brief: 'b', brandText: '', purpose: 'conversion', versions: [{ headline: 'h', sub: 's', body: 'b', cta: 'c', selling_points: [] }] }).includes('avoid_rule'));
  const score = { ...(passingScore() as Record<string, unknown>), avoid: { pass: false, reason: 'the copy claims reviews the sources lack' } };
  const parsed = parseScores(JSON.stringify({ scores: [score] }), 1, 'conversion');
  assert.deepEqual(parsed?.[0]?.failedRows.filter((k) => k === AVOID_ROW_KEY), [AVOID_ROW_KEY]);
  assert.equal(parsed?.[0]?.unsupported, false);
  assert.ok(memberHint(AVOID_ROW_KEY, 'en') !== undefined && memberHint(AVOID_ROW_KEY, 'zh') !== undefined);
  assert.ok(parseScores(JSON.stringify({ scores: [passingScore()] }), 1, 'conversion') !== undefined, 'the answer is optional');
  const job = checkDraft(draftWith({ life_forces: [8], considered: [8, 5, 7], headline_leads: 8 }), { ...SOURCES, scores: parsed ?? [] });
  assert.ok(shippable(job));
  const hints = job.ok ? job.versions[0]?.hints : job.kind === 'advisory' ? job.candidate.versions[0]?.hints : undefined;
  assert.ok(hints?.includes(memberHint(AVOID_ROW_KEY, 'en') ?? '?'), 'the member reads the fixed hint');
  assert.equal(memberTextProblem(memberHint(AVOID_ROW_KEY, 'en') ?? ''), undefined);
});

test('claims: a five-star claim against a one-star source is blocked by the claims judge; keyword text no longer blocks', () => {
  const brief = `${GOLDEN.brief} 一星好評`;
  const draft = draftWith({ headline: '五星好評', life_forces: [8], considered: [8, 5, 7], headline_leads: 8 });
  const versions = GOLDEN.model_output.versions.length;
  const flagged = Array.from({ length: versions }, () => ({ failedRows: [], reasonCount: 1, unsupported: true, claimsReason: '五星好評 is not in the sources' }));
  const blocked = checkDraft(draft, { ...SOURCES, brief, scores: flagged });
  assert.equal(blocked.ok, false);
  const withheld = !blocked.ok && 'candidate' in blocked ? blocked.candidate.unsupported : [];
  assert.deepEqual(withheld, Array.from({ length: versions }, (_, k) => k), 'every flagged version is withheld by the claims verdict');
  const clean = Array.from({ length: versions }, () => ({ failedRows: [], reasonCount: 0, unsupported: false, claimsReason: '' }));
  assert.ok(shippable(checkDraft(draftWith({ headline: 'Read reviews before you book', life_forces: [8], considered: [8, 5, 7], headline_leads: 8 }), { ...SOURCES, scores: clean })), 'an instruction to read reviews is not a fabricated fact');
  assert.ok(shippable(checkDraft(draftWith({ body: 'A romantic tea for couples and children.', life_forces: [2, 4], considered: [2, 4, 7], headline_leads: 2 }), { ...SOURCES, scores: clean })), 'no keyword gate any more');
});

test('draft: a draft with a learned want passes and the number stays internal', () => {
  const r = checkDraft(draftWith({ learned_want: 6 }), SOURCES);
  if (!r.ok && r.kind !== 'advisory') assert.fail(r.problems.join('; '));
  const pass = r.ok ? r : r.kind === 'advisory' ? r.candidate : undefined;
  assert.equal(pass?.strategies[0]?.learned_want, 6);
  assert.equal(JSON.stringify(pass?.versions).includes('learned_want'), false);
  assert.equal(checkDraft(draftWith({ learned_want: 10 }), SOURCES).ok, false, 'a tenth want is refused');
});

test('revision: the one internal learned_want is accepted by the revision parser and stays out of the version', () => {
  const changes = { headline: 'Warm tea' };
  assert.ok(parseRevision(JSON.stringify({ changes })));
  assert.equal(parseRevision(JSON.stringify({ changes, learned_want: 6 }))?.learned_want, 6);
  assert.equal(parseRevision(JSON.stringify({ changes, learned_want: [1, 2] })), undefined, 'two wants are refused');
  assert.equal(parseRevision(JSON.stringify({ changes, learned_want: 10 })), undefined);
  const { angle, feeling, life_forces: _l, considered: _c, headline_leads: _h, hook: _hk, formula: _fm, selling_points: _sp, ...previousRest } = ORIGINAL;
  const previous = { ...previousRest, selling_points: pointsOf(ORIGINAL) };
  const r = checkRevision(JSON.stringify({ changes: { headline: 'Warm up with tea' }, learned_want: 6 }), {
    ...SOURCES,
    previous,
    angle,
    feeling,
    assumptions: ['purpose', 'audience', 'platform'].reduce((a, k) => ({ ...a, [k]: GOLDEN.model_output[k] }), {} as never),
    comment: 'Write a shorter headline',
    questions: GOLDEN.model_output.questions,
    lockedFields: new Set(),
    replacements: {},
  });
  const pass = r.ok ? r : r.kind === 'advisory' ? r.candidate : undefined;
  assert.ok(pass, 'a revision with learned_want is accepted');
  assert.equal(pass?.strategies[0]?.learned_want, 6);
  assert.equal(JSON.stringify(pass?.versions).includes('learned_want'), false);
});
