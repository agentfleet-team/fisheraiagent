// Copy zone T1 (agentfleet-team/fisheraiagent#150): AIDA + Life Force 8 copy
// strategy, the versioned prompt block, and the golden-brief regression suite
// against the fake provider.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkDraft, checkRevision } from '../src/poster/check.js';
import { copyRequestSchema, draftSchema, strategySchema, type CopyResult } from '../src/poster/contract.js';
import { COPY_PROMPT_VERSION, COPY_STRATEGY_BLOCK, LIFE_FORCE_NAMES } from '../src/poster/copyprompt.js';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE } from '../src/poster/prompt.js';
import { fakeProviderFetch, type FakeCall } from './fakes-poster.js';

const GOLDEN_DIR = new URL('./fixtures/poster/golden/', import.meta.url);
const GOLDEN = readdirSync(GOLDEN_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => {
    const raw: unknown = JSON.parse(readFileSync(new URL(f, GOLDEN_DIR), 'utf8'));
    return { file: f, ...goldenShape(raw) };
  });

function goldenShape(raw: unknown): { brief: string; brandText: string; output: string } {
  assert.ok(typeof raw === 'object' && raw !== null);
  const o = new Map(Object.entries(raw));
  const brief = o.get('brief');
  const brandText = o.get('brand_text');
  assert.equal(typeof brief, 'string');
  assert.equal(typeof brandText, 'string');
  return { brief: String(brief), brandText: String(brandText), output: JSON.stringify(o.get('model_output')) };
}

const KEY = 'SEED-GEMINI-KEY-copy150';
const MODEL = 'gem-model';

function storeWith(texts: string[], calls: FakeCall[]): CopyJobStore {
  return new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: MODEL,
        fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts, calls }, MODEL),
      }),
  });
}

