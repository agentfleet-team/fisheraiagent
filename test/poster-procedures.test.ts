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
import { PROCEDURES, PROCEDURE_GUIDE_LINES, parseProcedures, assetsMisused, findBuyMissing, positionAdviceKeys, procedure, rivalNamedIn, versionProcedureKeys } from '../src/poster/guide/procedures.js';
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
  assert.equal(!named.ok && named.kind, 'unsupported', 'a named rival withholds the version');
  assert.deepEqual(!named.ok && named.kind === 'unsupported' ? named.candidate.unsupported : [], [0]);
  assert.match(!named.ok ? named.problems.join('\n') : '', /the sub names "supermarket tea bags", which the member listed as a rival/);
  // A capitalised rival name is both a rival contrast and an invented fact, so its version never ships.
  const capitalised = checkDraft(draftWith({ sub: 'Smoked tea, unlike Corner Mart' }), { ...SOURCES, position: POSITION });
  assert.equal(!capitalised.ok && capitalised.kind, 'unsupported');
  assert.deepEqual(!capitalised.ok && capitalised.kind === 'unsupported' ? capitalised.candidate.unsupported : [], [0]);
  const clean = checkDraft(draftWith({ sub: 'Smoked tea with orange peel, in a tin you can refill' }), { ...SOURCES, position: POSITION });
  assert.ok(clean.ok || clean.kind === 'advisory' || clean.kind === 'required');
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
  assert.equal(!revision.ok && revision.kind, 'unsupported');
});

test('find-and-buy and signature items: advisory hints in the member language, none when the copy uses them', () => {
  assert.equal(findBuyMissing('A smoky tin for the cold', POSITION), true);
  assert.equal(findBuyMissing('Visit us at 12 Harbour Lane', POSITION), false);
  assert.equal(findBuyMissing('anything', { word: 'smoky' }), false);
  assert.equal(assetsMisused('A smoky tin', POSITION), true);
  assert.equal(assetsMisused('Steep Slowly, friends', POSITION), false);
  assert.equal(assetsMisused('A smoky tin', { distinctive: {} }), false);
  const three = { distinctive: { phrase: 'steep slowly', marks: ['red kettle', 'blue sign'] } };
  assert.equal(assetsMisused('steep slowly by the red kettle', three), false, 'two assets');
  assert.equal(assetsMisused('steep slowly by the red kettle and blue sign', three), true, 'three assets are too many');
  assert.deepEqual(versionProcedureKeys('A smoky tin', POSITION), ['find-buy:missing', 'assets:unused']);
  assert.deepEqual(versionProcedureKeys('A smoky tin', { ...POSITION, distinctive: {} }), ['find-buy:missing'], 'every purpose, brand included, needs the line');
  const shown = checkDraft(draftWith({}), { ...SOURCES, position: POSITION });
  const hints = (shown.ok ? shown.versions : !shown.ok && (shown.kind === 'advisory' || shown.kind === 'required') ? shown.candidate.versions : [])[0]?.hints ?? [];
  assert.ok(hints.includes(memberHint('find-buy:missing', 'en') ?? 'x'), JSON.stringify(hints));
  assert.ok(hints.includes(memberHint('assets:unused', 'en') ?? 'x'), JSON.stringify(hints));
  const used = draftWith({ body: 'Tidewater Tea is at 12 Harbour Lane. Steep slowly. Each tin holds 12 tea bags.' });
  const ok = checkDraft(used, { ...SOURCES, position: POSITION });
  const usedHints = (ok.ok ? ok.versions : !ok.ok && (ok.kind === 'advisory' || ok.kind === 'required') ? ok.candidate.versions : [])[0]?.hints ?? [];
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
  const named = { word: 'smoky', alternatives: ['Corner Mart', 'Big Leaf', 'Quiet Cup'] };
  assert.deepEqual(positionAdviceKeys({ position: named, audience: ['commuters'] }), ['advice:not-stable'], 'alternatives without a place are not a settled place');
  assert.deepEqual(positionAdviceKeys({ position: { ...named, ladder: 'one of three tea shops on our street' }, audience: ['commuters'] }), [], 'the same input with a place passes');
  assert.deepEqual(positionAdviceKeys({ position: settled, audience: [] }), ['advice:not-stable'], 'audience unknown');
  assert.deepEqual(positionAdviceKeys({ position: { ...settled, rejected: ['smoky'] }, audience: ['commuters'] }), ['advice:not-stable'], 'the word is also refused');
  // On the draft: shown as hints on every version, never withheld.
  const advised = checkDraft(draftWith({}), { ...SOURCES, position: { ...POSITION, word: 'Quality' }, audience: ['everyone'] });
  const versions = advised.ok ? advised.versions : !advised.ok && (advised.kind === 'advisory' || advised.kind === 'required') ? advised.candidate.versions : [];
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

// --- round 2: required S1/S2, the P8 block, the label rule ------------------------

const A_PROFILE = { audience: [{ name: 'commuters' }], position: { word: 'smoky', ladder: 'one of three tea shops on our street', alternatives: ['corner mart', 'big leaf', 'quiet cup'], availability: { address: '12 Harbour Lane' }, distinctive: { phrase: 'steep slowly', marks: ['red kettle', 'blue sign'] } } };
const withVersions = (patches: Record<string, unknown>[]): string =>
  JSON.stringify({ ...GOLDEN.model_output, versions: GOLDEN.model_output.versions.map((v: Record<string, unknown>, i: number) => ({ ...v, ...(patches[i] ?? {}) })) });
const GOOD = [
  { sub: 'Smoked tea at 12 Harbour Lane, steep slowly' },
  { sub: 'Steep slowly by the red kettle' },
  { sub: 'Steep slowly, red kettle on the counter' },
];

async function runJob(texts: string[], profile: Record<string, unknown>, purpose: string = GOLDEN.purpose, brandText: string = GOLDEN.brand_text) {
  const calls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: MODEL,
        fetchImpl: fakeProviderFetch(
          { provider: 'gemini', apiKey: KEY, texts, calls, score: (count) => Array.from({ length: count }, () => ({ ...(passingScore() as Record<string, unknown>), position: { pass: true } })) },
          MODEL,
        ),
      }),
  });
  const out = store.submit('m', { provider: 'gemini', brief: GOLDEN.brief, brand_text: brandText, purpose, brand_profile: profile }, KEY);
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view = store.get('m', out.jobId);
  for (let i = 0; i < 400 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  return { view, calls: calls.filter((c) => c.body.includes('<brief>')) };
}

