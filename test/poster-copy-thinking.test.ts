// Thinking level per copy node and token counts in the log
// (agentfleet-team/fisheraiagent#193). Gemini field: generationConfig.thinkingConfig.thinkingLevel
// (https://ai.google.dev/api/generate-content); levels per model: https://ai.google.dev/gemini-api/docs/thinking.
// The fake provider refuses a thinking shape the real API refuses.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { logLine } from '../src/poster/log.js';
import { createCopyModel } from '../src/poster/models.js';
import { JUDGE_SYSTEM_PROMPT } from '../src/poster/judge.js';
import { LOCALIZE_SYSTEM_PROMPT } from '../src/poster/localize.js';
import { parseScoresOrFault, SCORE_SYSTEM_PROMPT } from '../src/poster/score.js';
import { fakeProviderFetch, passingScore, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const KEY = 'SEED-GEMINI-KEY-thinking193';
const RAW = JSON.stringify(GOLDEN.model_output);
const URL_ = 'https://generativelanguage.googleapis.com/v1beta/models/gem-model:generateContent';

interface Wire {
  system: string;
  config: { responseMimeType?: string; thinkingConfig?: Record<string, unknown> };
}
const wire = (c: FakeCall): Wire => {
  const body = JSON.parse(c.body) as { systemInstruction: { parts: { text: string }[] }; generationConfig: Wire['config'] };
  return { system: body.systemInstruction.parts[0]?.text ?? '', config: body.generationConfig };
};

async function runJob() {
  const calls: FakeCall[] = [];
  const judgeCalls: FakeCall[] = [];
  const scoreCalls: FakeCall[] = [];
  const localizeCalls: FakeCall[] = [];
  const lines: string[] = [];
  const fetchImpl = fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: [RAW], calls, judgeCalls, scoreCalls, localizeCalls }, 'gem-model');
  const store = new CopyJobStore({
    logSink: (l) => lines.push(l),
    modelFactory: (provider, apiKey) => createCopyModel({ provider, apiKey, model: 'gem-model', fetchImpl }),
  });
  const out = store.submit('m', { brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini', purpose: GOLDEN.purpose }, KEY);
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  while (view?.status !== 'done' && view?.status !== 'failed') {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  return { view, calls, judgeCalls, scoreCalls, localizeCalls, lines: lines.map((l) => JSON.parse(l) as Record<string, unknown>), raw: lines };
}

test('thinking: the writer asks for medium, the judge, scorer and translation for low, by the documented field', async () => {
  const r = await runJob();
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.calls.length > 0 && r.judgeCalls.length > 0 && r.scoreCalls.length > 0 && r.localizeCalls.length > 0, true);
  const level = (c: FakeCall): unknown => wire(c).config.thinkingConfig;
  for (const c of r.calls) assert.deepEqual(level(c), { thinkingLevel: 'MEDIUM' });
  for (const c of [...r.judgeCalls, ...r.scoreCalls, ...r.localizeCalls]) assert.deepEqual(level(c), { thinkingLevel: 'LOW' });
  assert.equal(wire(r.judgeCalls[0]!).system, JUDGE_SYSTEM_PROMPT);
  assert.equal(wire(r.scoreCalls[0]!).system, SCORE_SYSTEM_PROMPT);
  assert.equal(wire(r.localizeCalls[0]!).system, LOCALIZE_SYSTEM_PROMPT);
  assert.equal(wire(r.calls[0]!).config.responseMimeType, 'application/json');
  assert.equal(r.view?.result?.versions.length, 3);
});

test('thinking: node_end lines carry the prompt, output and thought token counts (numbers only)', async () => {
  const r = await runJob();
  const ends = r.lines.filter((l) => l.event === 'node_end' && ['draft', 'judge', 'score', 'localize'].includes(String(l.node)));
  assert.deepEqual(ends.map((l) => l.node), ['draft', 'judge', 'score', 'localize']);
  for (const l of ends) {
    assert.equal(l.prompt_tokens, 100);
    assert.equal(l.output_tokens, 40);
    assert.equal(l.thought_tokens, 25);
  }
  // The check line spans its calls and carries no token field of its own.
  assert.equal(r.lines.find((l) => l.event === 'node_end' && l.node === 'check')?.thought_tokens, undefined);
});

// A leak check must first prove it can fail: seed a known value and assert the check sees it.
const leaks = (lines: readonly string[], seeds: readonly string[]): boolean => lines.some((l) => seeds.some((s) => l.includes(s)));

test('thinking: no key, brief or brand text reaches a log line (the check catches a seeded value first)', async () => {
  const r = await runJob();
  const seeds = [KEY, String(GOLDEN.brief).slice(0, 20), String(GOLDEN.brand_text).slice(0, 20)];
  assert.equal(leaks([...r.raw, `{"event":"node_end","x":"${KEY}"}`], seeds), true, 'the check can fail');
  assert.equal(leaks(r.raw, seeds), false);
});

test('thinking: a log field that is not a whole non-negative number is dropped', () => {
  const out: string[] = [];
  logLine((l) => out.push(l), 'node_end', { node: 'score', thought_tokens: -1, prompt_tokens: 1.5, output_tokens: 7 });
  assert.deepEqual(JSON.parse(out[0]!), { event: 'node_end', node: 'score', output_tokens: 7 });
  const bad = { thought_tokens: 'lots' } as unknown as Parameters<typeof logLine>[2];
  logLine((l) => out.push(l), 'node_end', bad);
  assert.equal(JSON.parse(out[1]!).thought_tokens, undefined);
});

async function post(thinkingConfig: unknown, extra: Record<string, unknown> = {}): Promise<number> {
  const f = fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: [RAW], calls: [] }, 'gem-model');
  const res = await f(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      generationConfig: { responseMimeType: 'application/json', ...(thinkingConfig === undefined ? {} : { thinkingConfig }), ...extra },
    }),
  });
  return res.status;
}

