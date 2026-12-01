// Loop exits (agentfleet-team/fisheraiagent#232, owner rule 55): an inner-loop
// exit never fails the member's copy job. One seeded case per exit. The fake
// provider rejects any request the real API would reject (fakes-poster.ts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { draftFallbackVersion, reviseFallbackVersion } from '../src/poster/fallback.js';
import { versionSchema } from '../src/poster/contract.js';
import { createCopyModel } from '../src/poster/models.js';
import { fakeProviderFetch, passingScore, pointsOf, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const KEY = 'SEED-GEMINI-KEY-loopexits232';
const RAW = JSON.stringify(GOLDEN.model_output);
const FIRST = GOLDEN.model_output.versions[0];
const { life_forces: _lf, considered: _c, headline_leads: _hl, hook: _hk, formula: _fm, selling_points: _sp, angle: ANGLE, feeling: FEELING, ...PREVIOUS_REST } = FIRST;
const PREVIOUS = { ...PREVIOUS_REST, selling_points: pointsOf(FIRST) };

interface Run {
  view: CopyJobView | undefined;
  calls: FakeCall[];
  lines: Record<string, unknown>[];
}

async function run(request: Record<string, unknown>, fake: Record<string, unknown>): Promise<Run> {
  const calls: FakeCall[] = [];
  const lines: string[] = [];
  const store = new CopyJobStore({
    logSink: (l) => lines.push(l),
    modelFactory: (provider, apiKey) =>
      createCopyModel({ provider, apiKey, model: 'gem-model', fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: [RAW], calls, ...fake } as never, 'gem-model') }),
  });
  const out = store.submit('m', { brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini', purpose: GOLDEN.purpose, ...request } as never, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  for (let i = 0; i < 600 && view?.status !== 'done' && view?.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  return { view, calls, lines: lines.map((l) => JSON.parse(l) as Record<string, unknown>) };
}

const revision = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ previous: PREVIOUS, angle: ANGLE, feeling: FEELING, comment: 'Make the headline warmer.', ...over });

test('V1: an unreadable judge reply on a revision with new drivers means not judged; the revision ships', async () => {
  const patch = JSON.stringify({ changes: { headline: 'A warmer tin for winter' }, life_forces: [5], considered: [5, 2, 7], headline_leads: 5 });
  const unreadable = await run(revision(), { texts: [patch], judgeText: () => 'not json' });
  assert.equal(unreadable.view?.status, 'done', JSON.stringify(unreadable.view?.error));
  assert.equal(unreadable.view?.result?.versions[0]?.headline, 'A warmer tin for winter');
  assert.ok(unreadable.lines.some((l) => l.node === 'judge' && l.event === 'node_end'), 'the judge ran');
  assert.ok(!unreadable.lines.some((l) => l.event === 'job_failed'));
  // Control: the seeded judge reply can matter. A readable judge that reads another desire adds the S20 hint.
  const readable = await run(revision(), { texts: [patch], judgeText: () => JSON.stringify({ judgments: [{ index: 1, desire: 3 }] }) });
  assert.equal(readable.view?.status, 'done');
  assert.ok(readable.lines.some((l) => l.event === 'node_end' && l.node === 'check' && l.mismatches === 1), 'a readable judge is still used');
});

test('V6: an unreadable draft after the one repair ships one version built from the brief, in the brief language', async () => {
  const en = await run({}, { texts: ['garbage', 'garbage'] });
  assert.equal(en.view?.status, 'done', JSON.stringify(en.view?.error));
  assert.equal(en.calls.length, 2, 'one call and one repair');
  assert.equal(en.view?.result?.versions.length, 1);
  assert.equal(en.view?.result?.versions[0]?.cta, 'Learn more');
  assert.match(en.view?.result?.versions[0]?.hints?.[0] ?? '', /built from your own brief/);
  const zh = await run({ brief: '為冬季茶罐做一張海報，主打送禮' }, { texts: ['garbage', 'garbage'] });
  assert.equal(zh.view?.status, 'done');
  assert.equal(zh.view?.result?.versions[0]?.headline, '為冬季茶罐做一張海報，主打送禮');
  assert.equal(zh.view?.result?.versions[0]?.cta, '了解更多');
  // Control: a readable first reply makes no fallback.
  const ok = await run({}, {});
  assert.equal(ok.view?.result?.versions.length, 3);
});

