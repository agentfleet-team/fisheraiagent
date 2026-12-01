import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Resvg } from '@resvg/resvg-js';
import { decodeRaster } from '../src/poster/compose.js';
import { approvedCopyHash, parseImageJobRequest, type BrandProfile, type CopyDraft } from '../src/poster/contract.js';
import { FORMATS } from '../src/poster/formats.js';
import { joinReplyParts, replyProblems, type ReplyCheckInput, type ReplyParts } from '../src/poster/guide/replycheck.js';
import { memberWords } from '../src/poster/guide/replystyle.js';
import { ImageJobStore } from '../src/poster/imagejobs.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { CopyJobStore } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { assertQrReads } from '../src/poster/qrcheck.js';
import { MIN_QR_WIDTH, TEMPLATES } from '../src/poster/templates.js';
import { fakeImageProviderFetch, fakeProviderFetch, type FakeCall, type FakeImageCall } from './fakes-poster.js';
import { TEST_LOGO } from './poster-image-helpers.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const ORIGINAL = GOLDEN.model_output.versions[0];
const KEY = 'SEED-GEMINI-KEY-locks-oracles';
const MODEL = 'gem-model';
const OAI_KEY = 'SEED-OPENAI-KEY-locks-oracles';
const OAI_MODEL = 'oai-img-model';

const POSITION = {
  category: 'smoked tea tin',
  compared: 'supermarket tea bags',
  alternatives: ['Corner Mart', 'Big Leaf'],
  word: 'smoky',
};

const PROFILE: BrandProfile = {
  name: 'Tidewater Tea',
  products: [{ name: 'smoked black tea tin', contents: ['12 tea bags'] }],
  position: POSITION,
};

const draftWith = (patch: Record<string, unknown>, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    ...GOLDEN.model_output,
    versions: [{ ...ORIGINAL, ...patch }, ...GOLDEN.model_output.versions.slice(1)],
    ...extra,
  });

