// Positioning base (agentfleet-team/fisheraiagent#219, port map CP-23, section 2.34, intent rule 49):
// the brand profile's position block, the position -> purpose -> appeal -> frame order,
// the drift hint and the rank-claim proof rule.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { checkDraft, checkRevision, memberTextProblem, parseRevision } from '../src/poster/check.js';
import { brandProfileSchema, positionSchema } from '../src/poster/contract.js';
import { COPY_GUIDE_BLOCK } from '../src/poster/copyprompt.js';
import { expertSection } from '../src/poster/guide/expert.js';
import { POSITION_ROW_KEY, memberHint } from '../src/poster/guide/memberhints.js';
import { POSITION_GUIDE_LINES, positionPromptLines, RANK_TERMS_VERSION, rankClaimsIn, rejectedWordsIn } from '../src/poster/guide/position.js';
import { CopyJobStore } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { brandSourceText, buildDraftPrompt, buildRevisePrompt } from '../src/poster/prompt.js';
import { buildScorePrompt, parseScores, parseScoresOrFault, scoreVersions } from '../src/poster/score.js';
import type { VersionScore } from '../src/poster/score.js';
import { fakeProviderFetch, passingScore, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const ORIGINAL = GOLDEN.model_output.versions[0];
const SOURCES = { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, givenPurpose: GOLDEN.purpose };
const draftWith = (patch: Record<string, unknown>, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ ...GOLDEN.model_output, ...extra, versions: [{ ...ORIGINAL, ...patch }, ...GOLDEN.model_output.versions.slice(1)] });
const asVersionScore = (): VersionScore => ({ failedRows: [], reasonCount: 0, unsupported: false, claimsReason: '' });
const shippable = (r: ReturnType<typeof checkDraft>): boolean => r.ok || r.kind === 'advisory';

const POSITION = { category: 'smoked tea tin', ladder: 'one of three tea shops on our street', word: 'smoky', proof: ['voted the first tea shop on the street by Harbour News'], rejected: ['cheap'] };

test('guide file: section 2.34 is the generated copy, listed in the index with its sha, and holds the fields the engine reads', () => {
  const index = JSON.parse(readFileSync('guides/expert/index.json', 'utf8'));
  const entry = index.files['section-2-34.md'];
  assert.equal(entry.section, '2.34');
  assert.equal(entry.public, true);
  const file = readFileSync('guides/expert/section-2-34.md', 'utf8');
  assert.match(file, /generated_by: port_extract\.py/);
  const body = expertSection('section-2-34.md');
  for (const field of ['category', 'ladder position', 'the one word', 'proof', 'rejected words']) assert.ok(body.includes(`| ${field} |`), field);
});

test('contract: position is optional in every field, strict, and never required', () => {
  assert.ok(positionSchema.safeParse({}).success, 'an empty block is legal');
  assert.ok(brandProfileSchema.safeParse({}).success);
  assert.ok(brandProfileSchema.safeParse({ position: POSITION }).success);
  assert.ok(brandProfileSchema.safeParse({ position: { word: 'smoky' } }).success);
  // The seeds: each of these is refused, so the checks above can fail.
  assert.equal(positionSchema.safeParse({ word: 'smoky', rank: 1 }).success, false, 'unknown key');
  assert.equal(positionSchema.safeParse({ word: '' }).success, false, 'empty word');
  assert.equal(positionSchema.safeParse({ word: 'x'.repeat(61) }).success, false, 'word too long');
  assert.equal(positionSchema.safeParse({ proof: Array.from({ length: 7 }, () => 'p') }).success, false, 'too many proof items');
  assert.equal(positionSchema.safeParse({ rejected: [1] }).success, false, 'rejected must be text');
});

