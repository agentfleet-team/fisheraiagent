// Image zone T3 (agentfleet-team/fisheraiagent#159, intent rule 32): each
// product photo reaches the image model with its contents description, the
// check node judges the picture against the descriptions, and code regenerates
// at most once. Provider fakes only; products are fictional.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { test } from 'node:test';
import { Resvg } from '@resvg/resvg-js';
import { createAuth, createOidcClient } from '../src/auth.js';
import { approvedCopyHash, parseImageJobRequest, type Provider } from '../src/poster/contract.js';
import { DEFAULT_FORMAT_ID, FORMATS } from '../src/poster/formats.js';
import {
  buildJudgePrompt,
  checkTargets,
  correctionComment,
  mismatchCount,
  parseJudgement,
  photoRoles,
} from '../src/poster/imagecheck.js';
import { activeTemplates, LEGACY_TEMPLATE_ID, TEMPLATES } from '../src/poster/templates.js';
import { buildImagePrompt } from '../src/poster/imageprompt.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { createPosterService } from '../src/poster/service.js';
import { createVisionModel } from '../src/poster/visionmodels.js';
import { fakeImageProviderFetch, fakeVisionProviderFetch, type FakeCall, type FakeImageCall } from './fakes-poster.js';
import { cookiePair, FakeOidcProvider, freePort } from './fakes.js';
import { pairedRole, refLabel, TEST_DRAFT, TEST_PICTURE, TEST_PICTURE_B64 } from './poster-image-helpers.js';

// The fixture job's quality rows (IM-06/IM-21): a fresh compose-mode job with
// no logo. The format row is PASS: whatever ratio the fake drew, the
// compositor crops to the requested canvas, so the delivered poster matches.
const QUALITY_BASE: Record<string, string> = {
  PRODUCT_FIDELITY: 'NOT_RUN',
  MANDATORY_BRAND_ELEMENTS: 'NEEDS_REVIEW',
  TEXT_FIDELITY: 'PASS',
  LANGUAGE_COMPLIANCE: 'PASS',
  FORBIDDEN_ELEMENTS: 'NOT_RUN',
  FORMAT_COMPLIANCE: 'PASS',
  PARENT_IMAGE_BINDING: 'NOT_RUN',
};
const qualityRows = (over: Record<string, string> = {}) =>
  Object.entries({ ...QUALITY_BASE, ...over }).map(([id, state]) => ({ id, state }));
const expectCheck = (check: any, expected: Record<string, unknown>, over: Record<string, string> = {}): void => {
  assert.deepEqual(check, { ...expected, quality: qualityRows(over) });
};

const BRIEF = readFileSync(new URL('./fixtures/poster/brief.txt', import.meta.url), 'utf8').trim();
const BRAND = readFileSync(new URL('./fixtures/poster/brand.txt', import.meta.url), 'utf8');

const MODELS: Record<Provider, string> = { gemini: 'gem-model', openai: 'oai-model', xai: 'xai-model' };
const KEYS: Record<Provider, string> = {
  gemini: 'SEED-GEMINI-KEY-1a2b3c',
  openai: 'SEED-OPENAI-KEY-4d5e6f',
  xai: 'SEED-XAI-KEY-7a8b9c',
};
const KEY_HEADER: Record<Provider, string> = { gemini: 'x-gemini-key', openai: 'x-openai-key', xai: 'x-xai-key' };

// Fictional products and contents (no client brand content).
const TART = { name: 'Harbor Fruit Tart', contents: ['3 strawberry halves', '1 mint leaf', 'vanilla cream'] };
const TEA = { name: 'Lantern Tea Set', contents: ['1 teapot', '2 cups'] };

const PICTURE_2 = Buffer.from(
  new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#a04030"/></svg>')
    .render()
    .asPng(),
);
const PICTURE_2_B64 = PICTURE_2.toString('base64');

const verdict = (product: string, issues: { missing?: string[]; extra?: string[]; count_issues?: string[] } = {}): string =>
  JSON.stringify({
    products: [{ product, missing: issues.missing ?? [], extra: issues.extra ?? [], count_issues: issues.count_issues ?? [] }],
  });
