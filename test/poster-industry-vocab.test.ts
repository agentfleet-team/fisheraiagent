// #275 (intent rule 57): the engine reads the industry row's blocked vocabulary on delivered
// copy and reply. Fakes only: no live service or model call.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkRevision } from '../src/poster/check.js';
import type { Assumptions, BrandProfile } from '../src/poster/contract.js';
import { joinReplyParts, type ReplyParts } from '../src/poster/guide/replycheck.js';
import { INDUSTRY_ROWS } from '../src/poster/industries.js';
import { memberHint } from '../src/poster/guide/memberhints.js';
import { blockedTermIn } from '../src/poster/industryvocab.js';
import { industryRow } from '../src/poster/industries.js';
import { CopyJobStore } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { fakeProviderFetch, passingScore, type FakeCall } from './fakes-poster.js';
import { foodHit } from './industry-food.js';

const GOLDEN = new URL('./fixtures/poster/golden/', import.meta.url);
const mill = JSON.parse(readFileSync(new URL('mill.json', GOLDEN), 'utf8'));
const tea = JSON.parse(readFileSync(new URL('tea.json', GOLDEN), 'utf8'));
const KEY = 'SEED-GEMINI-KEY-industry-vocab';
const MODEL = 'gem-model';

const PROFILE = (industry: BrandProfile['industry']): BrandProfile => ({
  name: 'Northspan Formwork',
  ...(industry === undefined ? {} : { industry }),
  products: [{ name: 'reusable steel wall frames', contents: ['square corners', 'tight pins'] }],
  audience: [{ name: 'site crews who pour walls' }],
});

const PARTS: ReplyParts = {
  reflect: 'You asked for Northspan Formwork reusable steel wall frames, and the 48-hour hire is the offer your brief names.',
  insight: 'Site crews care about a square wall on the pour because a second set of frames costs a day they do not have.',
  action: 'I led the headline with the square wall and kept the 48-hour hire in the sub.',
  next: 'Would you like a shorter headline, or should I keep the hire window in view?',
};

const edit = (raw: typeof mill, patch: (v: Record<string, string>) => void, index = 0): Record<string, unknown> => {
  const out = JSON.parse(JSON.stringify(raw.model_output));
  patch(out.versions[index]);
  return out;
};

interface Run {
  status: string | undefined;
  versions: { headline: string; sub: string; body: string; cta: string; selling_points: string[]; hints?: string[] }[];
  error: unknown;
  reply: string | undefined;
  writerCalls: number;
  judgeCalls: number;
  scoreCalls: number;
}

const run = async (raw: typeof mill, outputs: unknown[], profile: BrandProfile | undefined, brief = raw.brief, parts: ReplyParts = PARTS, score?: (count: number, call: number) => unknown[]): Promise<Run> => {
  const calls: FakeCall[] = [];
  const judgeCalls: FakeCall[] = [];
  const scoreCalls: FakeCall[] = [];
  let scored = 0;
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: MODEL,
        fetchImpl: fakeProviderFetch(
          { provider: 'gemini', apiKey: KEY, texts: outputs.map((o) => JSON.stringify({ ...(o as object), reply: joinReplyParts(parts, 'en') })), calls, judgeCalls, scoreCalls, ...(score === undefined ? {} : { score: (count: number) => score(count, scored++) }) },
          MODEL,
        ),
      }),
  });
  const out = store.submit('m', { provider: 'gemini', brief, brand_text: raw.brand_text, purpose: raw.purpose, ...(profile === undefined ? {} : { brand_profile: profile }) }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  const settled = async (): Promise<ReturnType<typeof store.get>> => {
    let v = store.get('m', out.jobId);
    for (let i = 0; i < 600 && (!v || (v.status !== 'failed' && (v.status !== 'done' || (v.result?.reply === undefined && i < 200)))); i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      v = store.get('m', out.jobId);
    }
    return v;
  };
  const view = await settled();
  return { status: view?.status, error: view?.error, versions: view?.result?.versions ?? [], reply: view?.result?.reply, writerCalls: calls.length, judgeCalls: judgeCalls.length, scoreCalls: scoreCalls.length };
};

const delivered = (r: Run): string => JSON.stringify(r.versions);

const hotpot = (v: Record<string, string>): void => {
  v.headline = 'Warm hotpot comfort for site crews';
};
// The writer output with the hotpot headline in the version at `index`.
const dirtyAt = (index: number): Record<string, unknown> => edit(mill, hotpot, index);
const allDirty = (): Record<string, unknown> => {
  const out = JSON.parse(JSON.stringify(mill.model_output));
  for (const v of out.versions) hotpot(v);
  return out;
};
const headlinesOf = (r: Run): string[] => r.versions.map((v) => v.headline);
const millHeadlines: string[] = mill.model_output.versions.map((v: { headline: string }) => v.headline);