test('prompt: the position block carries the member words, the order rule is in the shared guide, and no block appears without a position', () => {
  const draft = buildDraftPrompt({ brief: 'b', brand_text: 't', brand_profile: { position: POSITION } });
  assert.match(draft, /<position>[\s\S]*the one word: smoky[\s\S]*<\/position>/);
  assert.match(draft, /rejected idea \(never claim\): cheap/);
  assert.match(draft, /POSITION lines are brand facts/);
  for (const none of [undefined, {}, { position: {} }]) {
    const p = buildDraftPrompt({ brief: 'b', brand_text: 't', ...(none === undefined ? {} : { brand_profile: none }) });
    assert.ok(!p.includes('<position>'), JSON.stringify(none));
    assert.ok(!p.includes('POSITION lines'), JSON.stringify(none));
  }
  const revise = buildRevisePrompt(
    { brief: 'b', brand_text: 't', provider: 'gemini', comment: 'c', previous: { headline: 'h', sub: 's', body: 'b', selling_points: [], cta: 'c' }, brand_profile: { position: POSITION } },
    { purpose: { value: 'conversion', given: true }, audience: { value: 'a', given: false }, platform: { value: 'p', given: false } },
  );
  assert.match(revise, /<position>/);
  assert.match(COPY_GUIDE_BLOCK, /reason in this order for every poster: the one word, then the purpose, then the appeal, then the frame, then the copy/);
  for (const line of POSITION_GUIDE_LINES) assert.ok(COPY_GUIDE_BLOCK.includes(line));
  assert.deepEqual(positionPromptLines(undefined), []);
});

test('source text: the position facts and proof count as brand facts, the rejected words do not', () => {
  const text = brandSourceText({ brand_text: 'story', brand_profile: { position: POSITION } });
  for (const part of ['smoked tea tin', 'one of three tea shops on our street', 'smoky', 'voted the first tea shop on the street by Harbour News']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('cheap'));
  assert.equal(brandSourceText({ brand_text: 'story' }), 'story');
});

test('vocabulary: the member-visible hint and the guide lines never name the method', () => {
  for (const lang of ['zh', 'en'] as const) {
    const hint = memberHint(POSITION_ROW_KEY, lang);
    assert.ok(hint !== undefined && hint.length > 10);
    assert.doesNotMatch(hint, /positioning|ladder|rung|Ries|Trout|定位/i);
  }
  assert.match(memberHint(POSITION_ROW_KEY, 'en') ?? '', /drifts from your position/);
});

test('claims check: the rank words are found by code; ordinary words are not rank claims (seeded failures prove the check can fail)', () => {
  const seeded = ['We are the first tea shop in town', 'No. 1 smoked tea', '#1 in Harbour', 'the best tea you can buy', 'the only tin you refill', '全城第一好茶', '唯一的煙燻茶', '最好的茶', 'Second-largest tea shop in town'];
  for (const text of seeded) assert.ok(rankClaimsIn(text).length > 0, `must be caught: ${text}`);
  for (const text of ['The first trial lesson is free', 'Only in March', 'your first sip', '第一次來', '最好是先預約', 'smoked black tea']) {
    assert.deepEqual(rankClaimsIn(text), [], `must pass: ${text}`);
  }
});

