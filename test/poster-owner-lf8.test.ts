// Owner Life Force 8 and nine learned wants (agentfleet-team/fisheraiagent#214, port map CP-22, section 2.33).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkDraft, checkRevision, memberTextProblem } from '../src/poster/check.js';
import { COPY_GUIDE_BLOCK } from '../src/poster/copyprompt.js';
import { OWNER_LEARNED_WANTS, OWNER_LF8, expertSection } from '../src/poster/guide/expert.js';
import { lifeForceAvoidProblems } from '../src/poster/guide/lfavoid.js';
import { LEARNED_WANTS, LIFE_FORCE_8 } from '../src/poster/guide/lf8.js';
import { pointsOf } from './fakes-poster.js';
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

test('vocabulary: owner zh names and the owner label are internal terms (leak check fails on a seeded name first)', () => {
  const seeded = memberTextProblem('讓大家一起 求生存 吧');
  assert.ok(seeded !== undefined, 'the seeded owner name is caught');
  for (const t of [...OWNER_NAMES, ...OWNER_WANTS]) assert.ok(INTERNAL_TERMS.includes(t.toLowerCase()), t);
  assert.ok(memberTextProblem('這是加分原力的說明') !== undefined);
});

test('avoid rule: a romance appeal with a minor in the sources blocks; the seed proves the check can fail', () => {
  const blocked = lifeForceAvoidProblems(4, '兩個人的下午茶', '親子下午茶，兒童也能一起來');
  assert.equal(blocked.block.length, 1);
  assert.deepEqual(lifeForceAvoidProblems(4, '兩個人的下午茶', '情侶下午茶').block, []);
  const job = checkDraft(draftWith({ life_forces: [4], considered: [4, 5, 7], headline_leads: 4 }), { ...SOURCES, brief: `${GOLDEN.brief} 小孩也可以一起來` });
  assert.equal(job.ok, false);
  if (!job.ok) assert.equal(job.kind, 'invented');
});

test('avoid rule: an invented rating on a social-approval lead blocks; a sourced one does not', () => {
  assert.equal(lifeForceAvoidProblems(8, '五星好評', '下午茶').block.length, 1);
  assert.deepEqual(lifeForceAvoidProblems(8, '五星好評', '店家提供五星好評截圖').block, []);
});

test('avoid rule: every other breach is a hint and no relationship in the brief hints a romance lead', () => {
  const h = lifeForceAvoidProblems(6, '全城最好的茶', '下午茶');
  assert.deepEqual(h.block, []);
  assert.equal(h.hints.length, 1);
  assert.equal(lifeForceAvoidProblems(4, '兩個人的茶', '下午茶').hints.length, 1);
  assert.deepEqual(lifeForceAvoidProblems(2, '一口就知道', '下午茶'), { block: [], hints: [] });
  assert.deepEqual(lifeForceAvoidProblems(undefined, '最好', ''), { block: [], hints: [] });
});

test('draft: a draft with a learned want passes and the number stays internal', () => {
  const r = checkDraft(draftWith({ learned_want: 6 }), SOURCES);
  if (!r.ok && r.kind !== 'advisory') assert.fail(r.problems.join('; '));
  const pass = r.ok ? r : r.kind === 'advisory' ? r.candidate : undefined;
  assert.equal(pass?.strategies[0]?.learned_want, 6);
  assert.equal(JSON.stringify(pass?.versions).includes('learned_want'), false);
  assert.equal(checkDraft(draftWith({ learned_want: 10 }), SOURCES).ok, false, 'a tenth want is refused');
});

test('revision: the avoid rule of the declared lead blocks a minor in a romance appeal and hints otherwise', () => {
  const { angle, feeling, life_forces: _l, considered: _c, headline_leads: _h, hook: _hk, formula: _fm, selling_points: _sp, ...previousRest } = ORIGINAL;
  const previous = { ...previousRest, selling_points: pointsOf(ORIGINAL) };
  const revise = (brief: string) =>
    checkRevision(JSON.stringify({ changes: { headline: 'Warm up with tea' }, life_forces: [4], considered: [4, 5, 7], headline_leads: 4 }), {
      ...SOURCES,
      brief,
      previous,
      angle,
      feeling,
      assumptions: ['purpose', 'audience', 'platform'].reduce((a, k) => ({ ...a, [k]: GOLDEN.model_output[k] }), {} as never),
      comment: 'Write a shorter headline',
      questions: GOLDEN.model_output.questions,
      lockedFields: new Set(),
      replacements: {},
    });
  const minor = revise(`${GOLDEN.brief} child friendly`);
  assert.equal(minor.ok, false);
  if (!minor.ok) assert.equal(minor.kind, 'invented');
  const plain = revise(GOLDEN.brief);
  assert.equal(plain.ok, false);
  if (!plain.ok) assert.equal(plain.kind, 'advisory');
});
