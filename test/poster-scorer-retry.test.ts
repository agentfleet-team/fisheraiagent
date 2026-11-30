// Unreadable scorer reply (agentfleet-team/fisheraiagent#197): one retry with
// the same input, then the drafts ship with one plain line; only a readable
// 'unsupported' verdict withholds. The fake provider rejects any request the
// real API would reject.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { parseScoresOrFault } from '../src/poster/score.js';
import { fakeProviderFetch, passingScore, pointsOf, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const KEY = 'SEED-GEMINI-KEY-scorer197';
const RAW = JSON.stringify(GOLDEN.model_output);
const LINE = 'Some facts could not be checked automatically; please confirm prices, dates and claims.';

async function run(scoreText: (call: number) => string | undefined, score?: (count: number) => unknown[], more: { texts?: string[]; localize?: (lines: string[]) => string[]; brand?: string } = {}) {
  const calls: FakeCall[] = [];
  const scoreCalls: FakeCall[] = [];
  const lines: string[] = [];
  const store = new CopyJobStore({
    logSink: (l) => lines.push(l),
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: 'gem-model',
        fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: more.texts ?? [RAW], calls, scoreCalls, scoreText, ...(more.localize === undefined ? {} : { localize: more.localize }), ...(score === undefined ? {} : { score }) }, 'gem-model'),
      }),
  });
  const out = store.submit('m', { brief: GOLDEN.brief, brand_text: more.brand ?? GOLDEN.brand_text, provider: 'gemini', purpose: GOLDEN.purpose }, KEY);
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  while (view?.status !== 'done' && view?.status !== 'failed') {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  return { view, calls, scoreCalls, lines: lines.map((l) => JSON.parse(l) as Record<string, unknown>), raw: lines.join('\n') };
}

test('one unreadable scorer reply is retried once with the same input and the job completes without the line', async () => {
  const r = await run((n) => (n === 0 ? 'not json at all' : undefined));
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.scoreCalls.length, 2);
  assert.equal(r.scoreCalls[0]?.body, r.scoreCalls[1]?.body, 'the retry sends the same input');
  assert.equal(r.view?.result?.reminders?.items.includes(LINE), false);
  const fails = r.lines.filter((l) => l.event === 'node_fail');
  assert.equal(fails.length, 1);
  assert.deepEqual({ node: fails[0]?.node, code: fails[0]?.code, reason: fails[0]?.reason }, { node: 'score', code: 'bad_model_output', reason: 'not_json' });
});

test('two unreadable scorer replies ship the drafts with the plain line and no failed job', async () => {
  const r = await run(() => '{"scores": "maybe"}');
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.scoreCalls.length, 2, 'one retry, no more');
  assert.equal(r.view?.result?.versions.length, 3);
  assert.equal(r.view?.result?.reminders?.items.filter((i) => i === LINE).length, 1);
  assert.deepEqual(r.lines.filter((l) => l.event === 'node_fail').map((l) => l.reason), ['wrong_shape', 'wrong_shape']);
  assert.equal(r.lines.some((l) => l.event === 'job_failed'), false);
});

test('the log carries the class of the parse failure and no model text', async () => {
  const SEED = 'SEED-MODEL-TEXT-197';
  const r = await run(() => `${SEED} not json`);
  assert.equal(r.view?.status, 'done');
  assert.ok(r.lines.some((l) => l.reason === 'not_json'));
  // The check can fail: the seeded text is what the fake replied with.
  assert.equal(r.scoreCalls.length, 2);
  assert.equal(r.raw.includes(SEED), false);
  assert.equal(`${SEED} x`.includes(SEED), true, 'the leak check detects a seeded value');
});

test('a readable unsupported verdict still blocks; an unreadable one first and a readable one second does too', async () => {
  const unsupported = (count: number): unknown[] => Array.from({ length: count }, () => passingScore({ unsupported: true }));
  const readable = await run(() => undefined, unsupported);
  assert.equal(readable.view?.status, 'failed');
  assert.equal(readable.view?.error?.code, 'invented_fact');
  const afterRetry = await run((n) => (n === 0 ? '[]' : undefined), unsupported);
  assert.equal(afterRetry.view?.status, 'failed');
  assert.equal(afterRetry.view?.error?.code, 'invented_fact');
});

test('parseScoresOrFault names the class of each failure', () => {
  assert.equal(parseScoresOrFault('nope', 1, 'conversion'), 'not_json');
  assert.equal(parseScoresOrFault('{"scores":[]}', 1, 'conversion'), 'wrong_count');
  assert.equal(parseScoresOrFault('{"scores":[{}]}', 1, 'conversion'), 'wrong_shape');
  assert.equal(parseScoresOrFault('{"other":1}', 1, 'conversion'), 'wrong_shape');
  assert.ok(Array.isArray(parseScoresOrFault(JSON.stringify({ scores: [passingScore()] }), 1, 'conversion')));
});

test('the English unchecked line survives an unreadable translation response', async () => {
  const r = await run(() => 'not json at all', undefined, { localize: () => [] });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.view?.result?.versions.length, 3);
  assert.equal(r.view?.result?.reminders?.items.filter((i) => i === LINE).length, 1);
});

test('a repair that returns the same copy keeps the earlier unsupported verdict when its score is unreadable', async () => {
  const r = await run((n) => (n === 0 ? undefined : 'not json at all'), (count) => Array.from({ length: count }, (_, i) => passingScore({ unsupported: i === 0 })), { texts: [RAW, RAW] });
  assert.equal(r.calls.length, 2);
  assert.equal(r.scoreCalls.length, 3);
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.view?.result?.versions.length, 2);
});

