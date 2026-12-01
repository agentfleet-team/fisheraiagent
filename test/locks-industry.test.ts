import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { approvedCopyHash, parseImageJobRequest, type BrandProfile, type CopyDraft } from '../src/poster/contract.js';
import { DEFAULT_FORMAT_ID, FORMATS } from '../src/poster/formats.js';
import { joinReplyParts, replyProblems, type ReplyParts } from '../src/poster/guide/replycheck.js';
import { memberWords } from '../src/poster/guide/replystyle.js';
import { buildImagePrompt } from '../src/poster/imageprompt.js';
import { CopyJobStore } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { LEGACY_TEMPLATE_ID, TEMPLATES } from '../src/poster/templates.js';
import { fakeProviderFetch, type FakeCall } from './fakes-poster.js';

const GOLDEN_DIR = new URL('./fixtures/poster/golden/', import.meta.url);
const millRaw = JSON.parse(readFileSync(new URL('mill.json', GOLDEN_DIR), 'utf8'));
const KEY = 'SEED-GEMINI-KEY-locks-industry';
const MODEL = 'gem-model';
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

test('lock: recorded golden briefs cover four invented industries', () => {
  const files = readdirSync(GOLDEN_DIR).filter((f) => f.endsWith('.json')).sort();
  assert.deepEqual(files, ['bike.json', 'mill.json', 'tea.json', 'tutor.json']);
  const names = files.map((f) => JSON.parse(readFileSync(new URL(f, GOLDEN_DIR), 'utf8')).brand_text);
  assert.match(names[0] ?? '', /Northgate Bike Repair/);
  assert.match(names[1] ?? '', /Northspan Formwork/);
  assert.match(names[2] ?? '', /Tidewater Tea/);
  assert.match(names[3] ?? '', /Brightpath Tutoring/);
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
  const prompt = buildImagePrompt({
    request,
    provider: 'openai',
    format: FORMATS[DEFAULT_FORMAT_ID]!,
    template: TEMPLATES[LEGACY_TEMPLATE_ID]!,
    textMode: 'compose',
    hasPrevious: false,
    photoCount: 0,
  });
  assertNoFood(prompt, 'captured image request');
  assert.match(prompt, /Northspan Formwork|reusable steel wall frames|square/);
});