test('S1/S2: a draft that misses them gets one targeted repair; a compliant repair ships clean; a miss after it ships with the plain hint', async () => {
  for (const purpose of ['conversion', 'brand']) {
    const fixed = await runJob([withVersions([]), withVersions(GOOD)], A_PROFILE, purpose);
    assert.equal(fixed.view?.status, 'done');
    assert.equal(fixed.calls.length, 2, `${purpose}: one repair`);
    assert.ok(fixed.calls[1]?.body.includes('find-and-buy line'), 'the repair names the miss');
    const text = (fixed.view?.result?.versions ?? []).map((v) => JSON.stringify(v));
    assert.ok(text.some((t) => t.includes('12 Harbour Lane')), 'one version carries the address');
    for (const t of text) assert.ok(/steep slowly/i.test(t), 'every version reuses an asset');
    assert.ok(!(fixed.view?.result?.versions ?? []).some((v) => (v.hints ?? []).includes(memberHint('find-buy:missing', 'en') ?? 'x')));
  }
  const stuck = await runJob([withVersions([])], A_PROFILE);
  assert.equal(stuck.view?.status, 'done', 'never blocks delivery');
  assert.equal(stuck.calls.length, 2);
  for (const v of stuck.view?.result?.versions ?? []) {
    assert.ok((v.hints ?? []).includes(memberHint('find-buy:missing', 'en') ?? 'x'));
    assert.ok((v.hints ?? []).includes(memberHint('assets:unused', 'en') ?? 'x'));
  }
  // Three assets in one version is also a miss.
  const many = await runJob([withVersions([{ sub: 'Steep slowly, red kettle, blue sign at 12 Harbour Lane' }, GOOD[1] ?? {}, GOOD[2] ?? {}]), withVersions(GOOD)], A_PROFILE);
  assert.equal(many.calls.length, 2);
  assert.ok(many.calls[1]?.body.includes('never more than two'));
});