test('an empty scorer reply is retried once and logged with a parse class', async () => {
  const r = await run(() => '');
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.scoreCalls.length, 2);
  assert.equal(r.scoreCalls[0]?.body, r.scoreCalls[1]?.body);
  assert.equal(r.view?.result?.versions.length, 3);
  assert.equal(r.view?.result?.reminders?.items.filter((i) => i === LINE).length, 1);
  assert.deepEqual(r.lines.filter((l) => l.event === 'node_fail' && l.node === 'score').map((l) => l.reason), ['not_json', 'not_json']);
});

test('a repair that rewords the body but keeps the same price claim stays withheld when its score is unreadable', async () => {
  const reworded = JSON.parse(RAW);
  const first = reworded.versions[0];
  assert.ok(first.body.includes('12'), 'the fixture version carries a number');
  first.body = `A tin with 12 tea bags: ${first.body}`;
  first.sub = `${first.sub}, nicely`;
  const r = await run((n) => (n === 0 ? undefined : 'not json at all'), (count) => Array.from({ length: count }, (_, i) => passingScore({ unsupported: i === 0 })), { texts: [RAW, JSON.stringify(reworded)] });
  assert.equal(r.calls.length, 2);
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  const heads = r.view?.result?.versions.map((v) => v.headline) ?? [];
  assert.equal(heads.includes(first.headline), false, 'the reworded version is withheld');
  assert.equal(r.view?.result?.versions.length, 2);
  assert.equal(r.view?.result?.reminders?.items.filter((i) => i === LINE).length, 1);
});

test('a revision with unchecked facts keeps the notice when the translation fails', async () => {
  const v = GOLDEN.model_output.versions[0];
  const { life_forces: _a, considered: _b, headline_leads: _c, hook: _d, formula: _e, selling_points: sp, angle, feeling, ...rest } = v;
  const o = GOLDEN.model_output;
  const calls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: 'gem-model',
        fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: [JSON.stringify({ changes: { headline: 'A warm tin for winter' } })], calls, scoreText: () => 'not json at all', localize: () => [] }, 'gem-model'),
      }),
  });
  const out = store.submit('m', {
    brief: GOLDEN.brief,
    brand_text: GOLDEN.brand_text,
    provider: 'gemini',
    previous: { ...rest, selling_points: pointsOf(v) },
    angle,
    feeling,
    assumptions: { purpose: o.purpose, audience: o.audience, platform: o.platform },
    questions: o.questions,
    comment: 'Punch up only the headline.',
  } as never, KEY);
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  while (view?.status !== 'done' && view?.status !== 'failed') {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.ok(view?.result?.scope_line?.includes(LINE), `scope line: ${view?.result?.scope_line}`);
  void sp;
});

// Issue #200 round 2: the carry-forward block follows the claim values the
// readable verdict named, not every number the withheld version held. The
// three oracle cases of the round-1 verdict.
const ORIGINAL_BODY = GOLDEN.model_output.versions[0].body;

async function carryBodies(original: string, repaired: string, sourceFact: string): Promise<string[]> {
  const before = JSON.parse(RAW);
  before.versions[0].body = `${original} ${ORIGINAL_BODY}`;
  const after = JSON.parse(RAW);
  after.versions[0].body = repaired;
  const r = await run(
    (n) => (n === 0 ? undefined : 'not json'),
    (count) =>
      Array.from({ length: count }, (_, i) => ({
        ...(passingScore() as Record<string, unknown>),
        claims: {
          unsupported: i === 0,
          reason: i === 0 ? `Unsupported for the winter tin: ${original} The source says: ${sourceFact}` : 'Supported',
        },
      })),
    { texts: [JSON.stringify(before), JSON.stringify(after)], brand: `${GOLDEN.brand_text} ${sourceFact}` },
  );
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.calls.length, 2);
  assert.equal(r.scoreCalls.length, 3);
  assert.equal(r.scoreCalls[1]?.body, r.scoreCalls[2]?.body);
  return r.view?.result?.versions.map((v) => v.body) ?? [];
}

test('a repair that drops an unrelated count but keeps the unsupported price stays withheld', async () => {
  const repaired = 'Pay $249 for the winter tin. It keeps smoked black tea fresh.';
  const bodies = await carryBodies('The winter tin costs $249.', repaired, 'The gift set costs $249.');
  assert.equal(bodies.includes(repaired), false);
  assert.equal(bodies.length, 2);
});

test('a repair that removes the unsupported price but keeps a supported count with the same numeral ships', async () => {
  const repaired = `Warm up with smoked black tea. ${ORIGINAL_BODY}`;
  const bodies = await carryBodies('The winter tin costs $12.', repaired, 'The gift set costs $12.');
  assert.equal(bodies.includes(repaired), true);
  assert.equal(bodies.length, 3);
});

test('a repair that drops an unrelated count but keeps the unsupported date stays withheld', async () => {
  const repaired = 'Look for the winter tin on May 24. It keeps smoked black tea fresh.';
  const bodies = await carryBodies('The winter tin launches on May 24.', repaired, 'The gift set launches on May 24.');
  assert.equal(bodies.includes(repaired), false);
  assert.equal(bodies.length, 2);
});