async function finish(store: CopyJobStore, id: string): Promise<CopyJobView> {
  for (let i = 0; i < 200; i += 1) {
    const view = store.get('m', id);
    if (view && (view.status === 'done' || view.status === 'failed')) return view;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('job did not finish');
}

async function draftJob(brief: string, brandText: string, texts: string[], calls: FakeCall[] = []): Promise<CopyJobView> {
  const store = storeWith(texts, calls);
  const out = store.submit('m', { brief, brand_text: brandText, provider: 'gemini' }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  return finish(store, out.jobId);
}

// --- the prompt block and its version ---------------------------------------

// Pin: the hash of the shared block belongs to one version id. Editing the
// block without a new id (and a new pin) fails here, so a version id always
// names one text.
const PINNED: Record<string, string> = {
  'copy-aida-lf8-v1': 'b054555b74cf92bdaa34d2a9c5047d1b46bf2d5dbc56bc48904cd8995add0781',
};

test('prompt version: one id names one block text', () => {
  const hash = createHash('sha256').update(COPY_STRATEGY_BLOCK, 'utf8').digest('hex');
  assert.equal(hash, PINNED[COPY_PROMPT_VERSION], `block text changed: bump COPY_PROMPT_VERSION and pin ${hash}`);
});

test('prompt: the draft and revise prompts hold the one shared block with AIDA and all eight drives', () => {
  for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) {
    assert.ok(system.includes(COPY_STRATEGY_BLOCK));
  }
  assert.ok(COPY_STRATEGY_BLOCK.includes('AIDA'));
  assert.equal(Object.keys(LIFE_FORCE_NAMES).length, 8);
  for (const name of Object.values(LIFE_FORCE_NAMES)) assert.ok(COPY_STRATEGY_BLOCK.includes(name), name);
});

test('prompt: the request carries no per-tenant prompt field', () => {
  const body = { brief: 'x', brand_text: '', provider: 'gemini', system: 'my own prompt' };
  assert.equal(copyRequestSchema.safeParse(body).success, false);
});

// --- strategy schema ---------------------------------------------------------

test('strategy schema: AIDA, one or two distinct drives from 1 to 8, a rationale', () => {
  const ok = { framework: 'AIDA', life_forces: [3, 4], rationale: 'Why.' };
  assert.equal(strategySchema.safeParse(ok).success, true);
  assert.equal(strategySchema.safeParse({ ...ok, life_forces: [3] }).success, true);
  const bad = [
    { ...ok, framework: 'PAS' },
    { ...ok, life_forces: [] },
    { ...ok, life_forces: [1, 2, 3] },
    { ...ok, life_forces: [9] },
    { ...ok, life_forces: [0] },
    { ...ok, life_forces: [2, 2] },
    { ...ok, life_forces: [1.5] },
    { ...ok, rationale: '' },
    { ...ok, extra: 1 },
    { framework: 'AIDA', life_forces: [1] },
  ];
  for (const s of bad) assert.equal(strategySchema.safeParse(s).success, false, JSON.stringify(s));
});

// --- the facts rule still holds ---------------------------------------------

const [FIRST] = GOLDEN;
assert.ok(FIRST, 'golden suite is empty');
const sources = { brief: FIRST.brief, brandText: FIRST.brandText };
const goldenOutput = (over: Record<string, unknown>): string => JSON.stringify({ ...JSON.parse(FIRST.output), ...over });

test('facts rule: a draft without a strategy, or with a bad one, is unreadable', () => {
  const { strategy: _s, ...noStrategy } = JSON.parse(FIRST.output);
  assert.equal(checkDraft(JSON.stringify(noStrategy), sources).ok, false);
  const r = checkDraft(goldenOutput({ strategy: { framework: 'AIDA', life_forces: [1, 2, 3], rationale: 'x' } }), sources);
  assert.equal(r.ok === false && r.kind, 'unreadable');
});

test('facts rule: a life-force claim cannot add a fact to the copy', () => {
  // Driver 6 (winning) invites "number one" and an award; driver 3 invites a guarantee number.
  const r = checkDraft(
    goldenOutput({
      headline: 'The number 1 tea, loved by 9000 drinkers',
      body: 'Winners drink Tidewater Tea. Rated best by Kyoto Tea Guild; see https://tidewater.example.',
      strategy: { framework: 'AIDA', life_forces: [6, 8], rationale: 'Being superior and social approval.' },
    }),
    sources,
  );
  assert.equal(r.ok === false && r.kind, 'invented');
  if (r.ok) return;
  const text = r.problems.join('\n').toLowerCase();
  for (const fact of ['9000', 'kyoto', 'tidewater.example']) assert.ok(text.includes(fact), `not caught: ${fact}`);
});

test('facts rule: a life-force claim cannot add a fact through the rationale', () => {
  const r = checkDraft(
    goldenOutput({
      strategy: {
        framework: 'AIDA',
        life_forces: [3],
        rationale: 'Frees buyers from fear with a 30 day guarantee from Bluebird Labs.',
      },
    }),
    sources,
  );
  assert.equal(r.ok === false && r.kind, 'invented');
  if (r.ok) return;
  const text = r.problems.join('\n').toLowerCase();
  assert.ok(text.includes('30') && text.includes('bluebird'), text);
});

test('facts rule: the framework terms in a rationale are not facts', () => {
  const r = checkDraft(
    goldenOutput({
      strategy: { framework: 'AIDA', life_forces: [5], rationale: 'It follows the AIDA flow and a Life Force 8 drive: comfortable living.' },
    }),
    sources,
  );
  assert.equal(r.ok, true);
});

// --- revisions keep the strategy --------------------------------------------

const { strategy: PREV_STRATEGY, ...PREV } = JSON.parse(FIRST.output);
const revSources = { ...sources, comment: 'Punch up the headline.', previous: PREV, previousStrategy: PREV_STRATEGY };
const patch = (extra: Record<string, unknown>) => JSON.stringify({ changes: { headline: 'A warmer cup for winter' }, ...extra });

test('revision: the strategy is kept unless the patch replaces it', () => {
  const kept = checkRevision(patch({}), revSources);
  assert.equal(kept.ok && JSON.stringify(kept.strategy), JSON.stringify(PREV_STRATEGY));
  const next = { framework: 'AIDA', life_forces: [7], rationale: 'A gift for someone you care for.' };
  const changed = checkRevision(patch({ strategy: next }), { ...revSources, comment: 'Make it a gift angle.' });
  assert.equal(changed.ok && JSON.stringify(changed.strategy), JSON.stringify(next));
});

test('revision: a version made before stage 3 gets its strategy from the patch, or is unreadable', () => {
  const old = { ...revSources, previousStrategy: undefined };
  assert.equal(checkRevision(patch({}), old).ok, false);
  const withOne = checkRevision(patch({ strategy: PREV_STRATEGY }), old);
  assert.equal(withOne.ok, true);
});

test('revision: a new strategy cannot add a fact', () => {
  const r = checkRevision(patch({ strategy: { framework: 'AIDA', life_forces: [6], rationale: 'Be first, 500 buyers agree.' } }), revSources);
  assert.equal(r.ok === false && r.kind, 'invented');
});

test('revision job: the strategy and the prompt version come back with the merged draft', async () => {
  const calls: FakeCall[] = [];
  const store = storeWith([JSON.stringify({ changes: { headline: 'A warmer cup for winter' } })], calls);
  const out = store.submit(
    'm',
    { ...sources, brand_text: FIRST.brandText, provider: 'gemini', previous: draftSchema.parse(PREV), strategy: PREV_STRATEGY, comment: 'Punch up the headline.' },
    KEY,
  );
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') return;
  const view = await finish(store, out.jobId);
  assert.equal(view.status, 'done');
  assert.equal(view.result?.headline, 'A warmer cup for winter');
  assert.deepEqual(view.result?.strategy, PREV_STRATEGY);
  assert.equal(view.result?.prompt_version, COPY_PROMPT_VERSION);
  assert.ok((calls.at(-1)?.body ?? '').includes('<previous_strategy>'));
});

// --- golden briefs: the copy regression suite -------------------------------

const ACTION_VERBS = new Set([
  'order', 'book', 'bring', 'buy', 'call', 'visit', 'shop', 'try', 'join', 'start', 'get', 'reserve', 'send', 'sign', 'see', 'discover', 'claim', 'find', 'pick', 'taste',
]);
export const isAction = (cta: string): boolean => ACTION_VERBS.has((cta.trim().split(/\s+/)[0] ?? '').toLowerCase());

test('golden: the suite has three briefs', () => {
  assert.equal(GOLDEN.length, 3);
});

test('golden: the CTA test can fail', () => {
  assert.equal(isAction('Order your winter tin'), true);
  assert.equal(isAction('Our winter tin'), false);
  assert.equal(isAction(''), false);
});

test('golden: the client-data scan can fail', () => {
  const scan = (text: string): boolean => /caguo|\bdu\b|hotpot/i.test(text);
  assert.equal(scan('a seeded CAGUO hotpot line'), true);
  for (const g of GOLDEN) assert.equal(scan(readFileSync(new URL(g.file, GOLDEN_DIR), 'utf8')), false, g.file);
});

for (const g of GOLDEN) {
  test(`golden ${g.file}: schema, 1-2 life forces, action CTA, prompt version, facts pass`, async () => {
    const calls: FakeCall[] = [];
    const view = await draftJob(g.brief, g.brandText, [g.output], calls);
    assert.equal(view.status, 'done', JSON.stringify(view.error));
    const result: CopyResult | undefined = view.result;
    assert.ok(result);
    const { strategy, prompt_version, ...draft } = result;
    assert.equal(draftSchema.safeParse(draft).success, true);
    assert.equal(strategySchema.safeParse(strategy).success, true);
    assert.ok(strategy.life_forces.length >= 1 && strategy.life_forces.length <= 2);
    assert.ok(isAction(draft.cta), draft.cta);
    assert.equal(prompt_version, COPY_PROMPT_VERSION);
    assert.equal(calls.length, 1, 'one model call, no repair');
    assert.ok((calls[0]?.body ?? '').includes('Life Force 8'));
  });
}

test('golden: an invented fact under a strong drive is repaired once, then refused', async () => {
  const g = GOLDEN[0];
  assert.ok(g);
  const bad = goldenOutput({ cta: 'Order now and save 40%' });
  const view = await draftJob(g.brief, g.brandText, [bad, bad]);
  assert.equal(view.status, 'failed');
  assert.equal(view.error?.code, 'invented_fact');
});