test('S1/S2: no data is no repair; colours and logo alone reach the writer and ask for nothing from the copy', async () => {
  const none = await runJob([withVersions([])], { audience: [{ name: 'commuters' }], position: { word: 'smoky', ladder: 'one of three tea shops on our street' } });
  assert.equal(none.calls.length, 1);
  const colours = await runJob([withVersions([])], { audience: [{ name: 'commuters' }], colours: ['#a1b2c3'] });
  assert.equal(colours.calls.length, 1);
  assert.ok(colours.calls[0]?.body.includes('#a1b2c3'));
  assert.ok(!JSON.stringify(colours.view?.result).includes('assets:unused'));
});

test('P8: a version that names a listed rival is repaired once, then withheld; a fact-based contrast about the usual choice passes', async () => {
  const rival = [{ sub: 'Smoked tea, unlike corner mart' }];
  const fixed = await runJob([withVersions(rival), withVersions([{ sub: 'Smoked tea with orange peel, not a supermarket tea bag' }, GOOD[1] ?? {}, GOOD[2] ?? {}])], A_PROFILE);
  assert.equal(fixed.calls.length, 2);
  assert.doesNotMatch(JSON.stringify(fixed.view?.result), /corner mart/i);
  assert.equal(fixed.view?.result?.versions.length, 3);
  const stuck = await runJob([withVersions(rival)], A_PROFILE);
  assert.equal(stuck.calls.length, 2);
  assert.equal(stuck.view?.status, 'done');
  assert.equal(stuck.view?.result?.versions.length, 2, 'the version that names the rival is withheld');
  assert.doesNotMatch(JSON.stringify(stuck.view?.result), /corner mart/i);
  for (const field of [{ angle: 'Better than corner mart' }, { feeling: 'Calm, unlike big leaf' }, { headline: 'quiet cup cannot match this' }]) {
    const hit = checkDraft(withVersions([field]), { ...SOURCES, position: A_PROFILE.position });
    assert.equal(!hit.ok && hit.kind, 'unsupported', JSON.stringify(field));
    assert.deepEqual(!hit.ok && hit.kind === 'unsupported' ? hit.candidate.unsupported : [], [0]);
  }
  const clean = checkDraft(withVersions([{ sub: 'Smoked tea with orange peel, not a supermarket tea bag' }]), { ...SOURCES, position: A_PROFILE.position });
  assert.ok(clean.ok || clean.kind !== 'unsupported', 'a contrast through the usual choice stays');
});

test('P8: a newly written contrast in a revision that names a rival is withheld; an unchanged field stays', () => {
  const previous = { headline: 'The tin they will refill', sub: 'Smoked tea, unlike corner mart', body: 'A tin of smoked black tea.', cta: 'Order today', selling_points: [] };
  const base = { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, comment: 'contrast it', previous, assumptions: GOLDEN.model_output.assumptions ?? { purpose: { value: 'conversion', given: true }, audience: { value: 'commuters', given: false }, platform: { value: 'poster', given: false } }, lockedFields: new Set<string>(), questions: [], replacements: {}, givenPurpose: GOLDEN.purpose, position: A_PROFILE.position };
  const named = checkRevision(JSON.stringify({ changes: { sub: 'Smoked tea that big leaf cannot match' } }), base);
  assert.equal(!named.ok && named.kind, 'unsupported');
  const factual = checkRevision(JSON.stringify({ changes: { sub: 'Smoked tea, unlike a supermarket tea bag' } }), base);
  assert.notEqual(!factual.ok && factual.kind, 'unsupported');
});

