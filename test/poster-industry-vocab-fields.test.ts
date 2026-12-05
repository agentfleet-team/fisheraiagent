// #283 (intent rule 57): the industry vocabulary check also covers the assumptions and the
// questions a member reads, on a draft, a revision and a redraft. Fakes only: no live
// service or model call.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { draftSchema, type Assumptions, type BrandProfile, type CopyDraft, type CopyJobRequest, type Question, type ReviseRequest } from '../src/poster/contract.js';
import { draftFallbackVersion } from '../src/poster/fallback.js';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { fakeProviderFetch, pointsOf, type FakeCall } from './fakes-poster.js';

const mill = JSON.parse(readFileSync(new URL('./fixtures/poster/golden/mill.json', import.meta.url), 'utf8'));
const KEY = 'SEED-GEMINI-KEY-vocab-fields';
const MODEL = 'gem-model';

const PROFILE = (industry?: BrandProfile['industry']): BrandProfile => ({
  name: 'Northspan Formwork',
  ...(industry === undefined ? {} : { industry }),
  products: [{ name: 'reusable steel wall frames', contents: ['square corners', 'tight pins'] }],
  audience: [{ name: 'site crews who pour walls' }],
});

const HOTPOT_PLATFORM = 'the hotpot counter board at the canteen';
const HOTPOT_QUESTION = 'Should this sit beside the hotpot counter?';
const SITE_AUDIENCE = { value: 'site crews who pour walls', given: false };

const seed = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...JSON.parse(JSON.stringify(mill.model_output)),
  audience: SITE_AUDIENCE,
  platform: { value: HOTPOT_PLATFORM, given: false },
  questions: [{ field: 'platform', text: HOTPOT_QUESTION }],
  ...over,
});

interface Rig {
  store: CopyJobStore;
  calls: FakeCall[];
  judgeCalls: FakeCall[];
  scoreCalls: FakeCall[];
}

function rig(outputs: unknown[]): Rig {
  const calls: FakeCall[] = [];
  const judgeCalls: FakeCall[] = [];
  const scoreCalls: FakeCall[] = [];
  const fetchImpl = fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: outputs.map((o) => JSON.stringify(o)), calls, judgeCalls, scoreCalls }, MODEL);
  const store = new CopyJobStore({ logSink: () => undefined, modelFactory: (provider, apiKey) => createCopyModel({ provider, apiKey, model: MODEL, fetchImpl }) });
  return { store, calls, judgeCalls, scoreCalls };
}

