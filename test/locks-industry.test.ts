import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { approvedCopyHash, parseImageJobRequest, type BrandProfile, type CopyDraft } from '../src/poster/contract.js';
import { joinReplyParts, replyProblems, type ReplyParts } from '../src/poster/guide/replycheck.js';
import { memberWords } from '../src/poster/guide/replystyle.js';
import { ImageJobStore } from '../src/poster/imagejobs.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { CopyJobStore } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { fakeImageProviderFetch, fakeProviderFetch, type FakeCall, type FakeImageCall } from './fakes-poster.js';
import { assertNoFood, foodHit } from './industry-food.js';
import { TEST_PICTURE_B64 } from './poster-image-helpers.js';

const GOLDEN_DIR = new URL('./fixtures/poster/golden/', import.meta.url);
const millRaw = JSON.parse(readFileSync(new URL('mill.json', GOLDEN_DIR), 'utf8'));
const KEY = 'SEED-GEMINI-KEY-locks-industry';
const MODEL = 'gem-model';
const OAI_KEY = 'SEED-OPENAI-KEY-locks-industry';
const OAI_MODEL = 'oai-img-model';

const PROFILE: BrandProfile = {
  name: 'Northspan Formwork',
  industry: 'construction',
  products: [{ name: 'reusable steel wall frames', contents: ['square corners', 'tight pins'] }],
  audience: [{ name: 'site crews who pour walls' }],
};

const REPLY_PARTS: ReplyParts = {
  reflect:
    'You asked for Northspan Formwork reusable steel wall frames, and the 48-hour hire is the offer your brief names.',
  insight:
    'Site crews care about a square wall on the pour because a second set of frames costs a day they do not have.',
  action: 'I led the headline with the square wall and kept the 48-hour hire in the sub.',
  next: 'Would you like a shorter headline, or should I keep the hire window in view?',
};

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test('lock: recorded golden briefs cover six invented industries', async () => {
  const files = readdirSync(GOLDEN_DIR).filter((f) => f.endsWith('.json')).sort();
  assert.deepEqual(files, ['bike.json', 'mill.json', 'press.json', 'studio.json', 'tea.json', 'tutor.json']);
  const fixtures = files.map((f) => JSON.parse(readFileSync(new URL(f, GOLDEN_DIR), 'utf8')));
  assert.match(fixtures[0].brand_text ?? '', /Northgate Bike Repair/);
  assert.match(fixtures[1].brand_text ?? '', /Northspan Formwork/);
  assert.match(fixtures[2].brand_text ?? '', /Kestrel Bracket Works/);
  assert.match(fixtures[3].brand_text ?? '', /Alder Lane Interiors/);
  assert.match(fixtures[4].brand_text ?? '', /Tidewater Tea/);
  assert.match(fixtures[5].brand_text ?? '', /Brightpath Tutoring/);

  for (const fx of fixtures) {
    const calls: FakeCall[] = [];
    const store = new CopyJobStore({
      logSink: () => undefined,
      modelFactory: (provider, apiKey) =>
        createCopyModel({
          provider,
          apiKey,
          model: MODEL,
          fetchImpl: fakeProviderFetch(
            { provider: 'gemini', apiKey: KEY, texts: [JSON.stringify(fx.model_output)], calls },
            MODEL,
          ),
        }),
    });
    const out = store.submit(
      'm',
      { provider: 'gemini', brief: fx.brief, brand_text: fx.brand_text, purpose: fx.purpose },
      KEY,
    );
    assert.equal(out.kind, 'accepted');
    if (out.kind !== 'accepted') throw new Error('not accepted');
    let view = store.get('m', out.jobId);
    for (let i = 0; i < 400 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      view = store.get('m', out.jobId);
    }
    assert.equal(view?.status, 'done', JSON.stringify(view?.error));
    assert.equal(view?.result?.versions.length, 3);
  }
});