const CLEAN = verdict(TART.name);
const EXTRA_LEMON = verdict(TART.name, { extra: ['lemon slice'] });
const MISSING_MINT = verdict(TART.name, { missing: ['mint leaf'], count_issues: ['4 strawberry halves instead of 3'] });

function assertNoLeak(haystack: string, needles: string[], where: string): void {
  for (const needle of needles) assert.ok(!haystack.includes(needle), `${where} holds ${needle.slice(0, 12)}…`);
}

test('leak check negative control: assertNoLeak fails on a seeded description and key', () => {
  assert.throws(() => assertNoLeak(`{"node":"check","d":"${TART.contents[0]}"}`, [TART.contents[0] ?? ''], 'seeded'), /seeded holds 3 strawberr/);
  assert.throws(() => assertNoLeak(`{"k":"${KEYS.openai}"}`, [KEYS.openai], 'seeded'), /seeded holds SEED-OPENAI/);
  assertNoLeak('clean', [TART.contents[0] ?? '', KEYS.openai], 'clean');
});

// --- the pure parts --------------------------------------------------------

const baseRequest = () => {
  const request = parseImageJobRequest({
    copy: TEST_DRAFT,
    approved_hash: approvedCopyHash(TEST_DRAFT),
    brief: BRIEF,
    brand_text: BRAND,
    provider: 'gemini',
    brand_profile: { products: [TART, TEA] },
  });
  assert.ok(request);
  return request;
};

test('photoRoles pairs a linked photo with its contents; unlinked or undescribed photos stay unpaired', () => {
  const request = {
    ...baseRequest(),
    photos: [
      { mime_type: 'image/png' as const, data: TEST_PICTURE_B64, product: 'harbor fruit tart ' },
      { mime_type: 'image/png' as const, data: TEST_PICTURE_B64 },
      { mime_type: 'image/png' as const, data: TEST_PICTURE_B64, product: 'Unknown Dish' },
      { mime_type: 'image/png' as const, data: TEST_PICTURE_B64, product: TEA.name },
    ],
    brand_profile: { products: [TART, { name: TEA.name, contents: [] }] },
  };
  const roles = photoRoles(request);
  assert.deepEqual(roles, [{ product: TART.name, contents: TART.contents }, {}, {}, {}]);
  assert.deepEqual(checkTargets(roles), [{ product: TART.name, contents: TART.contents }]);
  assert.deepEqual(checkTargets([roles[0] ?? {}, roles[0] ?? {}]).length, 1, 'one product, two photos: one target');
});

test('the picture prompt gives each paired photo the fixed contents role line', () => {
  const format = FORMATS[DEFAULT_FORMAT_ID];
  for (const provider of ['gemini', 'openai', 'xai'] as const) {
    const prompt = buildImagePrompt({
      request: baseRequest(),
      provider,
      format,
      template: TEMPLATES[LEGACY_TEMPLATE_ID],
      textMode: 'compose',
      hasPrevious: false,
      photoCount: 2,
      photoRoles: [{ product: TART.name, contents: TART.contents }, {}],
    });
    assert.ok(
      prompt.includes(
        pairedRole(provider, 1, TART.name, TART.contents),
      ),
      provider,
    );
    // The unpaired photo keeps the generic line.
    assert.ok(prompt.includes(`${refLabel(provider, 2)} is product photo 2 of 2`), provider);
    // With a previous picture the numbering shifts.
    const revised = buildImagePrompt({
      request: baseRequest(),
      provider,
      format,
      template: TEMPLATES[LEGACY_TEMPLATE_ID],
      textMode: 'compose',
      hasPrevious: true,
      photoCount: 1,
      photoRoles: [{ product: TART.name, contents: TART.contents }],
      comment: 'x',
    });
    assert.ok(revised.includes(`${refLabel(provider, 1)} is the previous picture`), provider);
    assert.ok(revised.includes(`${refLabel(provider, 2)} is ${TART.name}`), provider);
  }
});

