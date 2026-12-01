// Positioning procedures and the Sharp counterweight (agentfleet-team/fisheraiagent#226,
// port map CP-24, section 2.35, intent rule 49): the rules loaded as data, the
// profile fields, the balancing rule in the prompt, the claims judge scope rule,
// the rival and find-and-buy checks, the red flags and the stop condition.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkDraft, checkRevision } from '../src/poster/check.js';
import { brandProfileSchema, positionSchema } from '../src/poster/contract.js';
import { COPY_GUIDE_BLOCK } from '../src/poster/copyprompt.js';
import { expertSection } from '../src/poster/guide/expert.js';
import { MEMBER_HINT_ROWS, memberHint } from '../src/poster/guide/memberhints.js';
import { distinctiveLines, positionPromptLines, positionSourceLines, reasoningLines } from '../src/poster/guide/position.js';
import { PROCEDURES, PROCEDURE_GUIDE_LINES, parseProcedures, assetsUnused, findBuyMissing, positionAdviceKeys, procedure, rivalNamedIn, versionProcedureKeys } from '../src/poster/guide/procedures.js';
import { brandSourceText, buildDraftPrompt } from '../src/poster/prompt.js';
import { buildScorePrompt } from '../src/poster/score.js';
import { CopyJobStore } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { fakeProviderFetch, passingScore, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const ORIGINAL = GOLDEN.model_output.versions[0];
const draftWith = (patch: Record<string, unknown>): string => JSON.stringify({ ...GOLDEN.model_output, versions: [{ ...ORIGINAL, ...patch }, ...GOLDEN.model_output.versions.slice(1)] });
const SOURCES = { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, givenPurpose: GOLDEN.purpose };

const POSITION = {
  category: 'smoked tea tin',
  compared: 'supermarket tea bags',
  alternatives: ['Corner Mart', 'Big Leaf'],
  ladder: 'one of three tea shops on our street',
  word: 'smoky',
  wanted: 'yes' as const,
  delivered: 'yes' as const,
  rejected: ['cheap'],
  availability: { address: '12 Harbour Lane', hours: 'daily 10:00-18:00', order: 'order at tidewater.example' },
  distinctive: { phrase: 'steep slowly', marks: ['red kettle'] },
};

test('guide file: section 2.35 is the generated copy, listed in the index with its sha', () => {
  const entry = JSON.parse(readFileSync('guides/expert/index.json', 'utf8')).files['section-2-35.md'];
  assert.equal(entry.section, '2.35');
  assert.equal(entry.public, true);
  assert.match(readFileSync('guides/expert/section-2-35.md', 'utf8'), /generated_by: port_extract\.py/);
  assert.ok(expertSection('section-2-35.md').includes('Balancing rule:'));
});

test('rules as data: every row of the guide table is loaded with trigger, inputs, output and guard; none is listed by hand', () => {
  const body = expertSection('section-2-35.md');
  const rowsInFile = body.split('\n').filter((l) => /^\|\s*[PS]\d+\s*\|/.test(l));
  assert.equal(PROCEDURES.length, rowsInFile.length);
  assert.ok(PROCEDURES.length >= 15);
  for (const p of PROCEDURES) for (const field of [p.id, p.rule, p.trigger, p.inputs, p.output, p.guard]) assert.ok(field.length > 0, p.id);
  assert.equal(procedure('P7').trigger, 'first / only / best / No.1 wording');
  assert.throws(() => procedure('P99'));
  // Every loaded row reaches the writer, with no id.
  const lines = PROCEDURE_GUIDE_LINES.join('\n');
  for (const p of PROCEDURES) {
    assert.ok(lines.includes(p.trigger.replace(/\b[PS]\d+\b/g, '')) || lines.includes(p.trigger), `${p.id} trigger is in the prompt`);
    assert.ok(!new RegExp(`\\b${p.id}\\b`).test(lines), `${p.id} id stays out of the prompt`);
  }
  assert.doesNotMatch(PROCEDURE_GUIDE_LINES.slice(1).join('\n'), /\bSharp\b|\bP\d+\b|\bS\d+\b/);
});

test('rules as data: a row with a missing cell or a seventh cell is refused at load (seeded failure proves the loader can fail)', () => {
  assert.equal(parseProcedures('| P1 | a | b | c | d | e |').length, 1);
  assert.throws(() => parseProcedures('| P1 | a | b | c | d |'), /malformed rule row/);
  assert.throws(() => parseProcedures('| P1 | a | b | c | d | |'), /malformed rule row/);
  assert.throws(() => parseProcedures('| P1 | a | b | c | d | e | f |'), /malformed rule row/);
  assert.deepEqual(parseProcedures('| not a rule | x |'), []);
});

test('contract: the new profile fields are optional, strict and bounded (seeded failures prove the check can fail)', () => {
  assert.ok(positionSchema.safeParse({}).success);
  assert.ok(brandProfileSchema.safeParse({ position: POSITION }).success);
  assert.ok(positionSchema.safeParse({ availability: { hours: 'daily' } }).success);
  assert.equal(positionSchema.safeParse({ availability: { phone: '1' } }).success, false, 'unknown availability key');
  assert.equal(positionSchema.safeParse({ distinctive: { marks: Array.from({ length: 5 }, () => 'm') } }).success, false, 'too many marks');
  assert.equal(positionSchema.safeParse({ alternatives: Array.from({ length: 6 }, () => 'a') }).success, false, 'too many alternatives');
  assert.equal(positionSchema.safeParse({ wanted: 'maybe' }).success, false, 'a gate answer is yes or no');
  assert.equal(positionSchema.safeParse({ compared: '' }).success, false);
});

test('prompt: availability and signature items are brand facts; the rivals are reasoning only and never a source', () => {
  const text = brandSourceText({ brand_text: 'story', brand_profile: { position: POSITION } });
  for (const part of ['12 Harbour Lane', 'daily 10:00-18:00', 'order at tidewater.example', 'steep slowly', 'red kettle']) assert.ok(text.includes(part), part);
  for (const part of ['supermarket tea bags', 'Corner Mart', 'Big Leaf']) assert.ok(!text.includes(part), `${part} is not a fact to state`);
  const draft = buildDraftPrompt({ brief: 'b', brand_text: 't', brand_profile: { position: POSITION } });
  assert.match(draft, /reasoning only, never name it in the copy\): supermarket tea bags/);
  assert.match(draft, /alternative the customer names \(reasoning only, never name it in the copy\): Corner Mart/);
  assert.deepEqual(reasoningLines(undefined), []);
  assert.deepEqual(distinctiveLines({}), []);
  assert.ok(positionPromptLines(POSITION).includes('<position>'));
  // The shared guide carries the balancing rule and the five engine lines.
  for (const part of ['apply them together at the purpose stage', 'find-and-buy line', 'reuses one or two', 'keeps its scope in the same sentence', 'never names a rival']) {
    assert.ok(COPY_GUIDE_BLOCK.includes(part), part);
  }
});