async function runCopy(texts: string[], profile: BrandProfile = PROFILE) {
  const calls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: MODEL,
        fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts, calls }, MODEL),
      }),
  });
  const out = store.submit(
    'm',
    {
      provider: 'gemini',
      brief: GOLDEN.brief,
      brand_text: GOLDEN.brand_text,
      purpose: GOLDEN.purpose,
      brand_profile: profile,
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
  for (let i = 0; i < 200 && view?.status === 'done' && view.result?.reply === undefined && texts.some((t) => t.includes('"reply"')); i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  return { view, calls };
}

test('lock: a seeded rival name is caught; a fact contrast on recorded copy passes', async () => {
  const cleanDraft = draftWith({ sub: 'Smoked tea with orange peel, in a tin you can refill' });
  const seededDraft = draftWith({ sub: 'Better than Corner Mart tea, unlike supermarket tea bags' });

  const repaired = await runCopy([seededDraft, cleanDraft]);
  assert.equal(repaired.view?.status, 'done', JSON.stringify(repaired.view?.error));
  const writerCalls = repaired.calls.filter((c) => c.body.includes('<brief>'));
  assert.equal(writerCalls.length, 2, 'a rival name must trigger repair');
  assert.doesNotMatch(JSON.stringify(repaired.view?.result?.versions ?? []), /Corner Mart|supermarket tea bags/);

  const clean = await runCopy([cleanDraft]);
  assert.equal(clean.view?.status, 'done', JSON.stringify(clean.view?.error));
  assert.equal(clean.calls.filter((c) => c.body.includes('<brief>')).length, 1, 'a fact contrast ships without repair');
  assert.equal(clean.view?.result?.versions.length, 3);
});

function darkSymbolWidth(pngBuf: Buffer, box: [number, number, number, number] = [0, 0, 1, 1]): number {
  const out = decodeRaster(pngBuf, 'image/png');
  const rx0 = Math.ceil(box[0] * out.width);
  const rx1 = Math.floor((box[0] + box[2]) * out.width);
  const ry0 = Math.ceil(box[1] * out.height);
  const ry1 = Math.floor((box[1] + box[3]) * out.height);
  let x0 = rx1;
  let x1 = rx0;
  for (let y = ry0; y < ry1; y += 1) {
    for (let x = rx0; x < rx1; x += 1) {
      const i = (y * out.width + x) * 4;
      if ((out.pixels[i] ?? 255) < 60 && (out.pixels[i + 1] ?? 255) < 60 && (out.pixels[i + 2] ?? 255) < 60) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
    }
  }
  return x1 - x0 + 1;
}

const SOLID_BG_B64 = Buffer.from(
  new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="800" height="1000" fill="#c8ad8c"/></svg>')
    .render()
    .asPng(),
).toString('base64');

async function runQrImage(formatId: 'ig-4x5' | 'story-9x16', joinLink: string) {
  const copy: CopyDraft = {
    headline: '加入我們的頻道',
    sub: '',
    body: '',
    selling_points: ['新品先知道', '會員專屬優惠', '生日小禮'],
    cta: '掃碼加入',
  };
  const request = parseImageJobRequest({
    copy,
    approved_hash: approvedCopyHash(copy),
    brief: '邀請熟客掃碼加入品牌頻道。',
    brand_text: '招牌小館，日常手沖與點心。',
    provider: 'openai',
    format: formatId,
    template: 'split-panel-join-qr',
    join_link: joinLink,
    logo: { mime_type: 'image/png', data: TEST_LOGO.toString('base64') },
    brand_profile: { name: '招牌小館', colours: ['#b5452f', '#e8b04a'] },
  });
  assert.ok(request);
  const calls: FakeImageCall[] = [];
  const store = new ImageJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createImageModel({
        provider,
        apiKey,
        model: OAI_MODEL,
        fetchImpl: fakeImageProviderFetch(
          { provider: 'openai', apiKey: OAI_KEY, images: [SOLID_BG_B64], calls },
          OAI_MODEL,
        ),
      }),
  });
  const out = store.submit('m', request, OAI_KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('image not accepted');
  let view = store.get('m', out.jobId);
  for (let i = 0; i < 400 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(calls.length, 1);
  const body = JSON.parse(calls[0]?.body ?? '{}') as { prompt?: string };
  assert.equal(typeof body.prompt, 'string');
  assert.ok((body.prompt ?? '').length > 20);
  const png = Buffer.from(view?.result?.png ?? '', 'base64');
  return { png, body };
}

test('lock: a seeded undersize QR is caught; template 1.4 on ig-4x5 stays at least 0.22 of width', async () => {
  const format = FORMATS['ig-4x5'];
  assert.ok(format);
  const min = Math.ceil(MIN_QR_WIDTH * format.canvas.width);
  const smallPng = Buffer.from(
    new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${format.canvas.width}" height="${format.canvas.height}">` +
        `<rect width="${format.canvas.width}" height="${format.canvas.height}" fill="#ffffff"/>` +
        `<rect x="40" y="40" width="80" height="80" fill="#000000"/>` +
        '</svg>',
    )
      .render()
      .asPng(),
  );
  const seeded = darkSymbolWidth(smallPng);
  assert.ok(seeded < min, `the seed must sit under the lock (${seeded} < ${min})`);

  const template = TEMPLATES['split-panel-join-qr'];
  assert.ok(template);
  const link = 'https://line.me/R/ti/p/@example-shop';

  const ig = await runQrImage('ig-4x5', link);
  const qr = template.formats['ig-4x5']?.zones.find((z) => z.id === 'qr');
  assert.ok(qr);
  await assertQrReads(ig.png, link, qr.box);
  const symW = darkSymbolWidth(ig.png, qr.box);
  assert.ok(symW >= min, `template 1.4 symbol is ${symW} px of ${format.canvas.width}`);

  const storyFmt = FORMATS['story-9x16'];
  assert.ok(storyFmt);
  const story = await runQrImage('story-9x16', link);
  const storyQr = template.formats['story-9x16']?.zones.find((z) => z.id === 'qr');
  assert.ok(storyQr);
  await assertQrReads(story.png, link, storyQr.box);
  const storySymW = darkSymbolWidth(story.png, storyQr.box);
  assert.ok(storySymW >= Math.ceil(MIN_QR_WIDTH * storyFmt.canvas.width));
  // Bottom 35% band on story-9x16 must contain no dark QR ink (y >= 0.65).
  const storyOut = decodeRaster(story.png, 'image/png');
  const bottomStart = Math.ceil(0.65 * storyOut.height);
  let darkInBottom = 0;
  for (let y = bottomStart; y < storyOut.height; y += 1) {
    for (let x = 0; x < storyOut.width; x += 1) {
      const i = (y * storyOut.width + x) * 4;
      if ((storyOut.pixels[i] ?? 255) < 40 && (storyOut.pixels[i + 1] ?? 255) < 40 && (storyOut.pixels[i + 2] ?? 255) < 40) {
        darkInBottom += 1;
      }
    }
  }
  assert.equal(darkInBottom, 0, `story-9x16 bottom 35% band must have no dark QR ink, got ${darkInBottom}`);
});

test('lock: a seeded reversed reply field order is caught; recorded four-part order passes', async () => {
  const parts: ReplyParts = {
    reflect: 'You asked for the winter tin of Tidewater Tea, and the smoked black tea tin is clearly the hero of your story.',
    insight: 'The regulars have a reason to pause because the first cup is a quiet moment before work and the rest of the day can wait.',
    action: 'I changed the headline to open with the quiet first cup and placed the brand underneath in a smaller line.',
    next: 'Would you like me to try a shorter headline?',
  };
  const input: ReplyCheckInput = {
    locale: 'en',
    words: memberWords(GOLDEN.brief, PROFILE),
    profile: PROFILE,
    memberSource: `${GOLDEN.brief}\n${GOLDEN.brand_text}`,
    versionText: '',
  };
  const ordered = joinReplyParts(parts, 'en');
  const reversed = [parts.reflect, parts.action, parts.insight, parts.next].join(' ');
  assert.deepEqual(replyProblems(reversed, input).map((p) => p.id), ['shape']);

  const fixed = await runCopy([draftWith({}, { reply: reversed }), JSON.stringify({ reply: ordered })]);
  assert.equal(fixed.view?.status, 'done', JSON.stringify(fixed.view?.error));
  assert.equal(fixed.calls.filter((c) => c.body.includes('<reply>')).length, 1, 'reversed order must trigger reply repair');
  assert.equal(fixed.view?.result?.reply, ordered);

  const clean = await runCopy([draftWith({}, { reply: ordered })]);
  assert.equal(clean.view?.status, 'done', JSON.stringify(clean.view?.error));
  assert.equal(clean.calls.filter((c) => c.body.includes('<reply>')).length, 0);
  assert.equal(clean.view?.result?.reply, ordered);
});
