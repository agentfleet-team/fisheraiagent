// Copy job speed (agentfleet-team/fisheraiagent#193): per-node durations in the
// log, the headline judge and the scorer running together, and the step a
// running job reports. The fake provider rejects any request the real API
// would reject; the delay wrapper only waits, it never changes a request.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { JUDGE_SYSTEM_PROMPT } from '../src/poster/judge.js';
import { LOCALIZE_SYSTEM_PROMPT } from '../src/poster/localize.js';
import { createCopyModel } from '../src/poster/models.js';
import { SCORE_SYSTEM_PROMPT } from '../src/poster/score.js';
import { fakeProviderFetch, passingScore, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const KEY = 'SEED-GEMINI-KEY-speed193';
const RAW = JSON.stringify(GOLDEN.model_output);

type Kind = 'draft' | 'judge' | 'score' | 'localize';
const kindOf = (init: RequestInit | undefined): Kind => {
  const body = JSON.parse(String(init?.body ?? '{}')) as { systemInstruction?: { parts?: { text?: string }[] } };
  const system = body.systemInstruction?.parts?.[0]?.text;
  return system === JUDGE_SYSTEM_PROMPT ? 'judge' : system === SCORE_SYSTEM_PROMPT ? 'score' : system === LOCALIZE_SYSTEM_PROMPT ? 'localize' : 'draft';
};

async function run(opts: { delay: Record<Kind, number>; score?: (count: number) => unknown[]; texts?: string[] }) {
  const calls: FakeCall[] = [];
  const lines: string[] = [];
  const spans: { kind: Kind; start: number; end: number }[] = [];
  const inner = fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: opts.texts ?? [RAW], calls, ...(opts.score === undefined ? {} : { score: opts.score }) }, 'gem-model');
  const slow: typeof fetch = async (input, init) => {
    const kind = kindOf(init);
    const start = Date.now();
    await new Promise((r) => setTimeout(r, opts.delay[kind]));
    const res = await inner(input, init);
    spans.push({ kind, start, end: Date.now() });
    return res;
  };
  const store = new CopyJobStore({
    logSink: (l) => lines.push(l),
    modelFactory: (provider, apiKey) => createCopyModel({ provider, apiKey, model: 'gem-model', fetchImpl: slow }),
  });
  const out = store.submit('m', { brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini', purpose: GOLDEN.purpose }, KEY);
  if (out.kind !== 'accepted') throw new Error('not accepted');
  const steps: string[] = [];
  let view: CopyJobView | undefined;
  while (view?.status !== 'done' && view?.status !== 'failed') {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
    if (view?.step !== undefined && steps[steps.length - 1] !== view.step) steps.push(view.step);
  }
  // The translation is late side text (#233): the job is already done when it
  // runs. These timings still drain it so the node duration is measured.
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  let doneLocalize = false;
  for (let i = 0; i < 200; i += 1) {
    doneLocalize = lines.some((l) => {
      const line = JSON.parse(l) as Record<string, unknown>;
      return line.node === 'localize' && (line.event === 'node_end' || line.event === 'node_fail');
    });
    if (doneLocalize) break;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.ok(doneLocalize, 'the late translation did not reach a terminal node event');
  return { view, calls, lines: lines.map((l) => JSON.parse(l) as Record<string, unknown>), spans, steps };
}

// POSTER_CPU_SLOWDOWN (the same knob the web spec reads) stretches the fake
// latencies, so the same assertions run against slower calls. Bounds below
// are lower bounds or structure only: a loaded machine can make a call longer,
// never shorter, so none of them depends on how the calls are ordered in time.
const SLOWDOWN = Number(process.env.POSTER_CPU_SLOWDOWN ?? '1');
const BASE_DELAY: Record<Kind, number> = { draft: 60, judge: 30, score: 90, localize: 30 };
const DELAY: Record<Kind, number> = { draft: BASE_DELAY.draft * SLOWDOWN, judge: BASE_DELAY.judge * SLOWDOWN, score: BASE_DELAY.score * SLOWDOWN, localize: BASE_DELAY.localize * SLOWDOWN };

test('speed: the headline judge and the scorer overlap, so the check takes as long as the slower call', async () => {
  const r = await run({ delay: DELAY });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  const judge = r.spans.find((s) => s.kind === 'judge');
  const score = r.spans.find((s) => s.kind === 'score');
  assert.ok(judge && score);
  assert.ok(score.start < judge.end && judge.start < score.end, 'the two calls ran at the same time');
  assert.equal(r.view?.result?.versions.length, 3);
});

test('speed: every node end line carries whole milliseconds, and the check line spans both of its calls', async () => {
  const r = await run({ delay: DELAY });
  const ends = r.lines.filter((l) => l.event === 'node_end' && l.job_id !== undefined);
  // Structure only: the judge and the scorer run together, so their end lines may arrive in either order.
  assert.deepEqual(ends.map((l) => String(l.node)).sort(), ['check', 'draft', 'judge', 'localize', 'score']);
  for (const l of ends) assert.ok(Number.isInteger(l.ms) && (l.ms as number) >= 0, `${String(l.node)} has ms`);
  const ms = (node: string): number => Number(ends.find((l) => l.node === node)?.ms);
  assert.ok(ms('draft') >= DELAY.draft - 5);
  assert.ok(ms('judge') >= DELAY.judge - 5);
  assert.ok(ms('score') >= DELAY.score - 5);
  // The check node is timed around both calls, so it is at least as long as each one.
  assert.ok(ms('check') >= Math.max(ms('judge'), ms('score')), 'the check spans its judge and scorer calls');
  // The field holds a number only; a value that is not a whole number is dropped.
  assert.ok(r.lines.every((l) => l.ms === undefined || Number.isInteger(l.ms)));
});

test('speed: a failed call logs its node_fail with the milliseconds it took', async () => {
  const calls: FakeCall[] = [];
  const lines: string[] = [];
  const store = new CopyJobStore({
    logSink: (l) => lines.push(l),
    modelFactory: (provider, apiKey) =>
      createCopyModel({ provider, apiKey, model: 'gem-model', fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: 'SEED-OTHER-KEY', texts: [RAW], calls }, 'gem-model') }),
  });
  const out = store.submit('m', { brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini', purpose: GOLDEN.purpose }, KEY);
  if (out.kind !== 'accepted') throw new Error('not accepted');
  for (let i = 0; i < 200 && store.get('m', out.jobId)?.status !== 'failed'; i += 1) await new Promise((r) => setTimeout(r, 5));
  const fail = lines.map((l) => JSON.parse(l) as Record<string, unknown>).find((l) => l.event === 'node_fail');
  assert.equal(fail?.node, 'draft');
  assert.ok(Number.isInteger(fail?.ms));
});

test('speed: a running job reports what it is doing, in the order of the work, and a finished job reports none', async () => {
  const r = await run({ delay: DELAY });
  assert.deepEqual(r.steps, ['writing', 'checking']);
  assert.equal(r.view?.step, undefined);
  const repaired = JSON.parse(RAW);
  repaired.versions[0].body = 'A warm cup. A reusable tin. A quiet evening.';
  const again = await run({ delay: DELAY, texts: [JSON.stringify(repaired), RAW] });
  assert.equal(again.calls.length, 1, 'quality-only draft skips repair');
  assert.deepEqual(again.steps, ['writing', 'checking']);
  const bad = await run({ delay: DELAY, texts: ['not json', RAW] });
  assert.deepEqual(bad.steps, ['writing', 'improving', 'checking']);
});

test('speed: failed scorer rows are hints and cost no repair call; an unsupported claim still does and is still withheld', async () => {
  const hints = await run({ delay: { draft: 1, judge: 1, score: 1, localize: 1 }, score: (count) => Array.from({ length: count }, () => passingScore({ failRows: ['3.aida'] })) });
  assert.equal(hints.view?.status, 'done');
  assert.equal(hints.calls.length, 1, 'the writer was called once');
  assert.equal(hints.view?.result?.versions.length, 3);
  const claim = await run({ delay: { draft: 1, judge: 1, score: 1, localize: 1 }, score: (count) => Array.from({ length: count }, (_, i) => passingScore({ unsupported: i === 0 })) });
  assert.equal(claim.calls.length, 2, 'one repair call for the claim');
  assert.equal(claim.view?.result?.versions.length, 2, 'the unsupported version stays withheld');
});

test('speed: the page words every step in English and Chinese, with no step code on screen', () => {
  const app = readFileSync('web-poster/app.js', 'utf8');
  for (const key of ['stepWriting', 'stepChecking', 'stepImproving', 'stepTranslating']) {
    assert.equal(app.split(`      ${key}: `).length - 1, 2, `${key} has an English and a Chinese line`);
  }
  const lines = app.split('\n').filter((l) => /^ {6}step(Writing|Checking|Improving|Translating): /.test(l));
  for (const l of lines) assert.doesNotMatch(l, /writing|checking|improving|translating/, `no code word in: ${l}`);
});