type Raw = typeof millRaw;
interface JobSpec {
  raw: Raw;
  profile: BrandProfile;
  parts: ReplyParts;
  // A food word seeded in the fake model output to prove the engine refuses it (rule 57,
  // #275). The copy seed rides in the first version's sub on every writer call; the
  // reply seed rides in the model reply's insight. The engine repairs once, then ships
  // the brief-built fallback (copy) or its own line (reply), so no seed is delivered.
  seedCopy?: string;
  seedReply?: string;
}

const waitFor = async <T>(read: () => T, done: (v: T) => boolean, rounds: number): Promise<T> => {
  let v = read();
  for (let i = 0; i < rounds && !done(v); i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    v = read();
  }
  return v;
};

interface Surfaces {
  copyText: string;
  reply: string | undefined;
  writerCalls: number;
  hints: string;
  prompt: string;
}

// Runs the copy job with a fake provider and returns the settled view, the writer calls and the versions.
const runCopyJob = async (spec: JobSpec) => {
  const { raw, profile } = spec;
  const { parts } = spec;
  const output = JSON.parse(JSON.stringify(raw.model_output));
  const seededParts: ReplyParts = spec.seedReply === undefined ? parts : { ...parts, insight: `${parts.insight.replace(/\.$/, '')} (${spec.seedReply}).` };
  if (spec.seedCopy !== undefined) output.versions[0].sub = `${output.versions[0].sub} ${spec.seedCopy}`;
  const calls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: MODEL,
        fetchImpl: fakeProviderFetch(
          { provider: 'gemini', apiKey: KEY, texts: [JSON.stringify({ ...output, reply: joinReplyParts(seededParts, 'en') })], calls },
          MODEL,
        ),
      }),
  });
  const out = store.submit(
    'm',
    { provider: 'gemini', brief: raw.brief, brand_text: raw.brand_text, purpose: raw.purpose, brand_profile: profile },
    KEY,
  );
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  const settled = await waitFor(() => store.get('m', out.jobId), (v) => !v || v.status === 'done' || v.status === 'failed', 400);
  const view = await waitFor(
    () => store.get('m', out.jobId) ?? settled,
    (v) => v?.status !== 'done' || v.result?.reply !== undefined,
    200,
  );
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  return { view, writerCalls: calls.length, versions: view?.result?.versions ?? [] };
};

// A refused copy seed ships the one brief-built fallback version, which no image template
// reads: this path asserts the copy, the reply, the hints and the writer calls, and does not
// build an image request.
const runRefusedJob = async (spec: JobSpec): Promise<Surfaces> => {
  const { view, writerCalls, versions } = await runCopyJob(spec);
  assert.equal(versions.length, 1);
  for (const ver of versions) {
    assert.ok(ver.headline.length > 0);
    assert.ok(ver.cta.length > 0);
  }
  return { copyText: JSON.stringify(versions), reply: view?.result?.reply, writerCalls, hints: JSON.stringify(view?.result?.hints ?? []), prompt: '' };
};