test('parseJudgement keeps the typed result per asked product and refuses other shapes', () => {
  const targets = [{ product: TART.name, contents: TART.contents }];
  const ok = parseJudgement('```json\n' + EXTRA_LEMON + '\n```', targets);
  assert.deepEqual(ok, [{ product: TART.name, missing: [], extra: ['lemon slice'], count_issues: [] }]);
  assert.equal(mismatchCount(ok ?? []), 1);
  // An unasked product is dropped; a product the reply omits has no finding.
  assert.deepEqual(parseJudgement(verdict('Someone Else', { extra: ['x'] }), targets), []);
  assert.deepEqual(parseJudgement('{"products":[]}', targets), []);
  for (const bad of ['not json', '{"items":[]}', '{"products":[{"product":1}]}', '{"products":["x"]}', '']) {
    assert.equal(parseJudgement(bad, targets), undefined, bad);
  }
  // Entries are cleaned to one capped line.
  const noisy = parseJudgement(
    JSON.stringify({ products: [{ product: TART.name, missing: ['a\n b', '', 5], extra: ['x'.repeat(500)] }] }),
    targets,
  );
  assert.deepEqual(noisy?.[0]?.missing, ['a b']);
  assert.equal(noisy?.[0]?.extra[0]?.length, 200);
  // The judge prompt carries the descriptions and the word JSON.
  const prompt = buildJudgePrompt(targets);
  assert.ok(prompt.includes(`- ${TART.name}: ${TART.contents.join('; ')}`));
  assert.ok(/json/i.test(prompt));
  // The correction names what the previous picture added and left out.
  const comment = correctionComment([{ product: TART.name, missing: ['mint leaf'], extra: ['lemon slice'], count_issues: [] }]);
  assert.match(comment, /previous picture added lemon slice and left out mint leaf; fix only that/);
});

test('the picture prompt names the no-marks risk in both text modes (#168)', () => {
  const format = FORMATS[DEFAULT_FORMAT_ID];
  for (const template of activeTemplates()) {
    for (const textMode of ['compose', 'model'] as const) {
      for (const provider of ['gemini', 'openai', 'xai'] as const) {
        const prompt = buildImagePrompt({ request: baseRequest(), provider, format, template, textMode, hasPrevious: false, photoCount: 0 });
        // OpenAI names the risk as a negative; Gemini and xAI say the same in positive words.
        const named =
          provider === 'openai'
            ? /letters, numbers, stamps, embossing, engraving, labels or brand marks on any object, including every product and its packaging/i
            : provider === 'gemini'
              ? /plain, unmarked surfaces, with no lettering, stamp or engraving anywhere/i
              : /plain, unmarked surfaces/i;
        assert.match(prompt, named, `${template.id} ${textMode} ${provider}`);
      }
    }
  }
  // Negative control: a prompt without the sentence fails the same match.
  assert.doesNotMatch('No text, letters, numbers, logos or watermarks.', /stamps, embossing/);
});

test('the judge asks for visible text or marks on any object and the correction removes them (#168)', () => {
  const targets = [{ product: TART.name, contents: TART.contents }];
  const prompt = buildJudgePrompt(targets);
  assert.ok(prompt.includes('stamps, embossing') && prompt.includes('visible text or mark: <what and where>'));
  const found = parseJudgement(verdict(TART.name, { extra: ['visible text or mark: stamp on the cream'] }), targets);
  assert.equal(mismatchCount(found ?? []), 1, 'a mark counts as a mismatch');
  const comment = correctionComment(found ?? []);
  assert.match(comment, /previous picture showed text or a brand mark that must be removed, every surface plain \(stamp on the cream\); fix only that/);
  assert.ok(!comment.includes('added visible text'));
  // Marks and ordinary extras mix.
  const mixed = correctionComment([{ product: TART.name, missing: [], extra: ['lemon slice', 'visible text or mark: logo on the box'], count_issues: [] }]);
  assert.match(mixed, /added lemon slice and showed text or a brand mark .*\(logo on the box\)/);
});

// --- the vision adapter ----------------------------------------------------