test('label rule: procedure labels are refused in every member-visible field; ordinary words and the member\'s own words pass', async () => {
  for (const patch of [{ angle: 'Sharp' }, { angle: 'Method: Sharp' }, { sub: 'Ladder' }, { angle: 'Two-step contrast' }, { angle: 'P13' }, { feeling: 'S1 calm' }, { cta: 'Role stance' }]) {
    const r = checkDraft(withVersions([patch]), SOURCES);
    assert.equal(!r.ok && r.kind, 'unreadable', JSON.stringify(patch));
  }
  for (const ordinary of [{ sub: 'Sharp tea with orange peel' }, { sub: 'Smoked tea with a sharp orange note' }, { sub: 'Climb a ladder to a warm cup' }]) {
    const ok = checkDraft(withVersions([ordinary]), SOURCES);
    assert.ok(ok.ok || ok.kind !== 'unreadable', `ordinary use passes: ${JSON.stringify(ordinary)}`);
  }
  const repaired = await runJob([withVersions([{ angle: 'P13' }]), withVersions([])], A_PROFILE);
  assert.equal(repaired.view?.status, 'done');
  assert.doesNotMatch(JSON.stringify(repaired.view?.result), /sharp|\bP13\b|ladder/i);
  const stuck = await runJob([withVersions([{ angle: 'Two-step contrast' }])], A_PROFILE);
  assert.equal(stuck.view?.status, 'done', 'a refused label ships the fixed fallback, not a failed job');
  assert.doesNotMatch(JSON.stringify(stuck.view?.result), /two-step contrast/i, 'a label never reaches the member');
  const clean = checkDraft(withVersions([]), SOURCES);
  assert.ok(clean.ok || clean.kind !== 'unreadable', 'control: a clean draft passes');
  const own = checkDraft(withVersions([{ sub: 'Sharp tea with orange peel' }]), { ...SOURCES, brief: `${GOLDEN.brief} Our tea is called Sharp.` });
  assert.ok(own.ok || own.kind !== 'unreadable', 'the member\'s own word stays');
  const rev = checkRevision(JSON.stringify({ changes: { sub: 'Ladder' }, angle: 'Two-step contrast' }), { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, comment: 'x', previous: { headline: 'A', sub: 'B', body: 'C', cta: 'D', selling_points: [] }, assumptions: { purpose: { value: 'conversion', given: true }, audience: { value: 'x', given: false }, platform: { value: 'y', given: false } }, lockedFields: new Set<string>(), questions: [], replacements: {}, givenPurpose: GOLDEN.purpose });
  assert.equal(!rev.ok && rev.kind, 'unreadable');
});

test('P8 in a revision: a rival named in a revised selling point is withheld', () => {
  const previous = { headline: 'A winter tin', sub: 'Smoked black tea', body: 'The tin keeps the tea fresh.', cta: 'Order your winter tin', selling_points: [] };
  const base = { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, comment: 'more vivid', previous, assumptions: GOLDEN.model_output.assumptions ?? { purpose: { value: 'conversion', given: true }, audience: { value: 'commuters', given: false }, platform: { value: 'poster', given: false } }, lockedFields: new Set<string>(), questions: [], replacements: {}, givenPurpose: GOLDEN.purpose, position: A_PROFILE.position };
  const point = (benefit: string) => JSON.stringify({ changes: { selling_points: [{ feature: 'reusable tin', benefit, source: 'BRAND', quote: 'pack it in a reusable tin' }] } });
  const named = checkRevision(point('less waste than corner mart'), base);
  assert.equal(!named.ok && named.kind, 'unsupported');
  const factual = checkRevision(point('less waste than a paper bag'), base);
  assert.notEqual(!factual.ok && factual.kind, 'unsupported', 'control: a factual contrast stays');
});

test('S1: the find-and-buy line is counted over the versions that ship', () => {
  const position = { ...A_PROFILE.position, availability: { address: '12 Harbour Lane' } };
  const src = { ...SOURCES, brief: `${SOURCES.brief} Shop at 12 Harbour Lane.`, position };
  const r = checkDraft(withVersions([{ sub: 'Unlike corner mart, find us at 12 Harbour Lane' }]), src);
  assert.equal(!r.ok && r.kind, 'unsupported');
  assert.ok(!r.ok && r.problems.some((p) => p.includes('no version carries a find-and-buy line')), 'the repair asks for the line in a version that can ship');
  const carried = checkDraft(withVersions([{ sub: 'Unlike corner mart, find us at 12 Harbour Lane' }, { sub: 'Find us at 12 Harbour Lane' }]), src);
  assert.ok(!carried.ok && !carried.problems.some((p) => p.includes('no version carries a find-and-buy line')), 'control: a shipping version holds the line');
});
