import { tenantHit } from './tenant-words.js';
// Copy zone T2 (agentfleet-team/fisheraiagent#155): plain-language angle
// labels, purpose-driven frames (internal only), three strategy versions,
// the assumptions line plus at most three questions, literal replacement in
// the comment, and the golden-brief regression suite.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkDraft, checkRevision, memberTextProblem } from '../src/poster/check.js';
import {
  assumptionsSchema,
  copyRequestSchema,
  draftSchema,
  questionSchema,
  versionSchema,
  type CopyResult,
  type ReviseRequest,
} from '../src/poster/contract.js';
import { parseComment } from '../src/poster/comment.js';
import { COPY_GUIDE_BLOCK, COPY_PROMPT_VERSION } from '../src/poster/copyprompt.js';
import { normalizeQuestions } from '../src/poster/guide/checks.js';
import { FRAME_OF, NINE } from '../src/poster/guide/expert.js';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { buildDraftPrompt, SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE } from '../src/poster/prompt.js';
import { fakeProviderFetch, pointsOf, type FakeCall } from './fakes-poster.js';

const GOLDEN_DIR = new URL('./fixtures/poster/golden/', import.meta.url);
const GOLDEN = readdirSync(GOLDEN_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => {
    const raw: unknown = JSON.parse(readFileSync(new URL(f, GOLDEN_DIR), 'utf8'));
    return { file: f, ...goldenShape(raw) };
  });

function goldenShape(raw: unknown): { brief: string; brandText: string; purpose?: string; output: string } {
  assert.ok(typeof raw === 'object' && raw !== null);
  const o = new Map(Object.entries(raw));
  const brief = o.get('brief');
  const brandText = o.get('brand_text');
  const purpose = o.get('purpose');
  assert.equal(typeof brief, 'string');
  assert.equal(typeof brandText, 'string');
  assert.ok(['undefined', 'string'].includes(typeof purpose));
  return {
    brief: String(brief),
    brandText: String(brandText),
    ...(purpose === undefined ? {} : { purpose: String(purpose) }),
    output: JSON.stringify(o.get('model_output')),
  };
}

const KEY = 'SEED-GEMINI-KEY-copy155';
const MODEL = 'gem-model';