test('the vision adapter sends the picture to each provider in the shape its API takes', async () => {
  for (const provider of ['gemini', 'openai', 'xai'] as const) {
    const calls: FakeCall[] = [];
    const model = createVisionModel({
      provider,
      apiKey: KEYS[provider],
      model: MODELS[provider],
      fetchImpl: fakeVisionProviderFetch({ provider, apiKey: KEYS[provider], texts: [CLEAN], calls }, MODELS[provider]),
    });
    const out = await model({ system: 'sys', prompt: 'Answer as JSON', images: [{ mime_type: 'image/png', data: TEST_PICTURE }] });
    assert.equal(out, CLEAN);
    assert.equal(calls.length, 1);
    assertNoLeak(calls[0]?.body ?? '', [KEYS[provider]], `${provider} body`);
  }
});

test('the vision fake refuses what the real API refuses (negative control)', async () => {
  const calls: FakeCall[] = [];
  const fetchImpl = fakeVisionProviderFetch({ provider: 'openai', apiKey: KEYS.openai, texts: [CLEAN], calls }, MODELS.openai);
  const post = (body: unknown) =>
    fetchImpl('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEYS.openai}` },
      body: JSON.stringify(body),
    });
  const goodPart = { type: 'input_image', image_url: `data:image/png;base64,${TEST_PICTURE_B64}` };
  const base = { model: MODELS.openai, store: false, text: { format: { type: 'json_object' } } };
  const msg = (content: unknown[]) => [{ role: 'user', content }];
  const text = { type: 'input_text', text: 'JSON please' };
  assert.equal((await post({ ...base, input: msg([text, goodPart]) })).status, 200);
  assert.equal((await post({ ...base, input: msg([text]) })).status, 400, 'no image');
  assert.equal((await post({ ...base, input: msg([text, { ...goodPart, image_url: 'http://x/y.png' }]) })).status, 400, 'not a data url');
  assert.equal((await post({ ...base, input: msg([text, goodPart]), temperature_x: 1 })).status, 400, 'unknown field');
  assert.equal((await post({ ...base, input: msg([{ type: 'input_text', text: 'hello' }, goodPart]) })).status, 400, 'json mode without the word');
});

// --- the image job through the service ------------------------------------

interface Rig {
  base: string;
  cookie: string;
  logs: string[];
  imageCalls: FakeImageCall[];
  visionCalls: FakeCall[];
  close: () => Promise<void>;
}

interface RigOptions {
  judge: string[];
  judgeFail?: number;
  // The image call number (1-based) from which the image API answers 500.
  imageFailsFrom?: number;
}

