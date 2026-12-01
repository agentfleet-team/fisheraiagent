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
import { TEST_PICTURE_B64 } from './poster-image-helpers.js';

const GOLDEN_DIR = new URL('./fixtures/poster/golden/', import.meta.url);
const millRaw = JSON.parse(readFileSync(new URL('mill.json', GOLDEN_DIR), 'utf8'));
const KEY = 'SEED-GEMINI-KEY-locks-industry';
const MODEL = 'gem-model';
const OAI_KEY = 'SEED-OPENAI-KEY-locks-industry';
const OAI_MODEL = 'oai-img-model';
const FOOD =
  /\b(hotpot|tea|restaurant|bakery|latte|pizza|burger|cuisine|food|cafe|café|menu)\b|火鍋|麻辣|鍋物/iu;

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

const foodHit = (text: string): string | undefined => FOOD.exec(text)?.[0];
const assertNoFood = (text: string, surface: string): void => {
  const hit = foodHit(text);
  assert.equal(hit, undefined, `${surface} holds food vocabulary ${hit}`);
};

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test('lock: recorded golden briefs cover four invented industries', async () => {
  const files = readdirSync(GOLDEN_DIR).filter((f) => f.endsWith('.json')).sort();
  assert.deepEqual(files, ['bike.json', 'mill.json', 'tea.json', 'tutor.json']);
  const fixtures = files.map((f) => JSON.parse(readFileSync(new URL(f, GOLDEN_DIR), 'utf8')));
  assert.match(fixtures[0].brand_text ?? '', /Northgate Bike Repair/);
  assert.match(fixtures[1].brand_text ?? '', /Northspan Formwork/);
  assert.match(fixtures[2].brand_text ?? '', /Tidewater Tea/);
  assert.match(fixtures[3].brand_text ?? '', /Brightpath Tutoring/);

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

test('lock: a seeded food term is caught; construction copy, reply and image request stay clean', async () => {
  assert.ok(foodHit('seeded hotpot line'), 'the copy seed must be caught');
  assert.ok(foodHit('a tea shop line'), 'the reply seed must be caught');
  assert.ok(foodHit('draw the food stall'), 'the image-request seed must be caught');
  assert.equal(foodHit('reusable steel wall frames on a square pour'), undefined);

  const calls: FakeCall[] = [];
  const reply = joinReplyParts(REPLY_PARTS, 'en');
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: MODEL,
        fetchImpl: fakeProviderFetch(
          { provider: 'gemini', apiKey: KEY, texts: [JSON.stringify({ ...millRaw.model_output, reply })], calls },
          MODEL,
        ),
      }),
  });
  const out = store.submit(
    'm',
    {
      provider: 'gemini',
      brief: millRaw.brief,
      brand_text: millRaw.brand_text,
      purpose: millRaw.purpose,
      brand_profile: PROFILE,
    },
    KEY,
  );
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view = store.get('m', out.jobId);
  for (let i = 0; i < 400 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  for (let i = 0; i < 200 && view?.status === 'done' && view.result?.reply === undefined; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  const versions = view?.result?.versions ?? [];
  assert.equal(versions.length, 3);
  for (const ver of versions) {
    assert.ok(ver.headline.length > 0);
    assert.ok(ver.cta.length > 0);
    assert.ok(ver.selling_points.length > 0);
  }
  const copyText = JSON.stringify(versions);
  assertNoFood(copyText, 'delivered copy');
  const deliveredReply = view?.result?.reply;
  assert.equal(typeof deliveredReply, 'string');
  assert.deepEqual(
    replyProblems(deliveredReply ?? '', {
      locale: 'en',
      memberSource: `${millRaw.brief}\n${millRaw.brand_text}`,
      words: memberWords(millRaw.brief, PROFILE),
      profile: PROFILE,
      versionText: copyText,
    }),
    [],
  );
  assertNoFood(deliveredReply ?? '', 'delivered reply');
  assertNoFood(JSON.stringify(view?.result?.hints ?? []), 'delivered hints');

  const v = versions[0];
  assert.ok(v);
  const copy: CopyDraft = {
    headline: v.headline,
    sub: v.sub,
    body: v.body,
    selling_points: v.selling_points,
    cta: v.cta,
  };
  const request = parseImageJobRequest({
    copy,
    approved_hash: approvedCopyHash(copy),
    brief: millRaw.brief,
    brand_text: millRaw.brand_text,
    provider: 'openai',
    brand_profile: PROFILE,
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
  let imgView = imageStore.get('m', imgOut.jobId);
  for (let i = 0; i < 400 && imgView && imgView.status !== 'done' && imgView.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    imgView = imageStore.get('m', imgOut.jobId);
  }
  assert.equal(imgView?.status, 'done', JSON.stringify(imgView?.error));
  assert.equal(imageCalls.length, 1);
  const parsedBody = JSON.parse(imageCalls[0]?.body ?? '{}') as { prompt?: string };
  assert.equal(typeof parsedBody.prompt, 'string');
  assertNoFood(parsedBody.prompt ?? '', 'captured provider image request');
  assert.match(parsedBody.prompt ?? '', /Northspan Formwork|reusable steel wall frames|square/);
  assert.equal(imgView?.result?.mime_type, 'image/png');
  const pngBuf = Buffer.from(imgView?.result?.png ?? '', 'base64');
  assert.deepEqual(pngBuf.subarray(0, 8), PNG_MAGIC);
});
