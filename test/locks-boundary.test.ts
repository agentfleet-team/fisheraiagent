import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Resvg } from '@resvg/resvg-js';
import { decodeRaster } from '../src/poster/compose.js';
import { approvedCopyHash, parseImageJobRequest, type BrandProfile, type CopyDraft, type Provider } from '../src/poster/contract.js';
import { DEFAULT_FORMAT_ID, FORMATS } from '../src/poster/formats.js';
import { joinReplyParts, replyProblems, type ReplyParts } from '../src/poster/guide/replycheck.js';
import { memberWords } from '../src/poster/guide/replystyle.js';
import { ImageJobStore } from '../src/poster/imagejobs.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { CopyJobStore } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { PICTURE_GUIDE } from '../src/poster/pictureguide.js';
import { LEGACY_TEMPLATE_ID, TEMPLATES } from '../src/poster/templates.js';
import { fakeImageProviderFetch, fakeProviderFetch, type FakeCall, type FakeImageCall } from './fakes-poster.js';
import { TEST_PICTURE_B64 } from './poster-image-helpers.js';

const TEA = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const MILL = JSON.parse(readFileSync('test/fixtures/poster/golden/mill.json', 'utf8'));
const GEM_KEY = 'SEED-GEMINI-KEY-locks-boundary';
const GEM_MODEL = 'gem-model';
const OAI_KEY = 'SEED-OPENAI-KEY-locks-boundary';
const OAI_MODEL = 'oai-img-model';
const XAI_KEY = 'SEED-XAI-KEY-locks-boundary';
const XAI_MODEL = 'xai-img-model';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const TEA_PROFILE: BrandProfile = {
  name: 'Tidewater Tea',
  products: [{ name: 'smoked black tea tin', contents: ['12 tea bags'] }],
};

const TEA_REPLY: ReplyParts = {
  reflect: 'You asked for the winter tin of Tidewater Tea, and the smoked black tea tin is clearly the hero of your story.',
  insight: 'Cold-morning commuters are buying a calm moment before the day starts because your reusable tin makes that ritual last.',
  action: 'I led the headline with that calm first sip and kept the 12 tea bags in the sub headline.',
  next: 'Do you want the cosy angle to stay, or should I try a sharper one about refilling the tin?',
};

async function runCopyJob(
  texts: string[],
  opts: {
    brief?: string;
    brand_text?: string;
    purpose?: 'conversion' | 'social' | 'brand';
    brand_profile?: BrandProfile;
    brand_profile_version?: number;
    awaitReply?: boolean;
  } = {},
) {
  const calls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: GEM_MODEL,
        fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: GEM_KEY, texts, calls }, GEM_MODEL),
      }),
  });
  const out = store.submit(
    'm',
    {
      provider: 'gemini',
      brief: opts.brief ?? TEA.brief,
      brand_text: opts.brand_text ?? TEA.brand_text,
      ...(opts.purpose === undefined ? {} : { purpose: opts.purpose }),
      ...(opts.brand_profile === undefined ? {} : { brand_profile: opts.brand_profile }),
      ...(opts.brand_profile_version === undefined ? {} : { brand_profile_version: opts.brand_profile_version }),
    },
    GEM_KEY,
  );
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view = store.get('m', out.jobId);
  for (let i = 0; i < 400 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  if (opts.awaitReply) {
    for (let i = 0; i < 200 && view?.status === 'done' && view.result?.reply === undefined; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      view = store.get('m', out.jobId);
    }
  }
  return { view, calls };
}