async function run(r: Rig, request: CopyJobRequest): Promise<CopyJobView> {
  const out = r.store.submit('m', request, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  for (let i = 0; i < 600; i += 1) {
    const view = r.store.get('m', out.jobId);
    if (view && (view.status === 'done' || view.status === 'failed')) return view;
    await new Promise((res) => setTimeout(res, 5));
  }
  throw new Error('job did not finish');
}

const draftRequest = (industry: BrandProfile['industry'] | undefined, brief: string = mill.brief): CopyJobRequest => ({
  provider: 'gemini',
  brief,
  brand_text: mill.brand_text,
  purpose: mill.purpose,
  brand_profile: PROFILE(industry),
});

// What a member reads of one result besides the versions: the assumptions, the line, the questions.
const shown = (v: CopyJobView): string => JSON.stringify([v.result?.assumptions, v.result?.assumptions_line, v.result?.questions]);
const hasHotpot = (s: string): boolean => /hotpot/i.test(s);

test('283-A1: a construction draft with hotpot in the platform and a question delivers the stand-in platform and no question', async () => {
  const r = rig([seed()]);
  const v = await run(r, draftRequest('construction'));
  assert.equal(v.status, 'done');
  assert.equal(r.calls.length, 1);
  assert.equal(r.judgeCalls.length, 1);
  assert.equal(r.scoreCalls.length, 1);
  assert.equal(v.result?.versions.length, 3);
  assert.deepEqual(v.result?.assumptions.platform, { value: 'not specified yet', given: false });
  assert.deepEqual(v.result?.questions, []);
  assert.equal(hasHotpot(shown(v)), false);
});

test('283-A1 control: the same seed with hotpot words replaced is delivered as written (the check can fail)', async () => {
  const clean = seed({ platform: { value: 'the yard board at the gate', given: false }, questions: [{ field: 'platform', text: 'Should this sit beside the gate?' }] });
  const v = await run(rig([clean]), draftRequest('construction'));
  assert.equal(v.result?.assumptions.platform.value, 'the yard board at the gate');
  assert.equal(v.result?.questions[0]?.text, 'Should this sit beside the gate?');
});

test('283-A2: a construction audience question with a hotpot option is dropped whole, with no repair', async () => {
  const audience = { field: 'audience', text: 'Who is it for?', options: ['hotpot lovers', 'site crews', 'yard managers'] };
  const r = rig([seed({ audience: { value: 'site crews', given: false }, platform: { value: 'the yard board at the gate', given: false }, questions: [audience] })]);
  const v = await run(r, draftRequest('construction'));
  assert.equal(v.status, 'done');
  assert.equal(r.calls.length, 1);
  assert.equal(v.result?.versions.length, 3);
  assert.equal(v.result?.questions.some((q) => q.field === 'audience'), false);
  assert.equal(hasHotpot(shown(v)), false);
  const clean = { ...audience, options: ['yard crews', 'site crews', 'yard managers'] };
  const c = await run(rig([seed({ audience: { value: 'site crews', given: false }, platform: { value: 'the yard board at the gate', given: false }, questions: [clean] })]), draftRequest('construction'));
  assert.deepEqual(c.result?.questions[0]?.options, clean.options);
});

test('283-A3: a construction open question with hotpot is not delivered', async () => {
  const platform = { value: 'the yard board at the gate', given: false };
  const r = rig([seed({ platform, questions: [], open_questions: [{ field: 'offer', text: 'Is there a hotpot lunch with the hire?' }] })]);
  const v = await run(r, draftRequest('construction'));
  assert.equal(r.calls.length, 1);
  assert.equal(v.result?.versions.length, 3);
  assert.equal(v.result?.questions.some((q) => q.field === 'offer'), false);
  assert.equal(hasHotpot(shown(v)), false);
  const c = await run(rig([seed({ platform, questions: [], open_questions: [{ field: 'offer', text: 'Is there a lunch offer with the hire?' }] })]), draftRequest('construction'));
  assert.equal(c.result?.questions.find((q) => q.field === 'offer')?.text, 'Is there a lunch offer with the hire?');
});

test('283-A4: a platform and a question the member wrote in the brief are delivered as written', async () => {
  const brief = `${mill.brief} Put it on ${HOTPOT_PLATFORM}.`;
  const r = rig([seed()]);
  const v = await run(r, draftRequest('construction', brief));
  assert.equal(r.calls.length, 1);
  assert.equal(v.result?.assumptions.platform.value, HOTPOT_PLATFORM);
  assert.equal(v.result?.questions[0]?.text, HOTPOT_QUESTION);
});

test('283-A5: food, general and no industry deliver the A1 seed as written after 1 call each', async () => {
  for (const industry of ['food', 'general', undefined] as const) {
    const r = rig([seed()]);
    const v = await run(r, draftRequest(industry));
    assert.equal(r.calls.length, 1, String(industry));
    assert.equal(r.judgeCalls.length, 1, String(industry));
    assert.equal(r.scoreCalls.length, 1, String(industry));
    assert.equal(v.result?.assumptions.platform.value, HOTPOT_PLATFORM, String(industry));
    assert.equal(v.result?.questions[0]?.text, HOTPOT_QUESTION, String(industry));
  }
});

test('283-A6: a hotpot audience marked given is replaced whatever the flag says', async () => {
  const r = rig([seed({ audience: { value: 'the hotpot canteen crew', given: true }, platform: { value: 'the yard board at the gate', given: false }, questions: [] })]);
  const v = await run(r, draftRequest('construction'));
  assert.equal(r.calls.length, 1);
  assert.deepEqual(v.result?.assumptions.audience, { value: 'not specified yet', given: false });
  assert.equal(hasHotpot(shown(v)), false);
});

const previousOf = (): CopyDraft => {
  const { angle: _a, feeling: _f, life_forces: _l, considered: _c, headline_leads: _h, hook: _hk, formula: _fm, hints: _hi, adjust: _ad, note: _n, ...rest } = mill.model_output.versions[0];
  return draftSchema.parse({ ...rest, selling_points: pointsOf(mill.model_output.versions[0]) });
};
const PRIOR: Assumptions = {
  purpose: { value: 'conversion', given: true },
  audience: { value: 'site crews who pour walls', given: false },
  platform: { value: 'the yard board at the gate', given: false },
};
const PRIOR_QUESTIONS: Question[] = [{ field: 'platform', text: 'Where will this poster go?' }];
const reviseRequest = (comment: string, industry: BrandProfile['industry'], over: Partial<ReviseRequest> = {}): ReviseRequest => ({
  provider: 'gemini',
  brief: mill.brief,
  brand_text: mill.brand_text,
  purpose: mill.purpose,
  brand_profile: PROFILE(industry),
  previous: previousOf(),
  angle: 'a square wall first',
  comment,
  assumptions: PRIOR,
  questions: PRIOR_QUESTIONS,
  ...over,
});
const PATCH = {
  changes: { cta: 'Hire a set today' },
  assumptions: { platform: { value: 'the hotpot counter board', given: false } },
  questions: [{ field: 'platform', text: 'Should this sit beside the hotpot counter?' }],
};

test('283-A7: a construction revision whose patch holds hotpot keeps the prior platform and questions', async () => {
  const r = rig([PATCH]);
  const v = await run(r, reviseRequest('make the call to action warmer', 'construction'));
  assert.equal(v.status, 'done', JSON.stringify(v.error));
  assert.equal(r.calls.length, 1);
  assert.deepEqual(v.result?.assumptions.platform, PRIOR.platform);
  assert.deepEqual(v.result?.questions.map(({ field, text }) => ({ field, text })), PRIOR_QUESTIONS);
  assert.equal(hasHotpot(shown(v)), false);
  const clean = { ...PATCH, assumptions: { platform: { value: 'the gate board', given: false } }, questions: [{ field: 'platform', text: 'Should this sit by the gate?' }] };
  const c = await run(rig([clean]), reviseRequest('make the call to action warmer', 'construction'));
  assert.equal(c.result?.assumptions.platform.value, 'the gate board');
  assert.equal(c.result?.questions[0]?.text, 'Should this sit by the gate?');
});

test('283-A8: a revision whose comment holds hotpot delivers the patch as written', async () => {
  const r = rig([PATCH]);
  const v = await run(r, reviseRequest('put it on the hotpot counter board', 'construction'));
  assert.equal(v.status, 'done', JSON.stringify(v.error));
  assert.equal(v.result?.assumptions.platform.value, 'the hotpot counter board');
  assert.equal(v.result?.questions[0]?.text, 'Should this sit beside the hotpot counter?');
});

test('283-A9: a redraft whose echoed question holds hotpot never delivers a hotpot headline to a construction member', async () => {
  const pending: Question[] = [{ field: 'platform', text: 'Is the hotpot counter board the place?' }];
  const out = seed({ platform: { value: 'the yard board at the gate', given: false }, questions: [] });
  (out.versions as { headline: string }[])[0]!.headline = 'Hotpot night board: square walls in 48 hours';
  const r = rig([out]);
  const v = await run(r, reviseRequest('1: the yard board', 'construction', { questions: pending }));
  assert.equal(v.status, 'done', JSON.stringify(v.error));
  assert.equal(hasHotpot(JSON.stringify(v.result?.versions)), false);
  assert.equal(hasHotpot(shown(v)), false);
  // The same job for a food member stays as written: the control that proves the leak check can fail.
  const food = await run(rig([out]), reviseRequest('1: the yard board', 'food', { questions: pending }));
  assert.equal(food.result?.versions[0]?.headline, 'Hotpot night board: square walls in 48 hours');
});

test('283-A10: a lunch menu board at the canteen is delivered unchanged', async () => {
  const platform = { value: 'a lunch menu board at the canteen', given: false };
  const v = await run(rig([seed({ platform, questions: [{ field: 'platform', text: 'Should this sit beside the canteen door?' }] })]), draftRequest('construction'));
  assert.equal(v.result?.assumptions.platform.value, platform.value);
  assert.equal(v.result?.questions[0]?.text, 'Should this sit beside the canteen door?');
});

test('283-A5 redraft fallback: a food and a no-industry redraft whose writer output fails twice deliver the fallback version byte-identical to main', async () => {
  const pending: Question[] = [{ field: 'platform', text: 'Is the hotpot counter board the place?' }];
  // Main's fallback reads the whole redraft brief: the brief and the answered question lines.
  const echoed = `${mill.brief}\n\nThe member already answered:\n- ${pending[0]!.text}: the yard board`;
  const expected = draftFallbackVersion({ brief: echoed, brand_profile: PROFILE(undefined) });
  for (const industry of ['food', undefined] as const) {
    const r = rig([{ not: 'a draft' }, { not: 'a draft' }]);
    const v = await run(r, reviseRequest('1: the yard board', industry, { questions: pending }));
    assert.equal(v.status, 'done', JSON.stringify(v.error));
    assert.equal(r.calls.length, 2, String(industry));
    assert.equal(v.result?.versions.length, 1, String(industry));
    assert.deepEqual(v.result?.versions[0], { ...expected, adjust: [] }, String(industry));
    assert.equal(v.result?.versions[0]?.body, expected.body, String(industry));
    assert.equal(v.result?.versions[0]?.headline, expected.headline, String(industry));
    assert.equal(v.result?.versions[0]?.sub, expected.sub, String(industry));
    assert.match(v.result?.versions[0]?.body ?? '', /hotpot counter board/, String(industry));
  }
});
