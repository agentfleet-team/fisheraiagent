// A member hint never states a version count the member does not see
// (agentfleet-team/fisheraiagent#291). G2 compares the three versions, so the
// hint is shown only when three versions ship. Fakes only: the fake provider
// rejects any request shape the real API would reject.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkDraft } from '../src/poster/check.js';
import { memberHint } from '../src/poster/guide/memberhints.js';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { SCORE_SYSTEM_PROMPT } from '../src/poster/score.js';
import { fakeProviderFetch, passingScore, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const KEY = 'SEED-GEMINI-KEY-g2count291';
const ZH_BRIEF = '為冬季茶罐做一張海報，主打送禮';
const ZH_TEXT = [
  { headline: '冬季茶罐暖心上市', sub: '手作茶罐一口暖意送給想念的人', body: '清晨沖一杯，香氣慢慢散開。', cta: '來店挑選' },
  { headline: '一罐好茶陪你過冬', sub: '冬天的早晨需要一杯熱茶陪伴', body: '送禮自用都合適，開罐就有香氣。', cta: '來店挑選' },
  { headline: '送禮就選這罐冬茶', sub: '送給家人朋友溫暖的心意一份', body: '包裝簡單大方，收到的人會開心。', cta: '來店挑選' },
];
const zhDraft = (): string =>
  JSON.stringify({
    ...GOLDEN.model_output,
    brief: { proposition: { value: '冬季茶罐適合送禮', given: false }, offer: { value: '', given: false }, period: { value: '', given: false }, proof: { items: [], given: false } },
    versions: GOLDEN.model_output.versions.map((v: Record<string, unknown>, i: number) => ({ ...v, ...ZH_TEXT[i], selling_points: [] })),
  });
const enDraft = (): string => JSON.stringify(GOLDEN.model_output);

const COUNT_WORDS = /三個版本|three versions/i;
const holdsCount = (view: CopyJobView | undefined): boolean => (view?.result?.versions ?? []).some((v) => (v.hints ?? []).some((h) => COUNT_WORDS.test(h)));
const G2_ZH = memberHint('G2', 'zh') as string;
const G2_EN = memberHint('G2', 'en') as string;

type Lang = 'zh' | 'en';
const CASES: readonly [Lang, string, () => string][] = [
  ['zh', ZH_BRIEF, zhDraft],
  ['en', GOLDEN.brief, enDraft],
];

async function waitFor(store: CopyJobStore, jobId: string): Promise<CopyJobView | undefined> {
  let view: CopyJobView | undefined;
  for (let i = 0; i < 400 && view?.status !== 'done' && view?.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', jobId);
  }
  return view;
}

// Every version fails G2; the versions in `unsupported` also fail the claims check, so they are withheld.
async function draftRun(brief: string, text: string, unsupported: number[], scoreText?: (call: number) => string | undefined): Promise<CopyJobView | undefined> {
  const calls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: 'gem-model',
        fetchImpl: fakeProviderFetch(
          {
            provider: 'gemini',
            apiKey: KEY,
            texts: [text],
            calls,
            ...(scoreText === undefined ? {} : { scoreText }),
            score: (count) => Array.from({ length: count }, (_, i) => passingScore({ failRows: ['G2'], unsupported: unsupported.includes(i) })),
          },
          'gem-model',
        ),
      }),
  });
  const out = store.submit('m', { brief, brand_text: GOLDEN.brand_text, provider: 'gemini', purpose: GOLDEN.purpose }, KEY);
  if (out.kind !== 'accepted') throw new Error('not accepted');
  return waitFor(store, out.jobId);
}

for (const [lang, brief, draft] of CASES) {
  test(`291-A1 (${lang}): two versions ship, no delivered hint holds the version count`, async () => {
    const view = await draftRun(brief, draft(), [0]);
    assert.equal(view?.status, 'done', JSON.stringify(view?.error));
    assert.equal(view?.result?.versions.length, 2);
    assert.equal(holdsCount(view), false);
    assert.equal(JSON.stringify(view?.result).includes(lang === 'zh' ? G2_ZH : G2_EN), false);
  });

  test(`291-A2 (${lang}): one version ships, no G2 hint`, async () => {
    const view = await draftRun(brief, draft(), [0, 1]);
    assert.equal(view?.status, 'done', JSON.stringify(view?.error));
    assert.equal(view?.result?.versions.length, 1);
    assert.equal(JSON.stringify(view?.result).includes(lang === 'zh' ? G2_ZH : G2_EN), false);
    assert.equal(holdsCount(view), false);
  });

  test(`291-A4 (${lang}): three versions ship and each still shows G2; the count check can fail`, async () => {
    const view = await draftRun(brief, draft(), []);
    assert.equal(view?.status, 'done', JSON.stringify(view?.error));
    assert.equal(view?.result?.versions.length, 3);
    for (const v of view?.result?.versions ?? []) assert.ok(v.hints?.includes(lang === 'zh' ? G2_ZH : G2_EN), 'each version shows the G2 hint');
    assert.equal(holdsCount(view), true, 'the check catches the count wording when three versions ship');
  });
}

test('291: the carried path (unchecked repair score) stays free of the count wording', async () => {
  // Call 0 scores the first draft (version 1 unsupported, G2 failed on all); the repair scores are unreadable twice, so the repair is unchecked and the withheld version is carried.
  const view = await draftRun(ZH_BRIEF, zhDraft(), [0], (n) => (n === 0 ? undefined : 'not json at all'));
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(view?.result?.versions.length, 2);
  assert.equal(holdsCount(view), false);
  assert.equal(JSON.stringify(view?.result).includes(G2_ZH), false);
});

test('291-unit: checkDraft names G2 on a three-version pass and drops it on a two-version pass', () => {
  const sources = { brief: ZH_BRIEF, brandText: '', givenPurpose: 'conversion' as const };
  const score = (unsupported: boolean) => ({ failedRows: ['G2'], reasonCount: 1, unsupported, claimsReason: 'a claim the sources do not hold' });
  const three = checkDraft(zhDraft(), { ...sources, scores: [score(false), score(false), score(false)] });
  assert.equal(three.ok, true);
  if (!three.ok) throw new Error('expected a pass');
  assert.ok(three.versions.every((v) => v.hints?.includes(G2_ZH)));
  const two = checkDraft(zhDraft(), { ...sources, scores: [score(true), score(false), score(false)] });
  assert.equal(two.ok, false);
  if (two.ok || two.kind !== 'unsupported') throw new Error('expected unsupported');
  assert.deepEqual(two.candidate.unsupported, [0]);
  assert.ok(two.candidate.versions.every((v) => !(v.hints ?? []).includes(G2_ZH)));
});

test('291-A3: a revision ships one version and never shows G2', async () => {
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: () => async (req) =>
      req.system === SCORE_SYSTEM_PROMPT ? JSON.stringify({ scores: [passingScore({ failRows: ['G2', '1.hook'] })] }) : JSON.stringify({ changes: { headline: '冬季茶罐溫暖上市' } }),
  });
  const previous = { ...ZH_TEXT[0], selling_points: [] };
  const out = store.submit('m', { brief: ZH_BRIEF, brand_text: '', provider: 'gemini', previous, comment: '把主標改得溫暖一點', angle: '送禮' }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  const view = await waitFor(store, out.jobId);
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(view?.result?.versions.length, 1);
  assert.deepEqual(view?.result?.versions[0]?.hints, [memberHint('1.hook', 'zh')], 'the other failed row still shows');
  assert.equal(holdsCount(view), false);
});