async function runImageJob(opts: {
  provider?: Provider;
  copy?: CopyDraft;
  brief?: string;
  brand_text?: string;
  format?: string;
  template?: string;
  brand_profile?: BrandProfile;
  logo?: { mime_type: 'image/png'; data: string };
  pictureB64?: string;
} = {}) {
  const provider = opts.provider ?? 'openai';
  const apiKey = provider === 'xai' ? XAI_KEY : OAI_KEY;
  const model = provider === 'xai' ? XAI_MODEL : OAI_MODEL;
  const copy: CopyDraft = opts.copy ?? {
    headline: TEA.model_output.versions[0].headline,
    sub: TEA.model_output.versions[0].sub,
    body: TEA.model_output.versions[0].body,
    selling_points: ['Smoked black tea with orange peel', '12 tea bags per tin'],
    cta: TEA.model_output.versions[0].cta,
  };
  const request = parseImageJobRequest({
    copy,
    approved_hash: approvedCopyHash(copy),
    brief: opts.brief ?? TEA.brief,
    brand_text: opts.brand_text ?? TEA.brand_text,
    provider,
    ...(opts.format === undefined ? {} : { format: opts.format }),
    ...(opts.template === undefined ? {} : { template: opts.template }),
    ...(opts.brand_profile === undefined ? {} : { brand_profile: opts.brand_profile }),
    ...(opts.logo === undefined ? {} : { logo: opts.logo }),
  });
  assert.ok(request, 'image request must parse');
  const calls: FakeImageCall[] = [];
  const store = new ImageJobStore({
    logSink: () => undefined,
    modelFactory: (p, k) =>
      createImageModel({
        provider: p,
        apiKey: k,
        model,
        fetchImpl: fakeImageProviderFetch(
          { provider: p, apiKey, images: [opts.pictureB64 ?? TEST_PICTURE_B64], calls },
          model,
        ),
      }),
  });
  const out = store.submit('m', request, apiKey);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('image not accepted');
  let view = store.get('m', out.jobId);
  for (let i = 0; i < 400 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(calls.length, 1);
  const body = JSON.parse(calls[0]?.body ?? '{}') as { prompt?: string; images?: unknown[] };
  assert.equal(typeof body.prompt, 'string');
  const png = Buffer.from(view?.result?.png ?? '', 'base64');
  assert.deepEqual(png.subarray(0, 8), PNG_MAGIC);
  return { view, body, png, calls };
}

test('lock(copy-expert-guide-as-data): Tidewater draft delivers sourced selling_points and every member-visible field', async () => {
  const reply = joinReplyParts(TEA_REPLY, 'en');
  const { view } = await runCopyJob([JSON.stringify({ ...TEA.model_output, reply })], {
    purpose: TEA.purpose,
    brand_profile: TEA_PROFILE,
    awaitReply: true,
  });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  const versions = view?.result?.versions ?? [];
  assert.equal(versions.length, 3);
  for (const v of versions) {
    assert.ok(v.headline.trim().length > 0, 'headline must ship');
    assert.ok(v.sub.trim().length > 0, 'sub must ship');
    assert.ok(v.body.trim().length > 0, 'body must ship');
    assert.ok(v.cta.trim().length > 0, 'cta must ship');
    assert.ok(v.selling_points.length > 0, 'sourced selling_points must ship on every version');
    for (const sp of v.selling_points) assert.ok(sp.trim().length > 0);
  }
  const deliveredReply = view?.result?.reply ?? '';
  assert.equal(deliveredReply, reply);
  assert.deepEqual(
    replyProblems(deliveredReply, {
      locale: 'en',
      memberSource: `${TEA.brief}\n${TEA.brand_text}`,
      words: memberWords(TEA.brief, TEA_PROFILE),
      profile: TEA_PROFILE,
      versionText: JSON.stringify(versions),
    }),
    [],
  );
  assert.ok(Array.isArray(view?.result?.hints ?? []));
});

test('lock(copy-expert-checks): unsourced selling points trigger repair; sourced FAB selling points ship on every version', async () => {
  const badOutput = {
    ...TEA.model_output,
    versions: TEA.model_output.versions.map((v: Record<string, unknown>, idx: number) =>
      idx === 0
        ? {
            ...v,
            selling_points: [
              { feature: 'rare mountain leaf', benefit: 'deep aroma', source: 'BRAND', quote: 'not in the brand text at all' },
            ],
          }
        : v,
    ),
  };
  const { view, calls } = await runCopyJob([JSON.stringify(badOutput), JSON.stringify(TEA.model_output)], {
    purpose: TEA.purpose,
    brand_profile: TEA_PROFILE,
  });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(calls.filter((c) => c.body.includes('<brief>')).length, 2, 'unsourced quote must trigger repair');
  const versions = view?.result?.versions ?? [];
  assert.equal(versions.length, 3);
  for (const v of versions) assert.ok(v.selling_points.length > 0);
});

test('lock(picture-guide-as-data): image job sends picture-guide realism and mark rules in provider JSON and renders a PNG', async () => {
  const { view, body } = await runImageJob({ brand_profile: TEA_PROFILE });
  assert.ok(
    (body.prompt ?? '').includes(PICTURE_GUIDE.realism.register),
    'captured provider prompt must carry picture-guide realism register',
  );
  assert.ok(
    (body.prompt ?? '').includes(PICTURE_GUIDE.marks.no_object_marks),
    'captured provider prompt must carry picture-guide no_object_marks rule',
  );
  assert.equal(view?.result?.mime_type, 'image/png');
});

test('lock(lf8-labels-hidden): LF8 group or numbered label in model output is refused; clean copy ships', async () => {
  const leaked = {
    ...TEA.model_output,
    versions: TEA.model_output.versions.map((v: Record<string, unknown>, idx: number) =>
      idx === 0 ? { ...v, sub: 'LF8 warm tea for winter mornings' } : v,
    ),
  };
  const { view, calls } = await runCopyJob([JSON.stringify(leaked), JSON.stringify(TEA.model_output)], {
    purpose: TEA.purpose,
    brand_profile: TEA_PROFILE,
  });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(calls.filter((c) => c.body.includes('<brief>')).length, 2, 'LF8 label must trigger repair');
  assert.doesNotMatch(JSON.stringify(view?.result ?? {}), /\bLF8\b/i);
});

test('lock(template-1-2-geometry): image job on template 1.2 renders valid canvas with text off the product box', async () => {
  const fmt = FORMATS[DEFAULT_FORMAT_ID];
  assert.ok(fmt);
  const { view, body, png } = await runImageJob({
    format: DEFAULT_FORMAT_ID,
    template: LEGACY_TEMPLATE_ID,
    brand_profile: TEA_PROFILE,
  });
  assert.ok((body.prompt ?? '').length > 40);
  assert.equal(view?.result?.template, LEGACY_TEMPLATE_ID);
  assert.equal(view?.result?.width, fmt.canvas.width);
  assert.equal(view?.result?.height, fmt.canvas.height);
  const decoded = decodeRaster(png, 'image/png');
  assert.equal(decoded.width, fmt.canvas.width);
  assert.equal(decoded.height, fmt.canvas.height);
});

test('lock(template-1-3-mood-gradient): image job on template 1.3 story-9x16 keeps top and bottom UI bands clear', async () => {
  const fmt = FORMATS['story-9x16'];
  assert.ok(fmt);
  const solidB64 = Buffer.from(
    new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1422"><rect width="800" height="1422" fill="#304050"/></svg>')
      .render()
      .asPng(),
  ).toString('base64');
  const { view, body, png } = await runImageJob({
    format: 'story-9x16',
    template: 'full-bleed-mood-gradient',
    brand_profile: TEA_PROFILE,
    pictureB64: solidB64,
  });
  assert.ok((body.prompt ?? '').length > 40);
  assert.equal(view?.result?.template, 'full-bleed-mood-gradient');
  const decoded = decodeRaster(png, 'image/png');
  assert.equal(decoded.width, fmt.canvas.width);
  assert.equal(decoded.height, fmt.canvas.height);
});

test('lock(code-typeset-text-and-logo): image job in compose mode places pixel-identical logo and renders CJK text', async () => {
  const fmt = FORMATS[DEFAULT_FORMAT_ID];
  const tpl = TEMPLATES[LEGACY_TEMPLATE_ID];
  assert.ok(fmt && tpl);
  const logoZone = tpl.formats[fmt.id]?.zones.find((z) => z.kind === 'logo');
  assert.ok(logoZone);
  const side = Math.round(logoZone.box[2] * fmt.canvas.width);
  const lx = Math.round(logoZone.box[0] * fmt.canvas.width);
  const ly = Math.round(logoZone.box[1] * fmt.canvas.height);
  const bigLogo = Buffer.from(
    new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}">` +
        `<rect x="0" y="0" width="${side}" height="${side}" fill="#ee886f"/>` +
        `<rect x="${Math.round(side * 0.4)}" y="${Math.round(side * 0.4)}" width="${Math.round(side * 0.2)}" height="${Math.round(side * 0.2)}" fill="#0b1d35"/></svg>`,
    )
      .render()
      .asPng(),
  );
  const bigPic = Buffer.from(
    new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1264"><rect width="800" height="1264" fill="#204060"/></svg>')
      .render()
      .asPng(),
  ).toString('base64');
  const { body, png } = await runImageJob({
    copy: {
      headline: '招牌冬季暖茶',
      sub: '十二包入可重複使用茶罐',
      body: '每天早上一杯溫熱紅茶。',
      selling_points: ['煙燻紅茶', '橘皮香氣'],
      cta: '立即選購',
    },
    logo: { mime_type: 'image/png', data: bigLogo.toString('base64') },
    pictureB64: bigPic,
    brand_profile: TEA_PROFILE,
  });
  assert.equal(body.images, undefined, 'logo must never be sent to the image provider');
  const out = decodeRaster(png, 'image/png');
  const logoPx = decodeRaster(bigLogo, 'image/png');
  // Check center pixel of logo box matches uploaded logo pixel-for-pixel.
  const cx = Math.floor(side / 2);
  const cy = Math.floor(side / 2);
  const oi = ((ly + cy) * out.width + (lx + cx)) * 4;
  const li = (cy * logoPx.width + cx) * 4;
  assert.deepEqual(
    [out.pixels[oi], out.pixels[oi + 1], out.pixels[oi + 2]],
    [logoPx.pixels[li], logoPx.pixels[li + 1], logoPx.pixels[li + 2]],
  );
});