test('draft: an unproven rank claim withholds its version for the repair; a proof item in the position or in the brief lets it stand', () => {
  const ranked = { headline: 'The first tea shop on the street' };
  const refused = checkDraft(draftWith(ranked), SOURCES);
  assert.equal(refused.ok, false);
  assert.equal(!refused.ok && refused.kind, 'unsupported');
  assert.deepEqual(!refused.ok && refused.kind === 'unsupported' ? refused.candidate.unsupported : [], [0]);
  assert.match(!refused.ok ? refused.problems.join('\n') : '', /rank claim and no proof item holds it; state the category/);
  const judged = { scores: [asVersionScore(), asVersionScore(), asVersionScore()] };
  const withPositionProof = checkDraft(draftWith(ranked), { ...SOURCES, ...judged, brandText: `${GOLDEN.brand_text}\n${POSITION.proof[0]}`, position: POSITION });
  assert.ok(shippable(withPositionProof), JSON.stringify(withPositionProof));
  // A proof item and no verdict from the claims judge: the claim is refused.
  const unjudged = checkDraft(draftWith(ranked), { ...SOURCES, brandText: `${GOLDEN.brand_text}\n${POSITION.proof[0]}`, position: POSITION });
  assert.equal(!unjudged.ok && unjudged.kind, 'unsupported');
  // The brief's proof list backs the claim the same way.
  const briefProof = { brief: { ...GOLDEN.model_output.brief, proof: { items: ['voted the first tea shop on the street'], given: true } } };
  const own = `${GOLDEN.brand_text}\nvoted the first tea shop on the street`;
  assert.ok(shippable(checkDraft(draftWith(ranked, briefProof), { ...SOURCES, ...judged, brandText: own })));
  // The category stated plainly is not a claim.
  assert.ok(shippable(checkDraft(draftWith({ headline: 'A smoked tea tin for cold evenings' }), SOURCES)));
});

test('revision: a new rank claim needs proof; one the previous draft already made stands; a comment that asks for it is not proof', () => {
  const previous = { headline: 'A warm cup for the cold months', sub: 'Smoked black tea with orange peel', body: 'Each tin holds 12 tea bags.', selling_points: [], cta: 'Order your winter tin' };
  const revise = (headline: string, comment: string, prev = previous, position?: typeof POSITION, score?: VersionScore): ReturnType<typeof checkRevision> =>
    checkRevision(JSON.stringify({ changes: { headline } }), {
      brief: GOLDEN.brief,
      brandText: GOLDEN.brand_text,
      comment,
      previous: prev,
      assumptions: GOLDEN.model_output && { purpose: { value: 'conversion', given: true }, audience: { value: 'a', given: false }, platform: { value: 'p', given: false } },
      questions: [],
      lockedFields: new Set(),
      replacements: {},
      ...(position === undefined ? {} : { position }),
      ...(score === undefined ? {} : { score }),
    });
  const bad = revise('The first tea shop on the street', 'make it bolder');
  assert.equal(!bad.ok && bad.kind, 'invented');
  assert.ok(revise('The first tea shop on the street', 'make it bolder', undefined, { ...POSITION }, asVersionScore()).ok);
  assert.equal(revise('The first tea shop on the street', 'make it bolder', undefined, { ...POSITION }).ok, false, 'no judge verdict');
  assert.equal(revise('The first tea shop on the street', 'say we are the first tea shop on the street').ok, false, 'a request is direction, not proof');
  assert.ok(revise('The first tea shop on the street', 'shorter', { ...previous, sub: 'The first tea shop on the street' }).ok, 'the previous draft already made it');
  assert.ok(parseRevision(JSON.stringify({ changes: { headline: 'x' } })) !== undefined);
});

// A fake claims judge: a model that reads the score prompt. It rejects a prompt
// that does not hold the claim and the proof items, and answers from the meaning
// of each (claim, proof) pair it was taught.
const MEANING = new Map<string, boolean>([
  ['The first tea shop on the street|We opened the first coffee shop on the street', false],
  ['Second-largest tea shop in town|Readers named us the largest tea shop in town', false],
  ['全城唯一煙燻茶店|這是唯一一款冬季禮盒', false],
  ['Best smoked tea in town|Readers named our smoked tea best in another town', false],
  ['The first tea shop on the street|Voted the first tea shop on the street by local readers', true],
]);
const judgeModel = (proof: string) => async ({ prompt }: { prompt: string }): Promise<string> => {
  const claim = /^headline: (.*)$/m.exec(prompt)?.[1] ?? '';
  assert.match(prompt, /^rank_claim: /m, 'the judge is shown the rank claim');
  assert.ok(prompt.includes(`<proof_items>\n${proof}\n</proof_items>`), 'the judge is shown the proof items');
  const supported = MEANING.get(`${claim}|${proof}`);
  assert.notEqual(supported, undefined, `unknown pair ${claim}`);
  return JSON.stringify({ scores: [supported === true ? passingScore() : passingScore({ unsupported: true })] });
};