async function startRig(options: RigOptions): Promise<Rig> {
  const oidc = new FakeOidcProvider();
  await oidc.start();
  const port = await freePort();
  const logs: string[] = [];
  const imageCalls: FakeImageCall[] = [];
  const visionCalls: FakeCall[] = [];
  const auth = createAuth({
    client: createOidcClient({
      clientId: oidc.clientId,
      clientSecret: oidc.clientSecret,
      issuer: oidc.issuer,
      redirectUri: `http://127.0.0.1:${port}/auth/callback`,
    }),
    sessionSecret: 'test-session-secret-0123456789',
  });
  // One fake per provider for the whole rig, so its call counter (which
  // picks the reply) survives the factory being called once per node.
  const imageFetch = new Map<Provider, typeof fetch>();
  const visionFetch = new Map<Provider, typeof fetch>();
  const imageFetchOf = (provider: Provider): typeof fetch => {
    let f = imageFetch.get(provider);
    if (f === undefined) {
      const inner = fakeImageProviderFetch(
        { provider, apiKey: KEYS[provider], images: [TEST_PICTURE_B64, PICTURE_2_B64], calls: imageCalls },
        MODELS[provider],
      );
      f = async (input, init) => {
        if (options.imageFailsFrom !== undefined && imageCalls.length + 1 >= options.imageFailsFrom) {
          imageCalls.push({ provider, url: String(input), headers: {}, body: String(init?.body ?? '') });
          return new Response('{"error":{"message":"boom"}}', { status: 500 });
        }
        return inner(input, init);
      };
      imageFetch.set(provider, f);
    }
    return f;
  };
  const visionFetchOf = (provider: Provider): typeof fetch => {
    let f = visionFetch.get(provider);
    if (f === undefined) {
      f = fakeVisionProviderFetch(
        {
          provider,
          apiKey: KEYS[provider],
          texts: options.judge,
          calls: visionCalls,
          ...(options.judgeFail === undefined ? {} : { failStatus: options.judgeFail }),
        },
        MODELS[provider],
      );
      visionFetch.set(provider, f);
    }
    return f;
  };
  const server: Server = createPosterService({
    auth,
    invited: () => new Set(['alice@example.com']),
    models: MODELS,
    imageModels: MODELS,
    modelFactory: () => async () => '',
    imageModelFactory: (provider, apiKey) =>
      createImageModel({ provider, apiKey, model: MODELS[provider], fetchImpl: imageFetchOf(provider) }),
    visionModelFactory: (provider, apiKey) =>
      createVisionModel({ provider, apiKey, model: MODELS[provider], fetchImpl: visionFetchOf(provider) }),
    logSink: (line) => logs.push(line),
    commit: 'test-commit',
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  oidc.email = 'alice@example.com';
  const login = await fetch(`http://127.0.0.1:${port}/auth/login`, { redirect: 'manual' });
  const authorize = await fetch(login.headers.get('location') ?? '', { redirect: 'manual' });
  const callback = await fetch(authorize.headers.get('location') ?? '', {
    redirect: 'manual',
    headers: { cookie: cookiePair(login.headers.get('set-cookie') ?? '') },
  });
  const cookie = cookiePair(callback.headers.getSetCookie().find((x) => x.startsWith('af_session=')) ?? '');
  return {
    base: `http://127.0.0.1:${port}`,
    cookie,
    logs,
    imageCalls,
    visionCalls,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await oidc.stop();
    },
  };
}

async function runJob(rig: Rig, over: Record<string, unknown> = {}, provider: Provider = 'gemini'): Promise<any> {
  const res = await fetch(`${rig.base}/v1/image-jobs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: rig.cookie, [KEY_HEADER[provider]]: KEYS[provider] },
    body: JSON.stringify({
      copy: TEST_DRAFT,
      approved_hash: approvedCopyHash(TEST_DRAFT),
      brief: BRIEF,
      brand_text: BRAND,
      provider,
      brand_profile: {
        products: [TART, TEA],
        photos: [{ mime_type: 'image/png', data: TEST_PICTURE_B64, product: TART.name }],
      },
      ...over,
    }),
  });
  const submitted: any = await res.json();
  assert.equal(res.status, 202, JSON.stringify(submitted));
  for (let i = 0; i < 500; i++) {
    const poll = await fetch(`${rig.base}/v1/image-jobs/${submitted.job_id}`, { headers: { cookie: rig.cookie } });
    const body: any = await poll.json();
    if (body.status === 'done' || body.status === 'failed') return body;
    await new Promise((r) => setTimeout(r, 10));
  }
  return assert.fail('image job did not finish in time');
}

// The picture prompt and the count of reference images of one image call.
function imageCallOf(call: FakeImageCall): { prompt: string; refs: number } {
  const body = JSON.parse(call.body);
  if (call.provider === 'gemini') {
    const input: any[] = body.input;
    return { prompt: String(input[0]?.text), refs: input.filter((i) => i.type === 'image').length };
  }
  return { prompt: String(body.prompt), refs: Array.isArray(body.images) ? body.images.length : 0 };
}

test('each photo reaches the model with its contents role line, on every provider', async () => {
  for (const provider of ['gemini', 'openai', 'xai'] as const) {
    const rig = await startRig({ judge: [CLEAN] });
    try {
      const job = await runJob(rig, {}, provider);
      assert.equal(job.status, 'done', JSON.stringify(job));
      assert.equal(rig.imageCalls.length, 1, provider);
      const { prompt, refs } = imageCallOf(rig.imageCalls[0] as FakeImageCall);
      assert.equal(refs, 1);
      assert.ok(
        prompt.includes(
          pairedRole(provider, 1, TART.name, TART.contents),
        ),
        provider,
      );
      // The other product (no photo) is not in the prompt's role lines.
      assert.ok(!prompt.includes(TEA.contents[0] ?? 'x'));
    } finally {
      await rig.close();
    }
  }
});

test('a clean judgement triggers no regeneration and is stored on the result', async () => {
  const rig = await startRig({ judge: [CLEAN] });
  try {
    const job = await runJob(rig);
    assert.equal(job.status, 'done');
    assert.equal(rig.imageCalls.length, 1);
    assert.equal(rig.visionCalls.length, 1);
    expectCheck(job.result.check, { status: 'clean', corrected: false, findings: [] }, { PRODUCT_FIDELITY: 'PASS', FORBIDDEN_ELEMENTS: 'PASS' });
    assert.equal(job.result.picture.data, TEST_PICTURE_B64);
  } finally {
    await rig.close();
  }
});

test('an extra item triggers exactly one regeneration whose prompt names the mismatch', async () => {
  for (const provider of ['gemini', 'openai', 'xai'] as const) {
    const rig = await startRig({ judge: [EXTRA_LEMON, CLEAN] });
    try {
      const job = await runJob(rig, {}, provider);
      assert.equal(job.status, 'done', JSON.stringify(job));
      assert.equal(rig.imageCalls.length, 2, provider);
      assert.equal(rig.visionCalls.length, 2, 'the corrected picture is judged once more');
      const first = imageCallOf(rig.imageCalls[0] as FakeImageCall);
      const second = imageCallOf(rig.imageCalls[1] as FakeImageCall);
      assert.ok(!first.prompt.includes('lemon slice'));
      assert.ok(second.prompt.includes('previous picture added lemon slice'), second.prompt.slice(0, 200));
      assert.ok(second.prompt.includes('fix only that'));
      // The first picture goes back in as the first input, then the photo.
      assert.equal(second.refs, 2);
      assert.ok(second.prompt.includes(`${refLabel(provider, 1)} is the previous picture`));
      assert.ok(second.prompt.includes(`${refLabel(provider, 2)} is ${TART.name}`));
      // The result is the corrected picture; the check says so.
      assert.equal(job.result.picture.data, PICTURE_2_B64);
      expectCheck(job.result.check, { status: 'clean', corrected: true, findings: [] }, { PRODUCT_FIDELITY: 'PASS', FORBIDDEN_ELEMENTS: 'PASS' });
    } finally {
      await rig.close();
    }
  }
});

test('a visible mark triggers the one regeneration and its prompt asks to remove it (#168)', async () => {
  const MARK = verdict(TART.name, { extra: ['visible text or mark: embossed brand stamp on the cream'] });
  const rig = await startRig({ judge: [MARK, CLEAN] });
  try {
    const job = await runJob(rig);
    assert.equal(job.status, 'done', JSON.stringify(job));
    assert.equal(rig.imageCalls.length, 2);
    const first = imageCallOf(rig.imageCalls[0] as FakeImageCall);
    const second = imageCallOf(rig.imageCalls[1] as FakeImageCall);
    assert.ok(first.prompt.includes('stamp'));
    assert.ok(!first.prompt.includes('embossed brand stamp'));
    assert.ok(second.prompt.includes('showed text or a brand mark that must be removed'));
    assert.ok(second.prompt.includes('embossed brand stamp on the cream'));
    expectCheck(job.result.check, { status: 'clean', corrected: true, findings: [] }, { PRODUCT_FIDELITY: 'PASS', FORBIDDEN_ELEMENTS: 'PASS' });
    assert.equal(rig.visionCalls.length, 2);
    assert.ok(String(rig.visionCalls[0]?.body).includes('visible text or mark'));
  } finally {
    await rig.close();
  }
});

test('a second mismatch does not trigger another call; it is recorded for the page line', async () => {
  const rig = await startRig({ judge: [EXTRA_LEMON, MISSING_MINT, MISSING_MINT, MISSING_MINT] });
  try {
    const job = await runJob(rig);
    assert.equal(job.status, 'done', 'a mismatch never blocks delivery');
    assert.equal(rig.imageCalls.length, 2, 'exactly one regeneration');
    assert.equal(rig.visionCalls.length, 2);
    assert.equal(job.result.mime_type, 'image/png');
    expectCheck(
      job.result.check,
      {
        status: 'mismatch',
        corrected: true,
        findings: [
          { product: TART.name, missing: ['mint leaf'], extra: [], count_issues: ['4 strawberry halves instead of 3'] },
        ],
      },
      { PRODUCT_FIDELITY: 'FAIL', FORBIDDEN_ELEMENTS: 'PASS' },
    );
  } finally {
    await rig.close();
  }
});

test('a failed check call never blocks: the picture ships unchecked and nothing regenerates', async () => {
  const rig = await startRig({ judge: [CLEAN], judgeFail: 500 });
  try {
    const job = await runJob(rig);
    assert.equal(job.status, 'done');
    assert.equal(rig.imageCalls.length, 1);
    expectCheck(job.result.check, { status: 'unchecked', corrected: false, findings: [] });
    assert.ok(rig.logs.some((l) => l.includes('"node":"check"') && l.includes('node_fail')));
  } finally {
    await rig.close();
  }
  const unreadable = await startRig({ judge: ['not json at all'] });
  try {
    const job = await runJob(unreadable);
    assert.equal(job.status, 'done');
    assert.equal(unreadable.imageCalls.length, 1);
    assert.equal(job.result.check.status, 'unchecked');
  } finally {
    await unreadable.close();
  }
});

test('a failed regeneration keeps the first picture and reports its mismatch', async () => {
  const rig = await startRig({ judge: [EXTRA_LEMON, CLEAN], imageFailsFrom: 2 });
  try {
    const job = await runJob(rig);
    assert.equal(job.status, 'done', 'a failed correction never blocks delivery');
    assert.equal(rig.imageCalls.length, 2);
    assert.equal(rig.visionCalls.length, 1, 'no second judgement without a second picture');
    assert.equal(job.result.picture.data, TEST_PICTURE_B64);
    expectCheck(
      job.result.check,
      {
        status: 'mismatch',
        corrected: false,
        findings: [{ product: TART.name, missing: [], extra: ['lemon slice'], count_issues: [] }],
      },
      { PRODUCT_FIDELITY: 'FAIL', FORBIDDEN_ELEMENTS: 'PASS' },
    );
  } finally {
    await rig.close();
  }
});

test('no description, no check: a photo without a linked described product makes no vision call', async () => {
  const rig = await startRig({ judge: [EXTRA_LEMON] });
  try {
    const plain = await runJob(rig, { brand_profile: undefined, photos: [{ mime_type: 'image/png', data: TEST_PICTURE_B64 }] });
    assert.equal(plain.status, 'done');
    const unlinked = await runJob(rig, {
      brand_profile: { products: [TART], photos: [{ mime_type: 'image/png', data: TEST_PICTURE_B64 }] },
    });
    const emptyContents = await runJob(rig, {
      brand_profile: {
        products: [{ name: TART.name, contents: [] }],
        photos: [{ mime_type: 'image/png', data: TEST_PICTURE_B64, product: TART.name }],
      },
    });
    // The contents check stays off without descriptions, but the per-run
    // quality rows still record what ran (IM-06/IM-21): the photos carry no
    // contents description to verify fidelity against, so the row is honest
    // NEEDS_REVIEW rather than a verdict on unexercised evidence.
    for (const job of [plain, unlinked, emptyContents]) {
      assert.equal(job.status, 'done');
      expectCheck(job.result.check, { status: 'unchecked', corrected: false, findings: [] }, { PRODUCT_FIDELITY: 'NEEDS_REVIEW' });
    }
    assert.equal(rig.visionCalls.length, 0);
    assert.equal(rig.imageCalls.length, 3);
  } finally {
    await rig.close();
  }
});

test('a recompose makes no model call and echoes the recorded check', async () => {
  const rig = await startRig({ judge: [CLEAN] });
  try {
    const first = await runJob(rig);
    const check = { status: 'mismatch', corrected: true, findings: [{ product: TART.name, missing: [], extra: ['lemon slice'], count_issues: [] }] };
    const before = [rig.imageCalls.length, rig.visionCalls.length];
    const res = await runJobNoKey(rig, {
      previous: {
        picture: first.result.picture,
        copy: TEST_DRAFT,
        approved_hash: approvedCopyHash(TEST_DRAFT),
        format: first.result.format,
        layout: first.result.layout,
        text_mode: 'compose',
        comment: null,
        parent: null,
        check,
      },
    });
    assert.equal(res.status, 'done', JSON.stringify(res));
    assert.deepEqual(res.result.check, check);
    assert.deepEqual([rig.imageCalls.length, rig.visionCalls.length], before);
  } finally {
    await rig.close();
  }
});

async function runJobNoKey(rig: Rig, over: Record<string, unknown>): Promise<any> {
  const res = await fetch(`${rig.base}/v1/image-jobs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: rig.cookie },
    body: JSON.stringify({
      copy: TEST_DRAFT,
      approved_hash: approvedCopyHash(TEST_DRAFT),
      brief: BRIEF,
      brand_text: BRAND,
      provider: 'gemini',
      ...over,
    }),
  });
  const submitted: any = await res.json();
  assert.equal(res.status, 202, JSON.stringify(submitted));
  for (let i = 0; i < 500; i++) {
    const poll = await fetch(`${rig.base}/v1/image-jobs/${submitted.job_id}`, { headers: { cookie: rig.cookie } });
    const body: any = await poll.json();
    if (body.status === 'done' || body.status === 'failed') return body;
    await new Promise((r) => setTimeout(r, 10));
  }
  return assert.fail('image job did not finish in time');
}