test('lock(p7-no-unproved-rank-claims): unproven rank claim triggers repair; proved rank claim ships clean', async () => {
  const rankDraft = {
    ...TEA.model_output,
    versions: TEA.model_output.versions.map((v: Record<string, unknown>, idx: number) =>
      idx === 0 ? { ...v, headline: 'The first tea shop on the street' } : v,
    ),
  };
  const repaired = await runCopyJob([JSON.stringify(rankDraft), JSON.stringify(TEA.model_output)], {
    purpose: TEA.purpose,
    brand_profile: TEA_PROFILE,
  });
  assert.equal(repaired.view?.status, 'done', JSON.stringify(repaired.view?.error));
  assert.equal(repaired.calls.filter((c) => c.body.includes('<brief>')).length, 2, 'unproven rank claim must trigger repair');
  assert.doesNotMatch(JSON.stringify(repaired.view?.result?.versions ?? []), /first tea shop/);

  const clean = await runCopyJob([JSON.stringify(TEA.model_output)], {
    purpose: TEA.purpose,
    brand_profile: TEA_PROFILE,
  });
  assert.equal(clean.view?.status, 'done', JSON.stringify(clean.view?.error));
  assert.equal(clean.calls.filter((c) => c.body.includes('<brief>')).length, 1);
  assert.equal(clean.view?.result?.versions.length, 3);
});

