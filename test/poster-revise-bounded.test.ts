// Bounded revision and timeout retry (agentfleet-team/fisheraiagent#203):
// the revise prompt holds only the base version, the comment, the resolved
// answers and the brand sources — never the version history — so its size
// does not grow with the session; a numbered-answers comment regenerates
// through the draft node (#210); and a provider timeout is retried
// once before the job fails with the plain line.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { draftSchema, type CopyDraft, type CopyJobRequest, type Question, type ReviseRequest } from '../src/poster/contract.js';
import { CopyJobStore, WRITER_LIMIT_MS, type CopyJobView } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { fakeProviderFetch, pointsOf, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const KEY = 'SEED-GEMINI-KEY-bounded203';
const MODEL = 'gem-model';
const PATCH = JSON.stringify({ changes: { cta: 'Tag a tea-loving friend' } });

// The five copy fields of a version — what `previous` carries on the wire. A
// model reply holds selling points as {feature, benefit} objects; a result
// version already holds the member-visible 'feature: benefit' strings.
const asDraft = (version: Record<string, unknown>): CopyDraft => {
  const { angle: _a, feeling: _f, life_forces: _l, considered: _c, headline_leads: _h, hook: _hk, formula: _fm, hints: _hi, adjust: _ad, note: _n, ...rest } = version;
  const points = version.selling_points;
  const strings = Array.isArray(points) && typeof points[0] === 'string' ? points : pointsOf(version as { selling_points: { feature: string; benefit: string }[] });
  return draftSchema.parse({ ...rest, selling_points: strings });
};

interface Rig {
  store: CopyJobStore;
  calls: FakeCall[];
  raw: string[];
}

function rig(texts: string[], over: Partial<Parameters<typeof fakeProviderFetch>[0]> = {}, writerLimitsMs?: { draft?: number; revise?: number }): Rig {
  const calls: FakeCall[] = [];
  const raw: string[] = [];
  const fetchImpl = fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts, calls, ...over }, MODEL);
  const store = new CopyJobStore({
    logSink: (l) => raw.push(l),
    ...(writerLimitsMs === undefined ? {} : { writerLimitsMs }),
    modelFactory: (provider, apiKey) => createCopyModel({ provider, apiKey, model: MODEL, fetchImpl }),
  });
  return { store, calls, raw };
}

const parsed = (r: Rig): Record<string, unknown>[] => r.raw.map((l) => JSON.parse(l) as Record<string, unknown>);