test('275-A1 (re-baselined by #282): a construction job whose writer holds hotpot in the version 1 headline on every call ships versions 2 and 3 after 2 calls, judged and scored', async () => {
  const dirty = dirtyAt(0);
  assert.ok(foodHit(JSON.stringify(dirty)), 'the seed is catchable');
  const r = await run(mill, [dirty], PROFILE('construction'));
  assert.equal(r.status, 'done');
  assert.equal(r.writerCalls, 2);
  // A blocked word costs only its own version: every call is judged and scored (rule 57 with rule 56).
  assert.equal(r.judgeCalls, 2);
  assert.equal(r.scoreCalls, 2);
  assert.equal(r.versions.length, 2);
  assert.deepEqual(headlinesOf(r), millHeadlines.slice(1));
  assert.equal(foodHit(delivered(r)), undefined);
  assert.equal(/hotpot/i.test(delivered(r)), false);
});

test('275-A2 (re-baselined by #282): hotpot on the first call and clean on the repair ships 3 clean versions after 2 calls, both judged and scored', async () => {
  const r = await run(mill, [dirtyAt(0), mill.model_output], PROFILE('construction'));
  assert.equal(r.status, 'done');
  assert.equal(r.writerCalls, 2);
  assert.equal(r.judgeCalls, 2);
  assert.equal(r.scoreCalls, 2);
  assert.equal(r.versions.length, 3);
  assert.deepEqual(headlinesOf(r), millHeadlines);
  assert.equal(foodHit(delivered(r)), undefined);
});

test('282-A3: hotpot on the first call and the repair moves it to version 3 ships the two clean versions of the repair', async () => {
  const r = await run(mill, [dirtyAt(0), dirtyAt(2)], PROFILE('construction'));
  assert.equal(r.status, 'done');
  assert.equal(r.writerCalls, 2);
  assert.equal(r.versions.length, 2);
  assert.deepEqual(headlinesOf(r), millHeadlines.slice(0, 2));
  assert.equal(foodHit(delivered(r)), undefined);
});

test('282-A4: hotpot in all three versions on every call ships the fixed fallback, equal to the fallback of an unusable writer, never invented_fact', async () => {
  const r = await run(mill, [allDirty()], PROFILE('construction'));
  assert.equal(r.status, 'done', JSON.stringify(r.error));
  assert.equal(r.writerCalls, 2);
  assert.equal(r.judgeCalls, 2);
  assert.equal(r.scoreCalls, 2);
  assert.equal(r.versions.length, 1);
  assert.equal(foodHit(delivered(r)), undefined);
  const unusable = await run(mill, [{ garbage: true }], PROFILE('construction'));
  assert.equal(unusable.status, 'done');
  assert.deepEqual(r.versions, unusable.versions);
});

test('282-A5: version 1 hotpot and version 2 unsupported by the scorer ships only version 3', async () => {
  const unsupportedSecond = (count: number): unknown[] => Array.from({ length: count }, (_, i) => passingScore({ unsupported: i === 1 }));
  const r = await run(mill, [dirtyAt(0)], PROFILE('construction'), mill.brief, PARTS, unsupportedSecond);
  assert.equal(r.status, 'done', JSON.stringify(r.error));
  assert.equal(r.scoreCalls, 2);
  assert.equal(r.versions.length, 1);
  assert.deepEqual(headlinesOf(r), millHeadlines.slice(2));
});

const TEA_PROFILE = { ...PROFILE('construction'), name: 'Tidewater Tea', position: { word: 'smoky', ladder: 'one of three tea shops on our street', alternatives: ['corner mart', 'big leaf', 'quiet cup'], availability: { address: '12 Harbour Lane' }, distinctive: { phrase: 'steep slowly', marks: ['red kettle', 'blue sign'] } } } as BrandProfile;

test('282-A6: the withheld version 1 that holds the only address line does not count as shipping: the two shipped versions carry the find-and-buy hint', async () => {
  const out = JSON.parse(JSON.stringify(mill.model_output));
  out.versions[0].sub = 'Hotpot nights at 12 Harbour Lane, steep slowly';
  out.versions[1].sub = 'Steep slowly by the red kettle';
  out.versions[2].sub = 'Steep slowly, red kettle on the counter';
  const r = await run(mill, [out], TEA_PROFILE);
  assert.equal(r.status, 'done', JSON.stringify(r.error));
  assert.equal(r.versions.length, 2);
  const hint = memberHint('find-buy:missing', 'en');
  assert.ok(hint !== undefined);
  for (const v of r.versions) assert.ok((v.hints ?? []).includes(hint), JSON.stringify(v.hints));
  assert.equal(/12 Harbour Lane/.test(delivered(r)), false);
});