test('thinking: the fake refuses the shapes the real API refuses', async () => {
  assert.equal(await post({ thinkingLevel: 'LOW' }), 200);
  assert.equal(await post({ thinkingLevel: 'HIGH' }), 200);
  assert.equal(await post({ thinkingLevel: 'MINIMAL' }), 400, 'gemini-3.8-flash does not support minimal');
  assert.equal(await post({ thinkingLevel: 'low' }), 400, 'the enum is upper case');
  assert.equal(await post({ thinkingLevel: 'EXTREME' }), 400);
  assert.equal(await post({ thinking_level: 'LOW' }), 400, 'snake case belongs to the Interactions API');
  assert.equal(await post({ thinkingBudget: 'big' }), 400);
  assert.equal(await post('LOW'), 400);
  assert.equal(await post({ thinkingLevel: ['LOW'] }), 400, 'the level is a string, not a list');
  assert.equal(await post({ thinkingLevel: 1 }), 400);
  assert.equal(await post(undefined, { thinkingLevel: 'LOW' }), 400, 'thinkingLevel sits inside thinkingConfig');
});

test('thinking: the model adapter sends no thinking field unless asked, and none to other providers', async () => {
  const sent: string[] = [];
  const spy = (inner: typeof fetch): typeof fetch => async (i, init) => {
    sent.push(String(init?.body));
    return inner(i, init);
  };
  const gemini = createCopyModel({ provider: 'gemini', apiKey: KEY, model: 'gem-model', fetchImpl: spy(fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: ['{}'], calls: [] }, 'gem-model')) });
  await gemini({ system: 's', prompt: 'p' });
  assert.equal(sent[0]!.includes('thinking'), false);
  const openai = createCopyModel({ provider: 'openai', apiKey: KEY, model: 'gpt-x', fetchImpl: spy(fakeProviderFetch({ provider: 'openai', apiKey: KEY, texts: ['{"a":1}'], calls: [] }, 'gpt-x')) });
  await openai({ system: 's json', prompt: 'p', thinking: 'low' });
  assert.equal(sent[1]!.includes('thinking'), false);
});

test('score: a passing row and a supported claim need no reason; a failed row or an unsupported claim does', () => {
  const full = passingScore() as { rows: Record<string, { pass: boolean; reason?: string }>; claims: { unsupported: boolean; reason?: string } };
  const lean = JSON.parse(JSON.stringify(full)) as typeof full;
  const strip = (o: Record<string, unknown>): void => {
    for (const v of Object.values(o)) if (typeof v === 'object' && v !== null && 'pass' in v) delete (v as { reason?: string }).reason;
  };
  for (const part of ['rows', 'pack', 'checks'] as const) strip((lean as unknown as Record<string, Record<string, unknown>>)[part]!);
  delete lean.claims.reason;
  const ok = parseScoresOrFault(JSON.stringify({ scores: [lean] }), 1, 'conversion');
  assert.ok(Array.isArray(ok), JSON.stringify(ok));
  assert.deepEqual(ok[0]?.failedRows, []);
  const firstRow = Object.keys(lean.rows)[0]!;
  const failedNoReason = { ...lean, rows: { ...lean.rows, [firstRow]: { pass: false } } };
  assert.equal(parseScoresOrFault(JSON.stringify({ scores: [failedNoReason] }), 1, 'conversion'), 'wrong_shape');
  const unsupportedNoReason = { ...lean, claims: { unsupported: true } };
  assert.equal(parseScoresOrFault(JSON.stringify({ scores: [unsupportedNoReason] }), 1, 'conversion'), 'wrong_shape');
  const unsupported = parseScoresOrFault(JSON.stringify({ scores: [{ ...lean, claims: { unsupported: true, reason: 'a date the sources do not hold' } }] }), 1, 'conversion');
  assert.ok(Array.isArray(unsupported));
  assert.equal(unsupported[0]?.unsupported, true);
});