test('claims judge: a proof item of another rank, category or place is judged unsupported and the claim blocks; a matching proof passes', async () => {
  for (const [pair, supported] of MEANING) {
    const [headline, proof] = pair.split('|') as [string, string];
    const version = { headline, sub: 'Smoked black tea', body: 'Each tin holds 12 tea bags.', selling_points: [], cta: 'Order your winter tin' };
    const [score] = await scoreVersions(judgeModel(proof) as never, { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, purpose: GOLDEN.purpose, proof: [proof], versions: [version] });
    assert.ok(score !== undefined);
    const r = checkRevision(JSON.stringify({ changes: { headline } }), {
      brief: GOLDEN.brief,
      brandText: `${GOLDEN.brand_text}\n${proof}`,
      comment: 'shorter',
      previous: { headline: 'A warm cup', sub: 'Smoked black tea', body: 'Each tin holds 12 tea bags.', selling_points: [], cta: 'Order your winter tin' },
      assumptions: { purpose: { value: 'conversion', given: true }, audience: { value: 'a', given: false }, platform: { value: 'p', given: false } },
      questions: [],
      lockedFields: new Set(),
      replacements: {},
      position: { proof: [proof] },
      score,
    });
    assert.equal(r.ok === false && r.kind === 'unsupported', !supported, pair);
    // Seeded control: with no verdict at all the same claim is refused as invented.
    if (supported) assert.equal(checkRevision(JSON.stringify({ changes: { headline } }), { ...{ brief: GOLDEN.brief, brandText: `${GOLDEN.brand_text}\n${proof}`, comment: 'shorter', previous: { headline: 'A warm cup', sub: 's', body: 'b', selling_points: [], cta: 'c' }, assumptions: { purpose: { value: 'conversion', given: true }, audience: { value: 'a', given: false }, platform: { value: 'p', given: false } }, questions: [], lockedFields: new Set(), replacements: {}, position: { proof: [proof] } } }).ok, false);
  }
});

test('vocabulary: the method terms are refused as a label and stay ordinary words inside a sentence', () => {
  for (const label of ['Positioning', 'Ladder', '定位', '階梯']) {
    for (const field of ['angle', 'headline', 'sub', 'cta']) {
      const r = checkDraft(draftWith({ [field]: label }), SOURCES);
      assert.equal(!r.ok && r.kind, 'unreadable', `${field}: ${label}`);
    }
  }
  for (const headline of ['Positioning for chilly evenings', '重新定位你的茶櫃', '在木階梯上喝茶']) assert.ok(shippable(checkDraft(draftWith({ headline }), SOURCES)), headline);
  assert.equal(memberTextProblem('Positioning for chilly evenings'), undefined);
  assert.ok(memberTextProblem('AIDA') !== undefined);
});

test('scorer: a reply without the position row is a fault when a word was asked for, and fine when none was', () => {
  const reply = JSON.stringify({ scores: [passingScore()] });
  assert.equal(parseScoresOrFault(reply, 1, GOLDEN.purpose, true), 'wrong_shape');
  assert.ok(typeof parseScoresOrFault(reply, 1, GOLDEN.purpose, false) !== 'string');
  assert.ok(typeof parseScoresOrFault(JSON.stringify({ scores: [{ ...passingScore(), position: { pass: true } }] }), 1, GOLDEN.purpose, true) !== 'string');
});