// A8: the rows #282 does not target keep the main output byte for byte. Each digest was taken
// from the base commit (dc4d752) and is the sha256 of the settled view of one case.
const digestOf = (r: Run): string => createHash('sha256').update(JSON.stringify({ status: r.status, error: r.error, versions: r.versions, writerCalls: r.writerCalls, judgeCalls: r.judgeCalls, scoreCalls: r.scoreCalls })).digest('hex');
const allUnsupported = (count: number): unknown[] => Array.from({ length: count }, () => passingScore({ unsupported: true }));
const A8_CASES: { name: string; run: (profile: BrandProfile | undefined) => Promise<Run> }[] = [
  { name: 'a hit on version 1', run: (p) => run(mill, [dirtyAt(0)], p) },
  { name: 'a hit on all three versions', run: (p) => run(mill, [allDirty()], p) },
  { name: 'clean', run: (p) => run(mill, [mill.model_output], p) },
  { name: 'all unsupported', run: (p) => run(mill, [mill.model_output], p, mill.brief, PARTS, allUnsupported) },
  { name: 'bad JSON twice', run: (p) => run(mill, [{ garbage: true }], p) },
];
const A8_FAMILY_DIGESTS = [
  "67bb4388b376a117747b0c2a976857114c2a4a75c8f3fe7812acdc8247a25eb5",
  "9337c3b4ea15404c78c4c43748dc0aeb9a7ebdd3b98e6097343c2e31d81204ed",
  "c10ddb17674980ddd5d2f6cf6e2da0ac5c6cc2e2d7008cc1bd84f82454e48c8f",
  "68f9088ef90941db99d0397b5e7d137f8a8898eb5b3b812e6e49dd25921fe1cb",
  "8e99ac0535f12ec078a93a9188580d5c0982650bdf0f670484bd75296b61c80f"
];
const A8_DIGESTS: Record<string, string[]> = { food: A8_FAMILY_DIGESTS, general: A8_FAMILY_DIGESTS, none: A8_FAMILY_DIGESTS };

test('282-A8: food, general and no-industry rows are byte-identical to main for a hit, all hit, clean, all unsupported and bad JSON twice', async () => {
  const rows: [string, BrandProfile | undefined][] = [['food', PROFILE('food')], ['general', PROFILE('general')], ['none', PROFILE(undefined)]];
  const got: Record<string, string[]> = {};
  for (const [family, profile] of rows) {
    got[family] = [];
    for (const c of A8_CASES) got[family].push(digestOf(await c.run(profile)));
  }
  if (process.env.PRINT_A8 !== undefined) console.log('A8', JSON.stringify(got));
  assert.deepEqual(got, A8_DIGESTS);
  const failed = await A8_CASES[3]?.run(PROFILE('general'));
  assert.equal(failed?.status, 'failed');
  assert.equal(JSON.stringify(failed?.error).includes('invented_fact'), true);
});

test('275-A3: a term the member wrote stays; an ordinary lunch line is not a blocked term', async () => {
  const lunch = edit(mill, (v) => (v.sub = `${v.sub} with a hot lunch for crews`));
  const a = await run(mill, [lunch], PROFILE('construction'), `${mill.brief} A hot lunch for crews.`);
  assert.equal(a.writerCalls, 1);
  assert.equal(a.versions.length, 3);
  assert.match(a.versions[0]?.sub ?? '', /lunch/);
  const owned = edit(mill, (v) => (v.sub = 'A hotpot lunch for crews on pour day'));
  const b = await run(mill, [owned], PROFILE('construction'), `${mill.brief} We bring a hotpot lunch for crews.`);
  assert.equal(b.writerCalls, 1);
  assert.equal(b.versions.length, 3);
  assert.match(b.versions[0]?.sub ?? '', /hotpot/);
});

test('275-A4: the same output with industry food is delivered as written after 1 call', async () => {
  const dirty = edit(mill, (v) => (v.headline = 'Warm hotpot comfort for site crews'));
  const r = await run(mill, [dirty], PROFILE('food'));
  assert.equal(r.writerCalls, 1);
  assert.equal(r.versions[0]?.headline, 'Warm hotpot comfort for site crews');
});

test('275-A5: a reply insight that holds hotpot never reaches a construction member', async () => {
  const parts = { ...PARTS, insight: 'Site crews care about a square wall on the pour because a hotpot lunch does not fix a second set of frames.' };
  const r = await run(mill, [mill.model_output], PROFILE('construction'), mill.brief, parts);
  assert.equal(r.status, 'done');
  assert.equal(typeof r.reply, 'string');
  assert.equal(/hotpot/i.test(r.reply ?? ''), false);
  const food = await run(mill, [mill.model_output], PROFILE('food'), mill.brief, parts);
  assert.match(food.reply ?? '', /hotpot/);
});