test('claims judge: a rank claim must carry its scope, and a proof item alone no longer supports a bare claim', () => {
  const version = { headline: 'The best tea shop', sub: 's', body: 'b', cta: 'c', selling_points: [] };
  const prompt = buildScorePrompt({ brief: 'b', brandText: '', purpose: 'conversion', proof: ['voted the best tea shop on the street, 2024'], versions: [version] });
  assert.match(prompt, /rank_claim: the best/i);
  const system = readFileSync('src/poster/score.ts', 'utf8');
  assert.match(system, /A rank claim that states no scope is unsupported even when a proof item exists/);
});

test('contrast: a copy field that names a rival is a plain problem; a contrast through a fact passes (seeded failure proves the check can fail)', () => {
  assert.deepEqual(rivalNamedIn('Better than Corner Mart tea', POSITION), ['Corner Mart']);
  assert.deepEqual(rivalNamedIn('Better than supermarket tea bags', POSITION), ['supermarket tea bags']);
  assert.deepEqual(rivalNamedIn('A smoky tin', POSITION), []);
  assert.deepEqual(rivalNamedIn('Corner Mart', undefined), []);
  const named = checkDraft(draftWith({ sub: 'Smoked tea, unlike supermarket tea bags' }), { ...SOURCES, position: POSITION });
  assert.equal(!named.ok && named.kind, 'advisory');
  assert.match(!named.ok ? named.problems.join('\n') : '', /the sub names "supermarket tea bags", which you listed as a rival/);
  // A capitalised rival name is also an invented fact, so it never ships.
  assert.equal((checkDraft(draftWith({ sub: 'Smoked tea, unlike Corner Mart' }), { ...SOURCES, position: POSITION }) as { kind?: string }).kind, 'invented');
  const clean = checkDraft(draftWith({ sub: 'Smoked tea with orange peel, in a tin you can refill' }), { ...SOURCES, position: POSITION });
  assert.ok(clean.ok || clean.kind === 'advisory');
  assert.doesNotMatch(!clean.ok ? clean.problems.join('\n') : '', /rival/);
  // A revision that writes the rival is held to the same rule on the field it wrote.
  const previous = { headline: 'A warm cup for the cold months', sub: 'Smoked black tea', body: 'Each tin holds 12 tea bags.', selling_points: [], cta: 'Order your winter tin' };
  const revision = checkRevision(JSON.stringify({ changes: { headline: 'Better than supermarket tea bags' } }), {
    brief: GOLDEN.brief,
    brandText: `${GOLDEN.brand_text}`,
    comment: 'make it punchy',
    previous,
    assumptions: { purpose: { value: 'conversion', given: true }, audience: { value: 'a', given: false }, platform: { value: 'p', given: false } },
    questions: [],
    lockedFields: new Set<never>(),
    replacements: {},
    givenPurpose: GOLDEN.purpose,
    position: POSITION,
  });
  assert.equal(!revision.ok && revision.kind, 'advisory');
});