// Runs one industry through both job stores with fake providers and returns
// every delivered surface the lock scans.
const runIndustryJob = async (spec: JobSpec): Promise<Surfaces> => {
  const { raw, profile } = spec;
  const { view, writerCalls, versions } = await runCopyJob(spec);
  assert.equal(versions.length, 3);
  for (const ver of versions) {
    assert.ok(ver.headline.length > 0);
    assert.ok(ver.cta.length > 0);
    assert.ok(ver.selling_points.length > 0);
  }
  const v = versions[0];
  assert.ok(v);
  const copy: CopyDraft = { headline: v.headline, sub: v.sub, body: v.body, selling_points: v.selling_points, cta: v.cta };
  const request = parseImageJobRequest({
    copy,
    approved_hash: approvedCopyHash(copy),
    brief: raw.brief,
    brand_text: raw.brand_text,
    provider: 'openai',
    brand_profile: profile,
  });
  assert.ok(request);
  const imageCalls: FakeImageCall[] = [];
  const imageStore = new ImageJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createImageModel({
        provider,
        apiKey,
        model: OAI_MODEL,
        fetchImpl: fakeImageProviderFetch(
          { provider: 'openai', apiKey: OAI_KEY, images: [TEST_PICTURE_B64], calls: imageCalls },
          OAI_MODEL,
        ),
      }),
  });
  const imgOut = imageStore.submit('m', request, OAI_KEY);
  assert.equal(imgOut.kind, 'accepted');
  if (imgOut.kind !== 'accepted') throw new Error('image not accepted');
  const imgView = await waitFor(
    () => imageStore.get('m', imgOut.jobId),
    (x) => !x || x.status === 'done' || x.status === 'failed',
    400,
  );
  assert.equal(imgView?.status, 'done', JSON.stringify(imgView?.error));
  assert.equal(imageCalls.length, 1);
  const parsedBody = JSON.parse(imageCalls[0]?.body ?? '{}') as { prompt?: string };
  assert.equal(typeof parsedBody.prompt, 'string');
  assert.equal(imgView?.result?.mime_type, 'image/png');
  const pngBuf = Buffer.from(imgView?.result?.png ?? '', 'base64');
  assert.deepEqual(pngBuf.subarray(0, 8), PNG_MAGIC);
  return {
    copyText: JSON.stringify(versions),
    reply: view?.result?.reply,
    writerCalls,
    hints: JSON.stringify(view?.result?.hints ?? []),
    // Member-supplied text is never scanned: the prompt carries the brief and the brand text verbatim.
    prompt: [raw.brief, raw.brand_text].reduce((text: string, member: string) => text.split(member).join(' '), parsedBody.prompt ?? ''),
  };
};

// The surfaces that hold food vocabulary, named.
const foodSurfaces = (s: Surfaces): string[] =>
  (
    [
      ['delivered copy', s.copyText],
      ['delivered reply', s.reply ?? ''],
      ['delivered hints', s.hints],
      ['captured provider image request', s.prompt],
    ] as const
  )
    .filter(([, text]) => foodHit(text) !== undefined)
    .map(([name]) => name);

const assertCleanSurfaces = (s: Surfaces): void => {
  assert.equal(typeof s.reply, 'string');
  assertNoFood(s.copyText, 'delivered copy');
  assertNoFood(s.reply ?? '', 'delivered reply');
  assertNoFood(s.hints, 'delivered hints');
  assertNoFood(s.prompt, 'captured provider image request');
};

const CONSTRUCTION: JobSpec = { raw: millRaw, profile: PROFILE, parts: REPLY_PARTS };

test('lock: a seeded food term is caught; construction copy, reply and image request stay clean', async () => {
  assert.ok(foodHit('seeded hotpot line'), 'the copy seed must be caught');
  assert.ok(foodHit('a tea shop line'), 'the reply seed must be caught');
  assert.ok(foodHit('draw the food stall'), 'the image-request seed must be caught');
  assert.equal(foodHit('reusable steel wall frames on a square pour'), undefined);

  const s = await runIndustryJob(CONSTRUCTION);
  assertCleanSurfaces(s);
  const copyText = s.copyText;
  assert.deepEqual(
    replyProblems(s.reply ?? '', {
      locale: 'en',
      memberSource: `${millRaw.brief}\n${millRaw.brand_text}`,
      words: memberWords(millRaw.brief, PROFILE),
      profile: PROFILE,
      versionText: copyText,
    }),
    [],
  );
  assert.match(s.prompt, /Northspan Formwork|reusable steel wall frames|square/);
});

test('lock: a seeded portion or 口感 in construction copy is caught', async () => {
  // 口感 is an engine term: the writer is called again, and the fallback ships (rule 57, #275).
  // The image request is not checked for a refused seed: the fallback version feeds no image template.
  const refused = await runRefusedJob({ ...CONSTRUCTION, seedCopy: '口感' });
  assert.equal(refused.writerCalls, 2);
  assert.deepEqual(foodSurfaces(refused), []);
  // portion is left out of the engine list on purpose (it is ordinary copy: "a portion of every hire"):
  // it ships as written after one writer call. The seed oracle above still catches it.
  const portion = await runIndustryJob({ ...CONSTRUCTION, seedCopy: 'portion' });
  assert.equal(portion.writerCalls, 1);
  assert.ok(foodSurfaces(portion).includes('delivered copy'));
});