test('V6: the fallback passes the version schema for any brief the request schema accepts', () => {
  for (const brief of ['x', 'a'.repeat(5000), '。'.repeat(300), `${'word '.repeat(400)}.\n\n${'題'.repeat(300)}`, '   spaced   out   ']) {
    const v = draftFallbackVersion({ brief: brief.trim() });
    assert.equal(versionSchema.safeParse(v).success, true, brief.slice(0, 20));
  }
  const unchanged = reviseFallbackVersion('Make it warmer', PREVIOUS, ANGLE, FEELING);
  assert.equal(JSON.stringify([unchanged.headline, unchanged.sub, unchanged.body, unchanged.cta, unchanged.selling_points]), JSON.stringify([PREVIOUS.headline, PREVIOUS.sub, PREVIOUS.body, PREVIOUS.cta, PREVIOUS.selling_points]));
  // The gate can fail: a field over the schema limit is refused.
  assert.equal(versionSchema.safeParse({ ...unchanged, headline: 'h'.repeat(121) }).success, false);
});

test('V6: a deterministic invented fact in one draft version withholds that version and ships the clean versions', async () => {
  const draft = JSON.parse(JSON.stringify(GOLDEN.model_output)) as typeof GOLDEN.model_output;
  draft.versions[0].body += ' Save 91% today.';
  const reply = JSON.stringify(draft);
  const r = await run({}, { texts: [reply, reply] });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.calls.length, 2, 'one call and one repair');
  assert.ok(r.calls[1]?.body.includes('the number 91 '), 'the repair names the invented fact');
  assert.deepEqual(r.view?.result?.versions.map((v) => v.headline), GOLDEN.model_output.versions.slice(1).map((v: { headline: string }) => v.headline));
  assert.ok(!JSON.stringify(r.view).includes('91%'));

  const allBad = JSON.parse(JSON.stringify(GOLDEN.model_output)) as typeof GOLDEN.model_output;
  for (const version of allBad.versions) version.body += ' Save 91% today.';
  const allReply = JSON.stringify(allBad);
  const all = await run({}, { texts: [allReply, allReply] });
  assert.equal(all.view?.status, 'failed');
  assert.equal(all.view?.error?.code, 'invented_fact');
  assert.equal(all.view?.result, undefined);
});

test('V6: a repaired deterministic fact is not carried forward when the scorer is unreadable', async () => {
  const firstDraft = JSON.parse(JSON.stringify(GOLDEN.model_output)) as typeof GOLDEN.model_output;
  firstDraft.versions[0].angle = 'a Kyoto evening';
  const repaired = JSON.parse(JSON.stringify(GOLDEN.model_output)) as typeof GOLDEN.model_output;
  const r = await run({}, { texts: [JSON.stringify(firstDraft), JSON.stringify(repaired)], scoreText: (call: number) => (call === 0 ? undefined : 'not json') });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.view?.result?.versions.length, 3, 'the repair removed the only deterministic fact');
});

test('V6 ruling: every version withheld after the repair ends with the plain message; one withheld, the others ship', async () => {
  const all = await run({}, { score: (count: number) => Array.from({ length: count }, () => passingScore({ unsupported: true })) });
  assert.equal(all.view?.status, 'failed');
  assert.equal(all.view?.error?.code, 'invented_fact');
  const one = await run({}, { score: (count: number) => Array.from({ length: count }, (_, i) => passingScore({ unsupported: i === 0 })) });
  assert.equal(one.view?.status, 'done');
  assert.equal(one.view?.result?.versions.length, 2);
});

test('V7: a revision withheld by an unsupported verdict returns the previous version unchanged with one plain hint', async () => {
  const patch = JSON.stringify({ changes: { headline: 'A warmer tin for winter' } });
  const r = await run(revision(), { texts: [patch], score: (count: number) => Array.from({ length: count }, () => passingScore({ unsupported: true })) });
  assert.equal(r.view?.status, 'done', JSON.stringify(r.view?.error));
  assert.equal(r.calls.length, 2, 'one call and one repair');
  assert.equal(r.view?.result?.versions.length, 1);
  assert.equal(r.view?.result?.versions[0]?.headline, PREVIOUS.headline);
  assert.equal(r.view?.result?.versions[0]?.hints?.length, 1);
  assert.ok(!JSON.stringify(r.view?.result).includes('A warmer tin for winter'));
  const control = await run(revision(), { texts: [patch] });
  assert.equal(control.view?.result?.versions[0]?.headline, 'A warmer tin for winter');
});