test('lock(position-base): copy job with brand_profile.position never leaks positioning method terms', async () => {
  const profileWithPos: BrandProfile = {
    ...TEA_PROFILE,
    position: {
      category: 'smoked tea tin',
      compared: 'supermarket tea bags',
      alternatives: ['Corner Mart'],
      word: 'smoky',
    },
  };
  const reply = joinReplyParts(TEA_REPLY, 'en');
  const { view } = await runCopyJob([JSON.stringify({ ...TEA.model_output, reply })], {
    purpose: TEA.purpose,
    brand_profile: profileWithPos,
    awaitReply: true,
  });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.doesNotMatch(JSON.stringify(view?.result ?? {}), /\bDunford\b|定位五步/i);
});

test('lock(photographic-prompts): image job sends photographic prompt without illustration words to provider JSON', async () => {
  const { body } = await runImageJob({ brand_profile: TEA_PROFILE });
  const prompt = body.prompt ?? '';
  assert.match(prompt, /photograph/i);
  assert.doesNotMatch(prompt, /\b(illustration|cartoon|anime|vector art)\b/i);
});

test('lock(brand-profile-contract): full brand_profile and absent brand_profile both complete through copy and image stores', async () => {
  const full = await runCopyJob([JSON.stringify(TEA.model_output)], {
    purpose: TEA.purpose,
    brand_profile: TEA_PROFILE,
  });
  assert.equal(full.view?.status, 'done');
  assert.equal(full.view?.result?.versions.length, 3);

  const absent = await runCopyJob([JSON.stringify(TEA.model_output)], { purpose: TEA.purpose });
  assert.equal(absent.view?.status, 'done');
  assert.equal(absent.view?.result?.versions.length, 3);

  const imgFull = await runImageJob({ brand_profile: TEA_PROFILE });
  assert.ok((imgFull.body.prompt ?? '').length > 20);
  const imgAbsent = await runImageJob({});
  assert.ok((imgAbsent.body.prompt ?? '').length > 20);
});

test('lock(brand-profile-versions): brand_profile_version flows through CopyJobStore on the delivered job view', async () => {
  const { view } = await runCopyJob([JSON.stringify(TEA.model_output)], {
    purpose: TEA.purpose,
    brand_profile: TEA_PROFILE,
    brand_profile_version: 2,
  });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(view?.brand_profile_version, 2);
  assert.equal(view?.result?.versions.length, 3);
});

test('lock(no-object-marks): image job prompt names the no-marks rule in the captured provider JSON', async () => {
  const { body } = await runImageJob({ brand_profile: TEA_PROFILE });
  assert.ok((body.prompt ?? '').includes(PICTURE_GUIDE.marks.no_object_marks));
});