test('the version record rejects a malformed check', () => {
  const ok = {
    copy: TEST_DRAFT,
    approved_hash: approvedCopyHash(TEST_DRAFT),
    brand_text: '',
    provider: 'gemini',
    previous: {
      picture: { mime_type: 'image/png', data: TEST_PICTURE_B64 },
      copy: TEST_DRAFT,
      approved_hash: approvedCopyHash(TEST_DRAFT),
      format: DEFAULT_FORMAT_ID,
      layout: 'default',
      text_mode: 'compose',
      comment: null,
      parent: null,
    },
  };
  const withCheck = (check: unknown) => ({ ...ok, previous: { ...ok.previous, check } });
  assert.ok(parseImageJobRequest(withCheck({ status: 'clean', corrected: false, findings: [] })));
  assert.equal(parseImageJobRequest(withCheck({ status: 'bad', corrected: false, findings: [] })), undefined);
  assert.equal(parseImageJobRequest(withCheck({ status: 'clean', corrected: false, findings: [], extra: 1 })), undefined);
  assert.equal(
    parseImageJobRequest(withCheck({ status: 'mismatch', corrected: true, findings: [{ product: 'p', missing: [1], extra: [], count_issues: [] }] })),
    undefined,
  );
});

test('check log events: start, end with a mismatch count; no image bytes, descriptions, product text or key', async () => {
  const rig = await startRig({ judge: [EXTRA_LEMON, CLEAN] });
  try {
    const job = await runJob(rig);
    assert.equal(job.status, 'done');
    const lines = rig.logs.map((l) => JSON.parse(l));
    const checks = lines.filter((l) => l.node === 'check');
    assert.deepEqual(
      checks.map((l) => [l.event, l.attempt, l.mismatches]),
      [
        ['node_start', 0, undefined],
        ['node_end', 0, 1],
        ['node_start', 1, undefined],
        ['node_end', 1, 0],
      ],
    );
    // The one regeneration is a second picture node, attempt 1.
    assert.deepEqual(
      lines.filter((l) => l.node === 'picture').map((l) => [l.event, l.attempt]),
      [['node_start', undefined], ['node_end', undefined], ['node_start', 1], ['node_end', 1]],
    );
    const all = rig.logs.join('\n');
    assertNoLeak(
      all,
      [KEYS.gemini, TEST_PICTURE_B64.slice(0, 40), PICTURE_2_B64.slice(0, 40), ...TART.contents, TART.name, 'lemon slice'],
      'log lines',
    );
  } finally {
    await rig.close();
  }
});