const MANUFACTURING: JobSpec = {
  raw: JSON.parse(readFileSync(new URL('press.json', GOLDEN_DIR), 'utf8')),
  profile: {
    name: 'Kestrel Bracket Works',
    industry: 'manufacturing',
    products: [{ name: 'machined aluminium brackets', contents: ['flat faces', 'true holes'] }],
    audience: [{ name: 'equipment makers who fit brackets' }],
  },
  parts: {
    reflect: 'You asked for Kestrel Bracket Works machined aluminium brackets, and the 5-day ship window is the offer your brief names.',
    insight: 'Equipment makers care about a bracket that fits the first time because a rework stops the whole line.',
    action: 'I led the headline with the first fit and kept the 5-day ship window in the sub.',
    next: 'Would you like a shorter headline, or should I keep the ship window in view?',
  },
};

const INTERIOR: JobSpec = {
  raw: JSON.parse(readFileSync(new URL('studio.json', GOLDEN_DIR), 'utf8')),
  profile: {
    name: 'Alder Lane Interiors',
    industry: 'interior-design',
    products: [{ name: 'home refit planning', contents: ['room survey', 'drawn layout'] }],
    audience: [{ name: 'families planning a home refit' }],
  },
  parts: {
    reflect: 'You asked for Alder Lane Interiors home refit planning, and the free room survey is the offer your brief names.',
    insight: 'Families care about seeing the layout first because a wrong plan costs a month they cannot get back.',
    action: 'I led the headline with the measured rooms and kept the free survey in the sub.',
    next: 'Would you like a shorter headline, or should I keep the free survey in view?',
  },
};

for (const [label, spec] of [
  ['manufacturing', MANUFACTURING],
  ['interior-design', INTERIOR],
] as const) {
  test(`lock(${label}-no-food-vocabulary): a seeded food term is caught; ${label} copy, reply, hints and image request stay clean`, async () => {
    const clean = await runIndustryJob(spec);
    assert.deepEqual(foodSurfaces(clean), []);
    assertCleanSurfaces(clean);
    assert.match(clean.prompt, new RegExp(spec.profile.name.split(' ')[0] ?? ''));

    // The seeds must be catchable by the oracle first, then the engine must refuse them.
    assert.ok(foodHit('seeded hotpot line'));
    // The image request is not checked for a refused seed: the fallback version feeds no image template.
    const copySeed = await runRefusedJob({ ...spec, seedCopy: 'hotpot' });
    assert.equal(copySeed.writerCalls, 2, 'copy seed: the writer is called once more');
    assert.deepEqual(foodSurfaces(copySeed), [], `copy seed: ${foodSurfaces(copySeed).join(', ')}`);
    const replySeed = await runIndustryJob({ ...spec, seedReply: 'hotpot' });
    assert.equal(typeof replySeed.reply, 'string');
    assert.deepEqual(foodSurfaces(replySeed), [], `reply seed: ${foodSurfaces(replySeed).join(', ')}`);
  });
}

test('lock scope: a table saw, table-stakes and a portion of the project in member text are not flagged', async () => {
  assert.equal(foodHit('a table saw for the project'), undefined);
  assert.equal(foodHit('table-stakes'), undefined);
  assert.equal(foodHit('辦公桌 一部分'), undefined);
  // The member brief holds "portion", a guarded word. The scan reads delivered surfaces only,
  // so a job whose brief says it stays green while its delivered surfaces are clean.
  const memberBrief = `${millRaw.brief} A table saw for a portion of the project.`;
  assert.ok(foodHit(memberBrief), 'the brief holds a guarded word, so a scan of member text would be red');
  const s = await runIndustryJob({ ...CONSTRUCTION, raw: { ...millRaw, brief: memberBrief } });
  assert.deepEqual(foodSurfaces(s), []);
});
