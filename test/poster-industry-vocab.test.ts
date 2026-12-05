// #275 (intent rule 57): the engine reads the industry row's blocked vocabulary on delivered
// copy and reply. Fakes only: no live service or model call.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkRevision } from '../src/poster/check.js';
import type { Assumptions, BrandProfile } from '../src/poster/contract.js';
import { joinReplyParts, type ReplyParts } from '../src/poster/guide/replycheck.js';
import { INDUSTRY_ROWS } from '../src/poster/industries.js';
import { blockedTermIn } from '../src/poster/industryvocab.js';
import { industryRow } from '../src/poster/industries.js';
import { CopyJobStore } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { fakeProviderFetch, type FakeCall } from './fakes-poster.js';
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

const edit = (raw: typeof mill, patch: (v: Record<string, string>) => void): Record<string, unknown> => {
  const out = JSON.parse(JSON.stringify(raw.model_output));
  patch(out.versions[0]);
  return out;
};

interface Run {
  status: string | undefined;
  versions: { headline: string; sub: string; body: string; cta: string; selling_points: string[] }[];
  reply: string | undefined;
  writerCalls: number;
  judgeCalls: number;
  scoreCalls: number;
}

const run = async (raw: typeof mill, outputs: unknown[], profile: BrandProfile | undefined, brief = raw.brief, parts: ReplyParts = PARTS): Promise<Run> => {
  const calls: FakeCall[] = [];
  const judgeCalls: FakeCall[] = [];
  const scoreCalls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: MODEL,
        fetchImpl: fakeProviderFetch(
          { provider: 'gemini', apiKey: KEY, texts: outputs.map((o) => JSON.stringify({ ...(o as object), reply: joinReplyParts(parts, 'en') })), calls, judgeCalls, scoreCalls },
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
  return { status: view?.status, versions: view?.result?.versions ?? [], reply: view?.result?.reply, writerCalls: calls.length, judgeCalls: judgeCalls.length, scoreCalls: scoreCalls.length };
};

const delivered = (r: Run): string => JSON.stringify(r.versions);

test('275-A1: a construction job whose writer holds hotpot in the headline on every call ships the fallback after 2 calls', async () => {
  const dirty = edit(mill, (v) => (v.headline = 'Warm hotpot comfort for site crews'));
  assert.ok(foodHit(JSON.stringify(dirty)), 'the seed is catchable');
  const r = await run(mill, [dirty], PROFILE('construction'));
  assert.equal(r.status, 'done');
  assert.equal(r.writerCalls, 2);
  // A flagged draft costs no judge or score call (F11): both drafts here are flagged.
  assert.equal(r.judgeCalls, 0);
  assert.equal(r.scoreCalls, 0);
  assert.equal(r.versions.length, 1);
  assert.equal(foodHit(delivered(r)), undefined);
  assert.equal(/hotpot/i.test(delivered(r)), false);
});

test('275-A2: hotpot on the first call and clean on the repair ships 3 clean versions after 2 calls', async () => {
  const dirty = edit(mill, (v) => (v.headline = 'Warm hotpot comfort for site crews'));
  const r = await run(mill, [dirty, mill.model_output], PROFILE('construction'));
  assert.equal(r.status, 'done');
  assert.equal(r.writerCalls, 2);
  // Only the clean repair is judged and scored: one call each, not two.
  assert.equal(r.judgeCalls, 1);
  assert.equal(r.scoreCalls, 1);
  assert.equal(r.versions.length, 3);
  assert.equal(foodHit(delivered(r)), undefined);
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