test('find-and-buy and signature items: advisory hints in the member language, none when the copy uses them', () => {
  assert.equal(findBuyMissing('A smoky tin for the cold', POSITION), true);
  assert.equal(findBuyMissing('Visit us at 12 Harbour Lane', POSITION), false);
  assert.equal(findBuyMissing('anything', { word: 'smoky' }), false);
  assert.equal(assetsUnused('A smoky tin', POSITION), true);
  assert.equal(assetsUnused('Steep Slowly, friends', POSITION), false);
  assert.equal(assetsUnused('A smoky tin', { distinctive: {} }), false);
  assert.deepEqual(versionProcedureKeys('A smoky tin', POSITION, 'conversion'), ['find-buy:missing', 'assets:unused']);
  assert.deepEqual(versionProcedureKeys('A smoky tin', POSITION, 'brand'), ['assets:unused'], 'a brand poster needs no find-and-buy line');
  const shown = checkDraft(draftWith({}), { ...SOURCES, position: POSITION });
  const hints = (shown.ok ? shown.versions : !shown.ok && shown.kind === 'advisory' ? shown.candidate.versions : [])[0]?.hints ?? [];
  assert.ok(hints.includes(memberHint('find-buy:missing', 'en') ?? 'x'), JSON.stringify(hints));
  assert.ok(hints.includes(memberHint('assets:unused', 'en') ?? 'x'), JSON.stringify(hints));
  const used = draftWith({ body: 'Tidewater Tea is at 12 Harbour Lane. Steep slowly. Each tin holds 12 tea bags.' });
  const ok = checkDraft(used, { ...SOURCES, position: POSITION });
  const usedHints = (ok.ok ? ok.versions : !ok.ok && ok.kind === 'advisory' ? ok.candidate.versions : [])[0]?.hints ?? [];
  assert.ok(!usedHints.includes(memberHint('find-buy:missing', 'en') ?? 'x'), JSON.stringify(usedHints));
  assert.ok(!usedHints.includes(memberHint('assets:unused', 'en') ?? 'x'), JSON.stringify(usedHints));
});