function storeWith(texts: string[], calls: FakeCall[], logSink: (line: string) => void = () => undefined): CopyJobStore {
  return new CopyJobStore({
    logSink,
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

async function draftJob(
  brief: string,
  brandText: string,
  texts: string[],
  calls: FakeCall[] = [],
  purpose?: 'conversion' | 'social' | 'brand',
  logSink?: (line: string) => void,
): Promise<CopyJobView> {
  const store = storeWith(texts, calls, logSink);
  const out = store.submit('m', { brief, brand_text: brandText, provider: 'gemini', ...(purpose === undefined ? {} : { purpose }) }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  return finish(store, out.jobId);
}

async function reviseJob(request: Omit<ReviseRequest, 'brand_text' | 'provider'> & { brand_text?: string }, texts: string[], calls: FakeCall[] = [], logSink?: (l: string) => void): Promise<CopyJobView> {
  const store = storeWith(texts, calls, logSink);
  const out = store.submit('m', { provider: 'gemini', brand_text: '', ...request }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  return finish(store, out.jobId);
}

// --- the prompt block and its version ---------------------------------------

// Pin: the hash of the shared block belongs to one version id. Editing the
// block without a new id (and a new pin) fails here, so a version id always
// names one text.
const PINNED: Record<string, string> = {
  'copy-guide-v1c': '798845ff5af5eb69f70c128a3dbcfe8458ed595fe334699609024037f31872d3',
  'copy-guide-v1d': 'f3b3b9dced502af90268aa83ccaa72d34a296bc48c4209872bbef91fe3d683bf',
  'copy-guide-v1e': 'c74672be7fbcdc59a8661e07f2b69822eb605d1c7a21fdd725aacaf3c05cc2a2',
  'copy-guide-v1f': '2943c2049a49a5e7cdbfc0e97a5d4ce5fc94971c5f7157e6eae5211624eb1273',
  'copy-guide-v1g': '39ef16a76c09827055dce01ed13a5e6ca311289aa942221c77f6344ea8807d98',
  'copy-guide-v1h': '868ef04f565a0681c8d3595d694f36ad86e5d6c6ba1827e8a3163efd60f61064',
  'copy-guide-v1i': '89dfb68a9d583566335c31b099b7a910ff0a62c5f937b33a0e8be6bdee5d4865',
  'copy-guide-v1j': '254031f88bd2ad30d337a9be26c39b03e1a13b207e0c12a835d025dca876f3df',
  'copy-guide-v1k': '034fe002de34351087d9b70f27b10d81bb49e39cf3bb647a1fedc2e5171e6184',
  'copy-guide-v1l': '5137a8c42aeac13a1b51ecbc76f99e136b32a9f6132b965583b7ec7a8b65d7cb',
  'copy-guide-v1m': 'f293c40f148fabe60df365f51a57b9a730233b17aab119611a65febb359194fe',
};

test('prompt version: one id names one block text', () => {
  const hash = createHash('sha256').update(COPY_GUIDE_BLOCK, 'utf8').digest('hex');
  assert.equal(hash, PINNED[COPY_PROMPT_VERSION], `block text changed: bump COPY_PROMPT_VERSION and pin ${hash}`);
});

test('prompt: the draft and revise prompts hold the one shared block with all three frames and the Life Force 8', () => {
  for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) {
    assert.ok(system.includes(COPY_GUIDE_BLOCK));
  }
  for (const [purpose, frame] of Object.entries(FRAME_OF)) {
    assert.ok(COPY_GUIDE_BLOCK.includes(frame), frame);
    for (const verb of NINE.ctaVerbs[purpose as keyof typeof FRAME_OF].slice(0, 3)) assert.ok(buildDraftPrompt({ brief: 'x', brand_text: '', purpose: 'conversion', brand_profile: { industry: 'food' } }).includes(verb), verb);
  }
  assert.ok(COPY_GUIDE_BLOCK.includes('Life Force 8'));
});

test('prompt: the request carries no per-tenant prompt field', () => {
  const body = { brief: 'x', brand_text: '', provider: 'gemini', system: 'my own prompt' };
  assert.equal(copyRequestSchema.safeParse(body).success, false);
});

test('purpose: the request takes a known purpose and refuses any other', () => {
  const base = { brief: 'x', brand_text: '', provider: 'gemini' };
  for (const purpose of ['conversion', 'social', 'brand']) {
    assert.equal(copyRequestSchema.safeParse({ ...base, purpose }).success, true, purpose);
  }
  for (const purpose of ['ads', 'Conversion', 3, '']) {
    assert.equal(copyRequestSchema.safeParse({ ...base, purpose }).success, false, JSON.stringify(purpose));
  }
});

// --- member-visible strings hold no internal vocabulary ---------------------

const [FIRST] = GOLDEN;
assert.ok(FIRST, 'golden suite is empty');
const sources = { brief: FIRST.brief, brandText: FIRST.brandText };
const goldenOutput = (over: Record<string, unknown>): string =>
  JSON.stringify({ ...JSON.parse(FIRST.output), ...over });
const goldenVersion = (i: number, over: Record<string, unknown>): string =>
  goldenOutput({ versions: JSON.parse(FIRST.output).versions.map((v: Record<string, unknown>, j: number) => (j === i ? { ...v, ...over } : v)) });
// The five copy fields of a model version — what a `previous` holds.
const asDraft = (i: number) => {
  const { angle: _a, feeling: _f, life_forces: _l, considered: _c, headline_leads: _h, hook: _hkdraft, formula: _fmdraft, selling_points: _spdraft, ...draftRest } = JSON.parse(FIRST.output).versions[i];
  const draft = { ...draftRest, selling_points: pointsOf(JSON.parse(FIRST.output).versions[i]) };
  return draftSchema.parse(draft);
};

test('member terms: the refusal can fail', () => {
  for (const seeded of ['an AIDA flow', 'uses LF8', 'the 4Ps way', 'a framework pick', 'our rubric score']) {
    assert.ok(memberTextProblem(seeded) !== undefined, seeded);
  }
  for (const fine of ['store visit with friends', 'a cozy winter evening']) {
    assert.equal(memberTextProblem(fine), undefined, fine);
  }
});

test('member terms: a label or question holding a framework id is refused', () => {
  for (const [i, bad] of [
    [0, 'the AIDA angle'],
    [1, 'an LF8 play'],
    [2, '4Ps promise first'],
  ] as const) {
    const r = checkDraft(goldenVersion(i, { angle: bad }), sources);
    assert.equal(r.ok === false && r.kind, 'unreadable', bad);
  }
  const r = checkDraft(goldenVersion(0, { feeling: 'drives LF8 comfort' }), sources);
  assert.equal(r.ok === false && r.kind, 'unreadable');
  const q = checkDraft(
    goldenOutput({ questions: [{ field: 'platform', text: 'Which framework should we use?' }] }),
    sources,
  );
  assert.equal(q.ok === false && q.kind, 'unreadable');
});

test('member terms: the member-facing result holds none of them', async () => {
  const view = await draftJob(FIRST.brief, FIRST.brandText, [FIRST.output]);
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  const text = JSON.stringify(view.result);
  for (const bad of [/aida/i, /aidma/i, /\bbab\b/i, /4p'?s/i, /life\s*force/i, /lf\s*-?\s*\d/i, /cashvertising/i, /rubric/i, /framework/i]) {
    assert.ok(!bad.test(text), `${bad} leaked into ${text.slice(0, 200)}`);
  }
});

// --- the three versions ------------------------------------------------------

test('versions: three versions with distinct plain angle labels are required', () => {
  const ok = checkDraft(FIRST.output, sources);
  assert.equal(ok.ok, true);
  assert.equal(ok.versions.length, 3);
  const angles = ok.versions.map((v) => v.angle);
  assert.equal(new Set(angles.map((a) => a.toLowerCase())).size, 3);
  for (const v of ok.versions) {
    assert.equal(versionSchema.safeParse(v).success, true);
    assert.equal('life_forces' in v, false, 'the internal tag must not reach the member');
  }
});

test('versions: duplicate angle labels are refused', () => {
  const same = 'the same approach';
  const r = checkDraft(
    goldenOutput({ versions: JSON.parse(FIRST.output).versions.map((v: Record<string, unknown>) => ({ ...v, angle: same })) }),
    sources,
  );
  assert.equal(r.ok === false && r.kind, 'advisory', 'two versions that share a label is a quality hint, not a gate');
  assert.ok(r.ok === false && r.problems.some((p) => p.includes('angle labels must differ')));
});

test('versions: fewer or more than three is unreadable', () => {
  const versions = JSON.parse(FIRST.output).versions;
  for (const n of [0, 1, 2]) {
    const r = checkDraft(goldenOutput({ versions: versions.slice(0, n) }), sources);
    assert.equal(r.ok === false && r.kind, 'unreadable', `n=${n}`);
  }
  const r = checkDraft(goldenOutput({ versions: [...versions, versions[0]] }), sources);
  assert.equal(r.ok === false && r.kind, 'unreadable', 'n=4');
});

// --- purpose drives the frame ------------------------------------------------

test('purpose: a stated purpose wins over the model and picks the frame', async () => {
  const logs: string[] = [];
  const view = await draftJob(FIRST.brief, FIRST.brandText, [FIRST.output], [], 'social', (l) => logs.push(l));
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.deepEqual(view.result?.assumptions.purpose, { value: 'social', given: true });
  // The frame stays in the logs only — BAB for social.
  const done = logs.find((l) => l.includes('job_done'));
  assert.ok(done);
  assert.match(done ?? '', /"purpose":"social"/);
  assert.match(done ?? '', /"frames":"bab:/);
});

test('purpose: an unstated purpose comes back assumed', async () => {
  const view = await draftJob(FIRST.brief, FIRST.brandText, [FIRST.output]);
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.equal(view.result?.assumptions.purpose.given, false);
});

// --- assumptions and questions ----------------------------------------------

test('assumptions: every field says (you said) or (assumed)', async () => {
  const view = await draftJob(FIRST.brief, FIRST.brandText, [FIRST.output]);
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  const a = view.result?.assumptions;
  assert.ok(a && assumptionsSchema.safeParse(a).success);
  for (const f of ['purpose', 'audience', 'platform'] as const) assert.equal(typeof a?.[f].given, 'boolean');
});

test('questions: only for fields still assumed, canonical order, at most three', () => {
  const all = [
    { field: 'platform', text: 'Where?' },
    { field: 'purpose', text: 'What for?' },
    { field: 'audience', text: 'Who?' },
  ] as const;
  const assumptions = {
    purpose: { value: 'conversion', given: true },
    audience: { value: 'parents', given: false },
    platform: { value: 'a flyer', given: false },
  } as const;
  const kept = normalizeQuestions(all.map((q) => questionSchema.parse(q)), assumptionsSchema.parse(assumptions));
  assert.deepEqual(
    kept.map((q) => q.field),
    ['audience', 'platform'],
  );
  const r = checkDraft(goldenOutput({ questions: all }), { ...sources, givenPurpose: 'conversion' });
  assert.equal(r.ok, true);
  // A purpose question is dropped when the request already gave the purpose.
  assert.ok(!r.questions.some((q) => q.field === 'purpose'));
});

test('questions: none are asked about a field the member gave', async () => {
  const out = JSON.parse(FIRST.output);
  out.questions = [
    { field: 'purpose', text: 'What should this do?' },
    { field: 'audience', text: 'Who for?' },
  ];
  const view = await draftJob(FIRST.brief, FIRST.brandText, [JSON.stringify(out)], [], 'brand');
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.ok(!(view.result?.questions ?? []).some((q) => q.field === 'purpose'));
});

// --- the facts rule still holds ---------------------------------------------

test('facts rule: a draft without the agreed shape is unreadable', () => {
  const { versions: _v, ...noVersions } = JSON.parse(FIRST.output);
  assert.equal(checkDraft(JSON.stringify(noVersions), sources).ok, false);
  const noAngle = JSON.parse(FIRST.output);
  delete noAngle.versions[0].angle;
  assert.equal(checkDraft(JSON.stringify(noAngle), sources).ok === false, true);
  const badDrivers = goldenVersion(0, { life_forces: [1, 2, 3] });
  assert.equal(checkDraft(badDrivers, sources).ok, false);
});

test('facts rule: a life-force claim cannot add a fact to the copy', () => {
  const r = checkDraft(
    goldenVersion(0, {
      headline: 'The number 1 tea, loved by 9000 drinkers',
      body: 'Winners drink Tidewater Tea. Rated best by Kyoto Tea Guild; see https://tidewater.example.',
      life_forces: [6, 8],
      considered: [6, 8, 5],
      headline_leads: 6,
    }),
    sources,
  );
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'unsupported');
  assert.deepEqual(r.candidate.unsupported, [0]);
  const text = r.problems.join('\n').toLowerCase();
  for (const fact of ['9000', 'kyoto', 'tidewater.example']) assert.ok(text.includes(fact), `not caught: ${fact}`);
});

// --- literal replacement ------------------------------------------------------

test('comment parse: a field name sets a literal replacement, a number answers a question, the rest is direction', () => {
  const questions = [{ field: 'platform' as const, text: 'Where?' }];
  const p = parseComment('headline: Autumn mugs\n1: Instagram\nmake the sub warmer', questions);
  assert.deepEqual(p.replacements, { headline: 'Autumn mugs' });
  assert.deepEqual([...p.answers.entries()], [['platform', 'Instagram']]);
  assert.equal(p.direction, 'make the sub warmer');
  // Full-width colon and Chinese field names work the same way.
  const zh = parseComment('主標題：秋日杯款', []);
  assert.deepEqual(zh.replacements, { headline: '秋日杯款' });
  assert.equal(zh.direction, '');
  // A number without a pending question is direction, not an answer.
  const stray = parseComment('3: something', []);
  assert.equal(stray.answers.size, 0);
  assert.equal(stray.direction, '3: something');
});

test('literal replacement: a field-naming comment sets the field verbatim with zero model calls', async () => {
  const calls: FakeCall[] = [];
  const prev = asDraft(0);
  const view = await reviseJob(
    { brief: FIRST.brief, previous: prev, angle: 'a cozy winter evening', feeling: 'comfort and quiet', comment: 'headline: A warmer cup for winter' },
    [],
    calls,
  );
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.equal(calls.length, 0, 'no model call for a literal replacement');
  const version = view.result?.versions[0];
  assert.ok(version);
  assert.equal(version.headline, 'A warmer cup for winter');
  // Byte-identical elsewhere.
  const { angle: _a, feeling: _f, ...draft } = version;
  assert.deepEqual(draft, { ...prev, headline: 'A warmer cup for winter' });
  assert.equal(version.angle, 'a cozy winter evening');
});

test('literal replacement: selling points take a pipe list verbatim', async () => {
  const calls: FakeCall[] = [];
  const prev = asDraft(0);
  const view = await reviseJob(
    { brief: FIRST.brief, previous: prev, comment: 'selling_points: one | two | three' },
    [],
    calls,
  );
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.equal(calls.length, 0);
  assert.deepEqual(view.result?.versions[0]?.selling_points, ['one', 'two', 'three']);
});

test('literal replacement: replacements win over model changes when a direction rides along', async () => {
  const calls: FakeCall[] = [];
  const prev = asDraft(0);
  const view = await reviseJob(
    {
      brief: FIRST.brief,
      previous: prev,
      comment: 'headline: A warmer cup for winter\nmake the sub friendlier',
    },
    [JSON.stringify({ changes: { headline: 'Model wrote this', sub: 'A friendlier line' } })],
    calls,
  );
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.equal(calls.length, 1, 'a direction goes to the model');
  assert.equal(view.result?.versions[0]?.headline, 'A warmer cup for winter', 'the member text wins');
  assert.equal(view.result?.versions[0]?.sub, 'A friendlier line');
});

test('literal replacement: an invalid field value fails the job, it is not repaired', async () => {
  const prev = asDraft(0);
  const long = 'x'.repeat(121);
  const view = await reviseJob({ brief: FIRST.brief, previous: prev, comment: `headline: ${long}` }, []);
  assert.equal(view.status, 'failed');
  assert.equal(view.error?.code, 'invalid_request');
});

// --- numbered answers ---------------------------------------------------------

test('numbered answer: answers alone run the draft node, mark the field given and drop its question', async () => {
  const calls: FakeCall[] = [];
  const prev = asDraft(0);
  const prior = {
    purpose: { value: 'conversion', given: true },
    audience: { value: 'parents', given: true },
    platform: { value: 'a flyer', given: false },
  };
  const view = await reviseJob(
    {
      brief: FIRST.brief,
      brand_text: FIRST.brandText,
      previous: prev,
      assumptions: assumptionsSchema.parse(prior),
      questions: [{ field: 'platform', text: 'Where will it run?' }],
      comment: '1: Instagram',
    },
    [FIRST.output],
    calls,
  );
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.equal(calls.length, 1);
  assert.equal(view.result?.versions.length, 3, 'a new round of three versions');
  assert.deepEqual(view.result?.assumptions.platform, { value: 'Instagram', given: true });
  assert.ok(!(view.result?.questions ?? []).some((q) => q.field === 'platform'));
  // The draft prompt froze the answer into the brief; no previous draft went in.
  const body = calls.at(-1)?.body ?? '';
  assert.ok(body.includes('The member already answered'), body.slice(0, 400));
  assert.ok(body.includes('Instagram'), body.slice(0, 400));
  assert.ok(!body.includes('<previous_draft>'), 'the draft node, not the revise prompt');
});

// --- revisions keep the labels -----------------------------------------------

const PREV_VERSION = JSON.parse(FIRST.output).versions[0] as Record<string, unknown>;
const { life_forces: _lf, considered: _lc, headline_leads: _lh, hook: _lhk, formula: _lfm, selling_points: _lsp, angle: PREV_ANGLE, feeling: PREV_FEELING, ...PREV_DRAFT_REST } = PREV_VERSION;
const PREV_DRAFT = { ...PREV_DRAFT_REST, selling_points: pointsOf(PREV_VERSION as { selling_points: { feature: string; benefit: string }[] }) };
const revSources = {
  ...sources,
  comment: 'Punch up the headline.',
  previous: PREV_DRAFT,
  angle: PREV_ANGLE as string,
  feeling: PREV_FEELING as string,
  assumptions: { purpose: { value: 'conversion' as const, given: true }, audience: { value: 'parents', given: false }, platform: { value: 'a flyer', given: false } },
  questions: [{ field: 'audience' as const, text: 'Who?' }],
  lockedFields: new Set(),
  replacements: {},
};
const patch = (extra: Record<string, unknown>) => JSON.stringify({ changes: { headline: 'A warmer cup for winter' }, ...extra });

test('revision: the labels carry over unless the patch replaces them', () => {
  const kept = checkRevision(patch({}), revSources);
  assert.equal(kept.ok && kept.versions[0]?.angle, PREV_ANGLE);
  const changed = checkRevision(patch({ angle: 'a gift for someone', feeling: 'care' }), revSources);
  assert.equal(changed.ok && changed.versions[0]?.angle, 'a gift for someone');
});

test('revision: a member-given replacement text is verbatim in the merged draft', () => {
  const r = checkRevision(patch({}), { ...revSources, replacements: { cta: 'Order your tin today' } });
  assert.equal(r.ok && r.versions[0]?.cta, 'Order your tin today');
});

test('revision: a new fact the sources lack is still refused', () => {
  const r = checkRevision(patch({ changes: { headline: 'Voted best by 5000 parents' } }), revSources);
  assert.equal(r.ok === false && r.kind, 'invented');
});

test('revision job: one version comes back with the merged draft and the prompt version', async () => {
  const calls: FakeCall[] = [];
  const view = await reviseJob(
    {
      brief: FIRST.brief,
      brand_text: FIRST.brandText,
      previous: draftSchema.parse(PREV_DRAFT),
      angle: PREV_ANGLE as string,
      feeling: PREV_FEELING as string,
      comment: 'Punch up the headline.',
    },
    [JSON.stringify({ changes: { headline: 'A warmer cup for winter' }, life_forces: [5], considered: [5, 2, 7], headline_leads: 5 })],
    calls,
  );
  assert.equal(view.status, 'done', JSON.stringify(view.error));
  assert.equal(view.result?.versions.length, 1);
  assert.equal(view.result?.versions[0]?.headline, 'A warmer cup for winter');
  assert.equal(view.result?.prompt_version, COPY_PROMPT_VERSION);
  assert.ok((calls.at(-1)?.body ?? '').includes('<assumptions>'));
});

// --- golden briefs: the copy regression suite --------------------------------

const ACTION_VERBS = new Set([
  'order', 'book', 'bring', 'buy', 'call', 'visit', 'shop', 'try', 'join', 'start', 'get', 'reserve', 'send', 'sign', 'see', 'discover', 'claim', 'find', 'pick', 'taste',
  'share', 'tag', 'save', 'follow', 'comment', 'meet', 'learn', 'explore', 'give',
]);
export const isAction = (cta: string): boolean => ACTION_VERBS.has((cta.trim().split(/\s+/)[0] ?? '').toLowerCase());

test('golden: the suite has six briefs across six industries', () => {
  assert.equal(GOLDEN.length, 6);
});

test('golden: the CTA test can fail', () => {
  assert.equal(isAction('Order your winter tin'), true);
  assert.equal(isAction('Our winter tin'), false);
  assert.equal(isAction(''), false);
});

test('golden: the client-data scan can fail', () => {
  const scan = (text: string): boolean => tenantHit(text) !== undefined || /\bdu\b|hotpot/i.test(text);
  assert.equal(scan('a seeded hotpot line'), true);
  for (const g of GOLDEN) assert.equal(scan(readFileSync(new URL(g.file, GOLDEN_DIR), 'utf8')), false, g.file);
});

const seenPurposes = new Set<string>();

for (const g of GOLDEN) {
  test(`golden ${g.file}: three labeled versions, assumptions, questions, facts pass`, async () => {
    const calls: FakeCall[] = [];
    const view = await draftJob(g.brief, g.brandText, [g.output], calls, g.purpose as 'conversion' | 'social' | 'brand' | undefined);
    assert.equal(view.status, 'done', JSON.stringify(view.error));
    const result: CopyResult | undefined = view.result;
    assert.ok(result);
    seenPurposes.add(result.assumptions.purpose.value);
    assert.equal(result.versions.length, 3);
    const angles = result.versions.map((v) => v.angle);
    assert.equal(new Set(angles.map((a) => a.toLowerCase())).size, 3, 'the versions differ by strategy');
    for (const v of result.versions) {
      const { angle, feeling, adjust, hints, note, ...draft } = v;
      assert.equal(draftSchema.safeParse(draft).success, true);
      assert.ok(isAction(v.cta), v.cta);
    }
    for (const q of result.questions) {
      assert.equal(questionSchema.safeParse(q).success, true);
      assert.equal(result.assumptions[q.field].given, false, `question asked on a given field: ${q.field}`);
    }
    assert.ok(result.questions.length <= 3);
    assert.equal(result.prompt_version, COPY_PROMPT_VERSION);
    assert.equal(calls.length, 1, 'one model call, no repair');
    assert.ok((calls[0]?.body ?? '').includes('Life Force 8'));
  });
}

test('golden: the suite covered every purpose', () => {
  assert.deepEqual([...seenPurposes].sort(), ['brand', 'conversion', 'social']);
});

test('golden: an invented fact under a strong drive is repaired once, then its version is withheld', async () => {
  const g = GOLDEN[0];
  assert.ok(g);
  const bad = goldenVersion(0, { cta: 'Order now and save 40%' });
  const view = await draftJob(g.brief, g.brandText, [bad, bad]);
  assert.equal(view.status, 'done');
  assert.equal(view.result?.versions.length, 2);
  assert.ok(!JSON.stringify(view.result).includes('40%'));
});