const TEA_PARTS: ReplyParts = {
  reflect: 'You asked for the winter tin of Tidewater Tea, and the 12 tea bags in each tin are the detail your brief names.',
  insight: 'People who want a warm cup on a cold evening care about a calm start because a hurried one feels thin.',
  action: 'I led the headline with the warm cup and kept the 12 tea bags in the sub.',
  next: 'Would you like a shorter headline, or should I keep the tin in view?',
};

test('275-A6: the tea golden with no profile, a retail profile and a lodging profile are delivered after 1 call', async () => {
  const headlines = tea.model_output.versions.map((v: { headline: string }) => v.headline);
  for (const profile of [undefined, { ...PROFILE('retail'), name: 'Tidewater Tea' }, { ...PROFILE('lodging'), name: 'Tidewater Tea' }]) {
    const r = await run(tea, [tea.model_output], profile, tea.brief, TEA_PARTS);
    assert.equal(r.status, 'done');
    assert.equal(r.writerCalls, 1);
    assert.deepEqual(r.versions.map((v) => v.headline), headlines);
  }
  for (const id of ['general', 'food', 'lodging', 'retail']) assert.deepEqual(industryRow(id).vocabulary_blocked, [], id);
});

test('275-A7: ordinary non-food words in construction copy are not blocked terms', async () => {
  const row = industryRow('construction');
  for (const text of ['線上桌面', '預訂位於', 'Food-grade steel', 'A portion of every hire', 'Proudly served', 'the menu of sizes', 'a tea break', 'table saw', '套餐點此', '適用餐飲']) {
    assert.equal(blockedTermIn(row, text, ''), undefined, text);
  }
  for (const text of ['Warm hotpot comfort', 'HOTPOT', '火鍋 night', '口感 first', 'a standalone café', 'Fresh pizza', 'bakery run', 'appetizing']) {
    assert.ok(blockedTermIn(row, text, ''), text);
  }
  assert.equal(blockedTermIn(row, 'a cafés list', ''), undefined, 'a longer word is not the term');
  const r = await run(mill, [edit(mill, (v) => (v.sub = 'Food-grade steel, a portion of every hire, proudly served on 線上桌面'))], PROFILE('construction'));
  assert.equal(r.writerCalls, 1);
  assert.equal(r.versions.length, 3);
});

const previous = { headline: 'Square walls first time', sub: 'Steel frames on hire', body: 'One. Two.', selling_points: [], cta: 'Hire a set' };
const assumptions: Assumptions = {
  purpose: { value: 'conversion', given: true },
  audience: { value: 'site crews', given: false },
  platform: { value: 'a flyer', given: false },
};
const revise = (changes: Record<string, unknown>, replacements: Record<string, string>, industry: string, comment = 'change it', previousDraft = previous) =>
  checkRevision(JSON.stringify({ changes }), {
    brief: 'Poster for steel wall frames on hire.',
    brandText: 'Northspan Formwork hires steel wall frames.',
    comment,
    previous: previousDraft,
    industry,
    assumptions,
    questions: [],
    lockedFields: new Set(),
    replacements,
    givenPurpose: 'conversion',
  });

test('275-A8: a revision refuses a model-written hotpot headline; a member replacement with hotpot passes', () => {
  const bad = revise({ headline: 'Hotpot warm square walls' }, {}, 'construction');
  assert.equal(bad.ok, false);
  assert.equal(!bad.ok && bad.kind, 'unreadable');
  assert.equal(revise({ headline: 'Hotpot warm square walls' }, {}, 'food').ok, true);
  const angle = checkRevision(JSON.stringify({ changes: { headline: 'Square walls again' }, angle: 'a hotpot night' }), {
    brief: 'b', brandText: 'b', comment: 'c', previous, industry: 'construction', assumptions, questions: [], lockedFields: new Set(), replacements: {}, givenPurpose: 'conversion',
  });
  assert.equal(angle.ok, false);
  const replaced = revise({ sub: 'Steel frames on hire' }, { headline: 'Hotpot warm square walls' }, 'construction');
  assert.equal(replaced.ok, true);
  // The previous model draft is not member text: a hotpot word it holds does not own the term.
  const old = revise({ headline: 'Hotpot warm square walls' }, {}, 'construction', 'shorter', { ...previous, sub: 'hotpot sub' });
  assert.equal(old.ok, false);
  // The member's comment is member text.
  assert.equal(revise({ headline: 'Hotpot warm square walls' }, {}, 'construction', 'lead with hotpot').ok, true);
});

test('275 data: only the four non-food industries name the dining set', () => {
  const named = INDUSTRY_ROWS.filter((r) => r.vocabulary_blocked.length > 0).map((r) => r.id);
  assert.deepEqual(named, ['construction', 'manufacturing', 'interior-design', 'professional-services']);
  for (const r of INDUSTRY_ROWS.filter((x) => named.includes(x.id))) assert.deepEqual(r.vocabulary_blocked, ['dining']);
});