test('red flags and stop condition: advisory keys from the block, nothing without a word, nothing that blocks', () => {
  const settled = { ...POSITION, rejected: ['cheap'] };
  assert.deepEqual(positionAdviceKeys({ position: settled, audience: ['commuters'] }), []);
  assert.deepEqual(positionAdviceKeys({ position: { ladder: 'x' }, audience: [] }), [], 'no word: no advice');
  assert.deepEqual(positionAdviceKeys({ position: undefined, audience: [] }), []);
  assert.deepEqual(positionAdviceKeys({ position: { ...settled, word: 'supermarket' }, audience: ['commuters'] }), ['flag:fits-rival']);
  assert.deepEqual(positionAdviceKeys({ position: settled, audience: ['Everyone'] }), ['flag:broad-audience']);
  assert.deepEqual(positionAdviceKeys({ position: { ...settled, word: 'Quality' }, audience: ['commuters'] }), ['flag:table-stakes']);
  assert.deepEqual(positionAdviceKeys({ position: { ...settled, word: 'the best tea', proof: [] }, audience: ['commuters'] }), ['flag:rank-no-proof']);
  assert.deepEqual(positionAdviceKeys({ position: { word: 'smoky' }, audience: ['commuters'] }), ['advice:not-stable'], 'no place and no alternatives');
  assert.deepEqual(positionAdviceKeys({ position: settled, audience: [] }), ['advice:not-stable'], 'audience unknown');
  assert.deepEqual(positionAdviceKeys({ position: { ...settled, rejected: ['smoky'] }, audience: ['commuters'] }), ['advice:not-stable'], 'the word is also refused');
  // On the draft: shown as hints on every version, never withheld.
  const advised = checkDraft(draftWith({}), { ...SOURCES, position: { ...POSITION, word: 'Quality' }, audience: ['everyone'] });
  const versions = advised.ok ? advised.versions : !advised.ok && advised.kind === 'advisory' ? advised.candidate.versions : [];
  assert.equal(versions.length, 3);
  for (const v of versions) {
    assert.ok((v.hints ?? []).includes(memberHint('flag:table-stakes', 'en') ?? 'x'));
    assert.ok((v.hints ?? []).includes(memberHint('flag:broad-audience', 'en') ?? 'x'));
  }
});

test('member words: every new hint exists in both languages and names no method, rule id or Sharp', () => {
  const keys = ['find-buy:missing', 'assets:unused', 'flag:fits-rival', 'flag:broad-audience', 'flag:table-stakes', 'flag:rank-no-proof', 'advice:not-stable'];
  for (const k of keys) {
    assert.ok(MEMBER_HINT_ROWS.includes(k), k);
    for (const lang of ['zh', 'en'] as const) {
      const hint = memberHint(k, lang);
      assert.ok(hint !== undefined && hint.length > 10, `${k} ${lang}`);
      assert.doesNotMatch(hint, /positioning|ladder|rung|Sharp|定位|階梯|\bP\d+\b|\bS\d+\b/i, `${k} ${lang}`);
    }
  }
  assert.equal(memberHint('flag:nope', 'en'), undefined);
});

// --- end to end through the job store --------------------------------------

const KEY = 'SEED-GEMINI-KEY-procedures226';
const MODEL = 'gem-model';

test('job: availability and signature facts reach the writer; a position with no word gives no advice and nothing is withheld', async () => {
  const calls: FakeCall[] = [];
  const scoreCalls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: MODEL,
        fetchImpl: fakeProviderFetch(
          { provider: 'gemini', apiKey: KEY, texts: [JSON.stringify(GOLDEN.model_output)], calls, scoreCalls, score: (count) => Array.from({ length: count }, () => ({ ...(passingScore() as Record<string, unknown>), position: { pass: true } })) },
          MODEL,
        ),
      }),
  });
  const out = store.submit('m', { provider: 'gemini', brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, purpose: GOLDEN.purpose, brand_profile: { audience: [{ name: 'commuters' }], position: POSITION } }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view = store.get('m', out.jobId);
  for (let i = 0; i < 400 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  const sent = calls[0]?.body ?? '';
  assert.ok(sent.includes('address: 12 Harbour Lane'));
  assert.ok(sent.includes('signature phrase: steep slowly'));
  assert.ok(sent.includes('reasoning only'));
  assert.equal(view?.result?.versions.length, 3);
  const all = JSON.stringify(view?.result);
  assert.doesNotMatch(all, /positioning|ladder|Sharp/i);
  // No advice for this settled block; the find-and-buy hint is shown (the golden copy never states the address).
  for (const v of view?.result?.versions ?? []) assert.ok((v.hints ?? []).includes(memberHint('find-buy:missing', 'en') ?? 'x'), JSON.stringify(v.hints));
  assert.ok(!(view?.result?.versions[0]?.hints ?? []).includes(memberHint('advice:not-stable', 'en') ?? 'x'));
  assert.ok(positionSourceLines(POSITION).length > 0);
});