test('rejected words: a copy field that uses one gets a plain hint, never a block', () => {
  assert.deepEqual(rejectedWordsIn('A Cheap and cheerful tin', ['cheap', 'loud']), ['cheap']);
  assert.deepEqual(rejectedWordsIn('A tin', ['cheap']), []);
  assert.deepEqual(rejectedWordsIn('A tin', undefined), []);
  const used = checkDraft(draftWith({ headline: 'A cheap tin for cold evenings' }), { ...SOURCES, position: POSITION });
  assert.equal(!used.ok && used.kind, 'advisory');
  assert.match(!used.ok ? used.problems.join('\n') : '', /the headline uses "cheap", an idea you asked us to leave out/);
  const hints = !used.ok && used.kind === 'advisory' ? (used.candidate.versions[0]?.hints ?? []) : [];
  assert.ok(hints.some((h) => /cheap/.test(h)), JSON.stringify(hints));
  assert.equal(memberTextProblem(hints.join(' ')), undefined);
  assert.ok(checkDraft(draftWith({ headline: 'A warm tin for cold evenings' }), { ...SOURCES, position: POSITION }).ok);
});

test('scorer: the one word is shown only when given; a failed answer is one advisory hint and never withholds', () => {
  const version = { headline: 'h', sub: 's', body: 'b', cta: 'c', selling_points: [] };
  assert.ok(buildScorePrompt({ brief: 'b', brandText: '', purpose: 'conversion', positionWord: 'smoky', versions: [version] }).includes('position_word: smoky'));
  assert.ok(!buildScorePrompt({ brief: 'b', brandText: '', purpose: 'conversion', versions: [version] }).includes('position_word'));
  const failed = { ...(passingScore() as Record<string, unknown>), position: { pass: false, reason: 'the word is missing' } };
  const parsed = parseScores(JSON.stringify({ scores: [failed] }), 1, 'conversion');
  assert.deepEqual(parsed?.[0]?.failedRows.filter((k) => k === POSITION_ROW_KEY), [POSITION_ROW_KEY]);
  assert.equal(parsed?.[0]?.unsupported, false);
  const passed = parseScores(JSON.stringify({ scores: [{ ...(passingScore() as Record<string, unknown>), position: { pass: true } }] }), 1, 'conversion');
  assert.deepEqual(passed?.[0]?.failedRows, []);
  // The real parser refuses a failed row with no reason and an unknown key.
  assert.equal(parseScores(JSON.stringify({ scores: [{ ...(passingScore() as Record<string, unknown>), position: { pass: false } }] }), 1, 'conversion'), undefined);
  assert.equal(parseScores(JSON.stringify({ scores: [{ ...(passingScore() as Record<string, unknown>), positioning: { pass: true } }] }), 1, 'conversion'), undefined);
});

// --- end to end through the job store --------------------------------------

const KEY = 'SEED-GEMINI-KEY-position219';
const MODEL = 'gem-model';