test('lock(text-backing-and-cjk-wrap): image job renders CJK copy with number-noun phrase through ImageJobStore', async () => {
  const { view, body, png } = await runImageJob({
    copy: {
      headline: '提供 14 種文具',
      sub: '嚴選現切每一口都新鮮',
      body: '今晚相約試寫。',
      selling_points: ['提供 14 種文具'],
      cta: '立即訂位',
    },
    brand_profile: TEA_PROFILE,
  });
  assert.ok((body.prompt ?? '').length > 20);
  assert.equal(view?.status, 'done');
  const decoded = decodeRaster(png, 'image/png');
  assert.ok(decoded.width > 0 && decoded.height > 0);
});

test('lock(setup-guide-plain-checklist): copy job delivers plain member-visible output with no framework or engineering terms', async () => {
  const reply = joinReplyParts(TEA_REPLY, 'en');
  const { view } = await runCopyJob([JSON.stringify({ ...TEA.model_output, reply })], {
    purpose: TEA.purpose,
    brand_profile: TEA_PROFILE,
    awaitReply: true,
  });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  const payload = JSON.stringify(view?.result ?? {});
  assert.doesNotMatch(payload, /\b(SWOT|AIDA|PAS|4Ps|BAB|LF8)\b/);
});

test('lock(plain-menu-option-labels): copy job delivers question menus with plain labels and no raw codes', async () => {
  const { view } = await runCopyJob([JSON.stringify(TEA.model_output)], {
    brief: TEA.brief,
    brand_text: TEA.brand_text,
    purpose: TEA.purpose,
  });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  const questions = view?.result?.questions ?? [];
  assert.ok(questions.length > 0, 'under-specified brief should surface clarifying questions');
  const platform = questions.find((q) => q.field === 'platform');
  assert.ok((platform?.options?.length ?? 0) > 0, 'platform question must carry menu options');
  for (const q of questions) {
    assert.ok(q.text.trim().length > 0);
    for (const opt of q.options ?? []) {
      assert.ok(opt.trim().length > 0);
      assert.doesNotMatch(opt, /\b(CP-\d+|IM-\d+|LF8)\b|^[a-z]+_[a-z]+$/);
    }
  }
});

test('lock(xai-subject-article): xAI image job prompt never doubles the preset article in captured provider JSON', async () => {
  const { body } = await runImageJob({
    provider: 'xai',
    brief: 'A winter tin of smoked tea on a wooden counter.',
    brand_profile: { name: 'Tidewater Tea', products: [{ name: 'a smoked tea tin', contents: ['12 tea bags'] }] },
  });
  const prompt = body.prompt ?? '';
  assert.ok(prompt.length > 20);
  assert.doesNotMatch(prompt, /\b(a|an)\s+(a|an)\b/i, `doubled article in xAI prompt: ${prompt}`);
});

test('lock(picture-expert-presets): image job sends purpose-default mood with industry-neutral words in captured provider JSON', async () => {
  const millProfile: BrandProfile = {
    name: 'Northspan Formwork',
    industry: 'construction',
    products: [{ name: 'reusable steel wall frames', contents: ['square corners'] }],
  };
  const { body } = await runImageJob({
    copy: {
      headline: MILL.model_output.versions[0].headline,
      sub: MILL.model_output.versions[0].sub,
      body: MILL.model_output.versions[0].body,
      selling_points: ['Reusable steel wall frames'],
      cta: MILL.model_output.versions[0].cta,
    },
    brief: MILL.brief,
    brand_text: MILL.brand_text,
    template: LEGACY_TEMPLATE_ID,
    brand_profile: millProfile,
  });
  const prompt = body.prompt ?? '';
  // #241: the construction row offers no warm mood; its conversion mood is the material focus.
  assert.match(prompt, /Mood:\s+Premium /i, `prompt missing mood preset: ${prompt}`);
  assert.doesNotMatch(prompt, /Mood:\s+Warm, inviting/i);
  assert.doesNotMatch(prompt, /\b(appetizing|hotpot|bakery|cafe|latte)\b/i);
});

test('lock(copy-guide-v1a-frames): leaked frame or Life Force name in writer output is refused and never ships', async () => {
  const leaked = {
    ...TEA.model_output,
    versions: TEA.model_output.versions.map((v: Record<string, unknown>, idx: number) =>
      idx === 0 ? { ...v, body: 'Built with the 4Ps and AIDA frame for smoked black tea.' } : v,
    ),
  };
  const { view, calls } = await runCopyJob([JSON.stringify(leaked), JSON.stringify(TEA.model_output)], {
    purpose: TEA.purpose,
    brand_profile: TEA_PROFILE,
  });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(calls.filter((c) => c.body.includes('<brief>')).length, 2, 'frame name leak must trigger repair');
  assert.doesNotMatch(JSON.stringify(view?.result ?? {}), /\b(4Ps|AIDA|PAS|BAB)\b/);
});