async function run(store: CopyJobStore, request: CopyJobRequest): Promise<CopyJobView> {
  const out = store.submit('m', request, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  for (let i = 0; i < 400; i += 1) {
    const view = store.get('m', out.jobId);
    if (view && (view.status === 'done' || view.status === 'failed')) return view;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('job did not finish');
}

const promptOf = (c: FakeCall): string => (JSON.parse(c.body) as { contents: { parts: { text: string }[] }[] }).contents[0]?.parts[0]?.text ?? '';
const thinkingOf = (c: FakeCall): unknown => (JSON.parse(c.body) as { generationConfig?: { thinkingConfig?: unknown } }).generationConfig?.thinkingConfig;

const PREV = asDraft(GOLDEN.model_output.versions[0]);

const reviseBody = (comment: string, over: Record<string, unknown> = {}): ReviseRequest => ({
  brief: GOLDEN.brief,
  brand_text: GOLDEN.brand_text,
  provider: 'gemini',
  previous: PREV,
  angle: 'a cozy winter evening',
  comment,
  ...over,
});

test('bounded: the revise node_end line carries the prompt, output and thought token counts', async () => {
  const r = rig([PATCH]);
  const view = await run(r.store, reviseBody('make the call to action warmer'));
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  const end = parsed(r).find((l) => l.event === 'node_end' && l.node === 'revise');
  assert.deepEqual({ p: end?.prompt_tokens, o: end?.output_tokens, t: end?.thought_tokens }, { p: 100, o: 40, t: 25 });
});

test('bounded: a 30-version session keeps the revise prompt the same size and sends no earlier comments', async () => {
  const r = rig([JSON.stringify(GOLDEN.model_output), PATCH], { measureUsage: true });
  // A fresh draft is the baseline; then thirty revisions on the version the
  // page would hold, each comment a same-length direction with its own mark.
  const draft = await run(r.store, { brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini' });
  assert.equal(draft.status, 'done', JSON.stringify(draft.error));
  const marks: string[] = [];
  let previous = PREV;
  let state: Pick<ReviseRequest, 'assumptions' | 'questions'> = {};
  for (let i = 1; i <= 30; i += 1) {
    const mark = `MARK${String(i).padStart(3, '0')}`;
    marks.push(mark);
    const job = await run(r.store, reviseBody(`${mark} make the call to action warmer`, { ...state, previous }));
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    const v = job.result?.versions[0];
    assert.ok(v);
    previous = asDraft(v as unknown as Record<string, unknown>);
    state = { assumptions: job.result?.assumptions, questions: (job.result?.questions ?? []) as Question[] };
  }
  const writer = r.calls.slice(1); // call 0 is the draft writer call
  assert.equal(writer.length, 30, 'one writer call per revision');
  const prompts = writer.map(promptOf);
  // One base version in each prompt — no version chain.
  for (const p of prompts) {
    assert.equal((p.match(/"headline"/g) ?? []).length, 1, 'more than the base version reached the prompt');
    assert.equal((p.match(/<comment>/g) ?? []).length, 1);
  }
  // The comment a revision carries is its own; no earlier comment travels.
  prompts.forEach((p, i) => {
    assert.ok(p.includes(marks[i]!), `revision ${i + 1} lost its comment`);
    for (const m of marks) assert.equal(p.includes(m), m === marks[i], `comment ${m} in revision ${i + 1}: only its own comment travels`);
  });
  // The prompt does not grow with the session: from revision 2 on the base
  // version is the patched draft, so every later prompt is the same size;
  // revision 1 differs only inside the bounded previous-draft field.
  const lens = prompts.map((p) => p.length);
  assert.equal(new Set(lens.slice(1)).size, 1, 'revise prompt grew with the session');
  assert.ok(lens[29]! <= lens[0]! + 100, 'revise prompt exceeds the base-version delta');
  const ends = parsed(r).filter((l) => l.event === 'node_end' && l.node === 'revise');
  assert.equal(ends.length, 30);
  assert.ok(ends.every((l) => typeof l.prompt_tokens === 'number' && l.prompt_tokens > 0));
  assert.equal(new Set(ends.slice(1).map((l) => l.prompt_tokens)).size, 1, 'revise prompt token count changed across the session');
});

test('answers: numbered answers alone freeze into the brief and run the draft node once', async () => {
  const r = rig([JSON.stringify(GOLDEN.model_output)]);
  const prior = {
    purpose: { value: 'social', given: false },
    audience: { value: 'parents', given: true },
    platform: { value: 'a flyer', given: false },
  };
  const questions: Question[] = [
    { field: 'purpose', text: 'What should this do?', options: ['to bring buyers', 'to share a post'] },
    { field: 'platform', text: 'Where will it run?', options: ['Instagram', 'a flyer'] },
  ];
  const view = await run(r.store, reviseBody('1: 1, 2: 2', { assumptions: prior, questions }));
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.equal(r.calls.length, 1, 'a numbered-answers comment runs the writer once');
  assert.deepEqual(thinkingOf(r.calls[0]!), { thinkingLevel: 'MEDIUM' }, 'the rewrite asks for the draft thinking level');
  const prompt = promptOf(r.calls[0]!);
  assert.ok(prompt.includes('The member already answered'), 'the answers are frozen into the brief');
  assert.ok(prompt.includes('to bring buyers') && prompt.includes('a flyer'), 'both resolved choices reached the brief');
  assert.ok(!prompt.includes('<previous_draft>'), 'the draft prompt, not the revise prompt');
  assert.deepEqual(view.result?.assumptions.purpose, { value: 'conversion', given: true });
  assert.deepEqual(view.result?.assumptions.platform, { value: 'a flyer', given: true });
  assert.equal(view.result?.versions.length, 3, 'a new round of three versions');
  assert.equal((view.result?.questions ?? []).some((q) => q.field === 'purpose' || q.field === 'platform'), false);
  assert.equal(parsed(r).some((l) => l.event === 'node_end' && l.node === 'draft'), true, 'the draft node ran');
  assert.equal(parsed(r).some((l) => l.node === 'revise'), false, 'the revise node did not run');
});

test('answers + a direction: the mixed comment runs the targeted revise with the answers resolved', async () => {
  const r = rig([PATCH]);
  const prior = {
    purpose: { value: 'social', given: false },
    audience: { value: 'parents', given: true },
    platform: { value: 'a flyer', given: false },
  };
  const questions: Question[] = [
    { field: 'purpose', text: 'What should this do?', options: ['to bring buyers', 'to share a post'] },
    { field: 'platform', text: 'Where will it run?', options: ['Instagram', 'a flyer'] },
  ];
  const view = await run(r.store, reviseBody('1: 1, 標題改短一點', { assumptions: prior, questions }));
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.equal(r.calls.length, 1, 'the mixed comment runs the revise once');
  const prompt = promptOf(r.calls[0]!);
  assert.ok(prompt.includes('<previous_draft>'), 'the revise prompt ran');
  assert.ok(prompt.includes('標題改短一點'), 'the direction tail reached the comment');
  assert.ok(prompt.includes('"given":true'), 'the assumptions block marks the resolved answer given');
  assert.deepEqual(view.result?.assumptions.purpose, { value: 'conversion', given: true });
  assert.equal(parsed(r).some((l) => l.node === 'draft'), false, 'the draft node did not run');
});

test('timeout: a timed-out revise call is retried once and the job completes', async () => {
  const r = rig([PATCH], { failWriterStatuses: [503] });
  const view = await run(r.store, reviseBody('make the call to action warmer'));
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.equal(r.calls.length, 2, 'the retry is a second provider call');
  const revise = parsed(r).filter((l) => l.node === 'revise').map((l) => [l.event, l.retry ?? 0, l.code ?? '']);
  assert.deepEqual(revise, [
    ['node_start', 0, ''],
    ['node_fail', 0, 'upstream_timeout'],
    ['node_start', 1, ''],
    ['node_end', 1, ''],
  ]);
});

test('timeout: a second timeout fails the job with the plain line, and no upstream text leaks', async () => {
  const r = rig([PATCH], { failWriterStatuses: [503, 503] });
  const view = await run(r.store, reviseBody('make the call to action warmer'));
  assert.equal(view.status, 'failed');
  assert.equal(r.calls.length, 2, 'one retry, then the job fails');
  assert.equal(view.error?.code, 'upstream_timeout');
  assert.equal(view.error?.message, 'the provider request timed out');
  // The upstream error body is a seeded value: the leak check must catch it
  // in a poisoned line before it can be trusted on the real lines.
  const poisoned = [...r.raw, `{"event":"node_fail","code":"dp7-503"}`];
  assert.equal(poisoned.some((l) => l.includes('dp7-503')), true, 'the check can fail');
  assert.equal([...r.raw, JSON.stringify(view.error)].some((l) => l.includes('dp7-503')), false, 'upstream text reached the member or the log');
});

test('timeout: a failure that is not a timeout is not retried', async () => {
  const r = rig([PATCH], { failWriterStatuses: [400] });
  const view = await run(r.store, reviseBody('make the call to action warmer'));
  assert.equal(view.status, 'failed');
  assert.equal(view.error?.code, 'upstream_rejected');
  assert.equal(r.calls.length, 1, 'a non-timeout failure made a second call');
});

test('timeout: a timed-out draft call is retried once too', async () => {
  const r = rig([JSON.stringify(GOLDEN.model_output)], { failWriterStatuses: [503] });
  const view = await run(r.store, { brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini' });
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  const draft = parsed(r).filter((l) => l.node === 'draft').map((l) => l.event);
  assert.deepEqual(draft, ['node_start', 'node_fail', 'node_start', 'node_end']);
});

// Per-attempt writer limit (#203): a hung first attempt is cut at the limit
// and retried once, so the worst case is two limits.
const DRAFT_BODY: CopyJobRequest = { brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini' };
const GOLDEN_TEXT = JSON.stringify(GOLDEN.model_output);

test('limits: the defaults are 60 s for revise and 90 s for draft', () => {
  assert.equal(WRITER_LIMIT_MS.revise, 60_000);
  assert.equal(WRITER_LIMIT_MS.draft, 90_000);
});

test('limit: a hung revise attempt is cut at the limit, logged as attempt_timeout, and the retry completes', async () => {
  const r = rig([PATCH], { hangWriterCalls: [0] }, { revise: 80 });
  const t0 = Date.now();
  const view = await run(r.store, reviseBody('make the call to action warmer'));
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.ok(Date.now() - t0 < 5000, 'the hung call ended at the limit, not the provider timeout');
  const revise = parsed(r).filter((l) => l.node === 'revise').map((l) => [l.event, l.retry ?? 0, l.code ?? '', l.limit_ms ?? 0]);
  assert.deepEqual(revise, [
    ['node_start', 0, '', 0],
    ['node_fail', 0, 'attempt_timeout', 80],
    ['node_start', 1, '', 0],
    ['node_end', 1, '', 0],
  ]);
});

test('limit: two hung revise attempts fail the job with the plain timeout line', async () => {
  const r = rig([PATCH], { hangWriterCalls: [0, 1] }, { revise: 50 });
  const view = await run(r.store, reviseBody('make the call to action warmer'));
  assert.equal(view.status, 'failed');
  assert.equal(r.calls.length, 2, 'one retry, then the job fails');
  assert.equal(view.error?.code, 'upstream_timeout');
  assert.equal(view.error?.message, 'the provider request timed out');
  assert.equal(parsed(r).filter((l) => l.code === 'attempt_timeout').length, 2);
});

test('limit: a hung draft attempt is cut at the draft limit and retried once', async () => {
  const r = rig([GOLDEN_TEXT], { hangWriterCalls: [0] }, { draft: 80, revise: 5 });
  const view = await run(r.store, DRAFT_BODY);
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  const draft = parsed(r).filter((l) => l.node === 'draft').map((l) => [l.event, l.code ?? '', l.limit_ms ?? 0]);
  assert.deepEqual(draft.slice(0, 2), [['node_start', '', 0], ['node_fail', 'attempt_timeout', 80]]);
});

test('limit: a slow call under the limit is not cut', async () => {
  const r = rig([PATCH], {}, { revise: 5000 });
  const view = await run(r.store, reviseBody('make the call to action warmer'));
  assert.equal(view.status, 'done');
  assert.equal(parsed(r).some((l) => l.code === 'attempt_timeout'), false);
  assert.equal(r.calls.length, 1);
});

test('limit: the leak check can fail, and the limit line holds only numbers and codes', async () => {
  const r = rig([PATCH], { hangWriterCalls: [0] }, { revise: 50 });
  await run(r.store, reviseBody('make the call to action warmer'));
  const seeded = [...r.raw, '{"event":"node_fail","code":"SEED-LEAK-203"}'];
  assert.equal(seeded.some((l) => l.includes('SEED-LEAK-203')), true, 'the check can fail');
  assert.equal(r.raw.some((l) => l.includes('SEED-LEAK-203') || l.includes(KEY)), false);
});