async function run(profile: Record<string, unknown> | undefined, scorePatch: Record<string, unknown>, texts: string[], scoreCalls: FakeCall[] = []) {
  const calls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: MODEL,
        fetchImpl: fakeProviderFetch(
          { provider: 'gemini', apiKey: KEY, texts, calls, scoreCalls, score: (count) => Array.from({ length: count }, () => ({ ...(passingScore() as Record<string, unknown>), ...scorePatch })) },
          MODEL,
        ),
      }),
  });
  const out = store.submit('m', { provider: 'gemini', brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, purpose: GOLDEN.purpose, ...(profile === undefined ? {} : { brand_profile: profile }) }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  for (let i = 0; i < 400; i += 1) {
    const view = store.get('m', out.jobId);
    if (view && (view.status === 'done' || view.status === 'failed')) return { view, calls };
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('job did not finish');
}

test('job: a position reaches the writer and the scorer; a drift answer shows one plain hint on each version and nothing is withheld', async () => {
  const scoreCalls: FakeCall[] = [];
  const { view, calls } = await run({ position: POSITION }, { position: { pass: false, reason: 'the word is missing' } }, [JSON.stringify(GOLDEN.model_output)], scoreCalls);
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.ok(calls[0]?.body.includes('the one word: smoky'), 'the writer reads the position');
  assert.ok(scoreCalls[0]?.body.includes('position_word: smoky'), 'the scorer reads the one word');
  const versions = view.result?.versions ?? [];
  assert.equal(versions.length, 3);
  for (const v of versions) assert.ok((v.hints ?? []).includes(memberHint(POSITION_ROW_KEY, 'en') ?? 'missing'), JSON.stringify(v.hints));
  assert.doesNotMatch(JSON.stringify(view.result), /positioning|ladder/i);
});

test('job: a position that is passed, empty or absent never blocks and shows no drift hint', async () => {
  const hint = memberHint(POSITION_ROW_KEY, 'en') ?? 'missing';
  for (const profile of [{ position: POSITION }, { position: {} }, undefined]) {
    const scoreCalls: FakeCall[] = [];
    const { view } = await run(profile, profile?.position?.word === undefined ? {} : { position: { pass: true } }, [JSON.stringify(GOLDEN.model_output)], scoreCalls);
    assert.equal(view.status, 'done', JSON.stringify(profile));
    for (const v of view.result?.versions ?? []) assert.ok(!(v.hints ?? []).includes(hint));
    assert.equal(scoreCalls.some((c) => c.body.includes('position_word: smoky')), profile?.position?.word !== undefined);
  }
});

test('rank words are versioned data: a term added to the data file is found by unchanged code (seeded failure proves the check can fail)', () => {
  const file = fileURLToPath(new URL('../guides/data/rank-terms.json', import.meta.url));
  const data = JSON.parse(readFileSync(file, 'utf8')) as { id: string; version: number; words: string[]; patterns: string[] };
  assert.equal(data.id, 'rank-terms');
  assert.equal(RANK_TERMS_VERSION, `rank-terms-v${data.version}`);
  assert.deepEqual(rankClaimsIn('a zzseededterm tea'), []);
  const dir = mkdtempSync(join(tmpdir(), 'rank-terms-'));
  try {
    const root = fileURLToPath(new URL('..', import.meta.url));
    // The module loads its data relative to its own path, so a disposable copy
    // of the source and guide trees reads the edited data.
    cpSync(join(root, 'src'), join(dir, 'src'), { recursive: true });
    cpSync(join(root, 'guides'), join(dir, 'guides'), { recursive: true });
    for (const d of ['formats', 'templates', 'fonts']) cpSync(join(root, d), join(dir, d), { recursive: true });
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
    writeFileSync(join(dir, 'guides', 'data', 'rank-terms.json'), JSON.stringify({ ...data, words: [...data.words, 'zzseededterm'] }));
    const probe = join(dir, 'probe.mjs');
    writeFileSync(probe, `import { rankClaimsIn } from './src/poster/guide/position.ts'; console.log(JSON.stringify(rankClaimsIn('a zzseededterm tea')));`);
    const out = spawnSync(process.execPath, ['--import', 'tsx', probe], { cwd: dir, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(out.stdout), ['zzseededterm']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('method labels: a label after a prefix or colon is refused in each member-visible field; ordinary uses pass', () => {
  const resultFor = (field: 'headline' | 'angle', text: string): string => {
    const output = structuredClone(GOLDEN.model_output);
    output.versions[0][field] = text;
    const result = checkDraft(JSON.stringify(output), SOURCES);
    return result.ok ? 'accepted' : result.kind;
  };
  const labels = ['Method: Positioning', '行銷方法：定位', '策略：定位', 'Positioning', '定位'];
  for (const field of ['headline', 'angle'] as const) {
    assert.deepEqual(labels.map((t) => resultFor(field, t)), labels.map(() => 'unreadable'));
  }
  for (const text of ['Positioning for chilly evenings', '重新定位你的茶櫃', '在木階梯上喝茶', 'Note: positioning your tea cabinet is easy']) {
    assert.ok(['accepted', 'advisory'].includes(resultFor('headline', text)), text);
  }
});
