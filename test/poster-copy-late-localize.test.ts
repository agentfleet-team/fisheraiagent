// Done-at-versions (agentfleet-team/fisheraiagent#233): the guide-line
// translation is late side text. These fakes hold it open, then let it succeed
// or fail after the copy versions are already readable.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { CopyJobRequest, CopyResult, CopyVersion } from '../src/poster/contract.js';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { LOCALIZE_SYSTEM_PROMPT } from '../src/poster/localize.js';
import { createCopyModel } from '../src/poster/models.js';
import { createPosterService } from '../src/poster/service.js';
import { fakeProviderFetch, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const KEY = 'SEED-GEMINI-KEY-late-localize-233';
const RAW = JSON.stringify(GOLDEN.model_output);
const CJK_BRIEF = '為冬季茶罐做一張海報，主打送禮';
const CJK_TEXT = [
  { headline: '冬季茶罐暖心上市', sub: '手作茶罐一口暖意送給想念的人', body: '清晨沖一杯，香氣慢慢散開。', cta: '來店挑選' },
  { headline: '一罐好茶陪你過冬', sub: '冬天的早晨需要一杯熱茶陪伴', body: '送禮自用都合適，開罐就有香氣。', cta: '來店挑選' },
  { headline: '送禮就選這罐冬茶', sub: '送給家人朋友溫暖的心意一份', body: '包裝簡單大方，收到的人會開心。', cta: '來店挑選' },
];

function cjkDraft(): string {
  const out = GOLDEN.model_output;
  return JSON.stringify({
    ...out,
    brief: { proposition: { value: '冬季茶罐適合送禮', given: false }, offer: { value: '', given: false }, period: { value: '', given: false }, proof: { items: [], given: false } },
    versions: out.versions.map((v: Record<string, unknown>, i: number) => ({ ...v, ...CJK_TEXT[i], selling_points: [] })),
  });
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function geminiBody(init: RequestInit | undefined): Record<string, unknown> {
  try {
    const body: unknown = JSON.parse(String(init?.body ?? '{}'));
    return isObject(body) ? body : {};
  } catch {
    return {};
  }
}

function systemOf(init: RequestInit | undefined): string {
  const system = geminiBody(init).systemInstruction;
  if (!isObject(system) || !Array.isArray(system.parts)) return '';
  return system.parts.map((part) => (isObject(part) && typeof part.text === 'string' ? part.text : '')).join('');
}

function promptOf(init: RequestInit | undefined): string {
  const contents = geminiBody(init).contents;
  if (!Array.isArray(contents) || !isObject(contents[0]) || !Array.isArray(contents[0].parts)) return '';
  return contents[0].parts.map((part) => (isObject(part) && typeof part.text === 'string' ? part.text : '')).join('');
}

interface LocalizeControl {
  readonly mode: 'success' | 'invalid';
  entered: boolean;
  settled: boolean;
  lines: string[];
  readonly open: Promise<void>;
  readonly release: () => void;
}

function localizeControl(mode: 'success' | 'invalid'): LocalizeControl {
  let release!: () => void;
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { mode, entered: false, settled: false, lines: [], open, release };
}

function geminiTextResponse(text: string): Response {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 40, thoughtsTokenCount: 25, totalTokenCount: 165 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function gatedLocalizeFetch(inner: typeof fetch, control: LocalizeControl): typeof fetch {
  return async (input, init) => {
    if (systemOf(init) !== LOCALIZE_SYSTEM_PROMPT) return inner(input, init);
    control.entered = true;
    await control.open;
    control.lines = [...promptOf(init).matchAll(/^\d+\. (.*)$/gm)].map((m) => m[1] ?? '');
    const text = control.mode === 'success' ? JSON.stringify({ lines: control.lines.map((line) => `EN ${line}`) }) : 'not json';
    control.settled = true;
    return geminiTextResponse(text);
  };
}

async function waitFor(check: () => boolean, message: string): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(message);
}

interface Harness {
  store: CopyJobStore;
  jobId: string;
  calls: FakeCall[];
  logs: string[];
}

function submitJob(request: CopyJobRequest, texts: string[], fetchImpl?: typeof fetch): Harness {
  const calls: FakeCall[] = [];
  const logs: string[] = [];
  const inner = fetchImpl ?? fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts, calls }, 'gem-model');
  const store = new CopyJobStore({
    logSink: (line) => logs.push(line),
    modelFactory: (provider, apiKey) => createCopyModel({ provider, apiKey, model: 'gem-model', fetchImpl: inner }),
  });
  const out = store.submit('m', request, KEY);
  if (out.kind !== 'accepted') throw new Error('job was not accepted');
  return { store, jobId: out.jobId, calls, logs };
}

function submitEnglishDraft(control: LocalizeControl, texts: string[] = [RAW]): Harness {
  const calls: FakeCall[] = [];
  const logs: string[] = [];
  const inner = fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts, calls }, 'gem-model');
  const store = new CopyJobStore({
    logSink: (line) => logs.push(line),
    modelFactory: (provider, apiKey) => createCopyModel({ provider, apiKey, model: 'gem-model', fetchImpl: gatedLocalizeFetch(inner, control) }),
  });
  const out = store.submit('m', { brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini', purpose: GOLDEN.purpose }, KEY);
  if (out.kind !== 'accepted') throw new Error('job was not accepted');
  return { store, jobId: out.jobId, calls, logs };
}

function viewOf(h: Harness): CopyJobView {
  const view = h.store.get('m', h.jobId);
  assert.ok(view, 'the job is visible to its owner');
  return view;
}

function withoutAdjust(version: CopyVersion): Omit<CopyVersion, 'adjust'> {
  const { adjust: _adjust, ...core } = version;
  return core;
}

function stableFields(result: CopyResult): Record<string, unknown> {
  return {
    assumptions: result.assumptions,
    questions: result.questions,
    field_order: result.field_order,
    note_facts: result.note_facts,
    prompt_version: result.prompt_version,
    reply: result.reply,
  };
}

test('late localize: a stalled translation model does not hold the job open', async () => {
  const control = localizeControl('success');
  const h = submitEnglishDraft(control);
  try {
    await waitFor(() => control.entered, 'the translation call did not start');
    const view = viewOf(h);
    assert.equal(view.status, 'done', 'the versions wait on the translation');
    assert.equal(view.result?.versions.length, 3);
    assert.equal(control.settled, false, 'the translation is still pending');
    // This is exactly today's failed-translation shape: the copy fields are
    // present, while the guide-line fields wait for the late translation.
    assert.equal(view.result?.assumptions_line, undefined);
    assert.equal(view.result?.scope_line, undefined);
    assert.equal(view.result?.reminders, undefined);
    assert.equal(view.result?.adjust_title, undefined);
    assert.ok(view.result?.versions.every((v) => v.adjust === undefined));
  } finally {
    control.release();
  }
});

test('late localize: a translation that succeeds later replaces only the guide-line fields', async () => {
  const control = localizeControl('success');
  const token = 'late-localize-token';
  const keyEnv = 'POSTER_LATE_LOCALIZE_KEY';
  const tenantsJson = JSON.stringify({
    tenants: [
      {
        id: 'late',
        caller: { token_sha256: createHash('sha256').update(token).digest('hex') },
        gemini_key_env: keyEnv,
        poster: { provider: 'gemini', brand_profile: { story: GOLDEN.brand_text } },
      },
    ],
  });
  const inner = fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: [RAW], calls: [] }, 'gem-model');
  const server = createPosterService({
    auth: {} as never,
    invited: () => new Set<string>(),
    models: { gemini: 'gem-model', openai: 'oai-model', xai: 'xai-model' },
    imageModels: { gemini: 'gem-model', openai: 'oai-model', xai: 'xai-model' },
    modelFactory: (provider, apiKey) => createCopyModel({ provider, apiKey, model: 'gem-model', fetchImpl: gatedLocalizeFetch(inner, control) }),
    imageModelFactory: () => {
      throw new Error('no image job in this test');
    },
    tenantsJson,
    env: { [keyEnv]: KEY },
    logSink: () => undefined,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
  try {
    const posted = await fetch(`http://127.0.0.1:${port}/v1/copy-jobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ brief: GOLDEN.brief, purpose: GOLDEN.purpose }),
    });
    assert.equal(posted.status, 202);
    const { job_id: jobId } = (await posted.json()) as { job_id: string };
    const get = async (): Promise<CopyJobView> => {
      const res = await fetch(`http://127.0.0.1:${port}/v1/copy-jobs/${jobId}`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(res.status, 200);
      return (await res.json()) as CopyJobView;
    };
    await waitFor(() => control.entered, 'the translation call did not start');
    const atDone = await get();
    assert.equal(atDone.status, 'done', 'the versions wait on the translation');
    assert.ok(atDone.result);
    const coreVersions = atDone.result.versions.map(withoutAdjust);
    const stable = stableFields(atDone.result);
    control.release();
    let later: CopyJobView | undefined;
    for (let i = 0; i < 400; i += 1) {
      const current = await get();
      if (current.result?.assumptions_line?.startsWith('EN ') === true) {
        later = current;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(later?.result, 'the translated assumptions line did not arrive on GET');
    const result = later.result;
    assert.match(result.assumptions_line ?? '', /^EN 我先這樣假設/);
    assert.equal(result.scope_line, undefined, 'a fresh draft has no scope line');
    assert.equal(result.adjust_title, 'EN 可以這樣調整');
    assert.ok((result.reminders?.items.length ?? 0) > 0);
    assert.ok(result.reminders?.items.every((line) => line.startsWith('EN ')));
    assert.ok(result.versions.every((v) => (v.adjust?.length ?? 0) > 0 && v.adjust?.every((line) => line.startsWith('EN '))));
    assert.deepEqual(result.versions.map(withoutAdjust), coreVersions, 'the copy versions themselves did not change');
    assert.deepEqual(stableFields(result), stable, 'fields other than the guide lines did not change');
  } finally {
    control.release();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('late localize: a translation that fails later leaves the done-time result byte-identical', async () => {
  const control = localizeControl('invalid');
  const h = submitEnglishDraft(control);
  await waitFor(() => control.entered, 'the translation call did not start');
  const atDone = viewOf(h);
  assert.equal(atDone.status, 'done', 'the versions wait on the translation');
  const snapshot: unknown = JSON.parse(JSON.stringify(atDone.result));
  control.release();
  await waitFor(
    () =>
      h.logs.some((line) => {
        try {
          const parsed: unknown = JSON.parse(line);
          return isObject(parsed) && parsed.event === 'node_fail' && parsed.node === 'localize';
        } catch {
          return false;
        }
      }),
    'the failed translation did not finish',
  );
  assert.deepEqual(JSON.parse(JSON.stringify(viewOf(h).result)), snapshot);
});

async function finish(h: Harness): Promise<CopyJobView> {
  await waitFor(() => {
    const status = h.store.get('m', h.jobId)?.status;
    return status === 'done' || status === 'failed';
  }, 'the job did not finish');
  return viewOf(h);
}

test('late localize: CJK, literal and fallback jobs keep their lines and make no translation call', async () => {
  let localizeCalls = 0;
  const counting = (texts: string[]): typeof fetch => {
    const inner = fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts, calls: [] }, 'gem-model');
    return async (input, init) => {
      if (systemOf(init) === LOCALIZE_SYSTEM_PROMPT) localizeCalls += 1;
      return inner(input, init);
    };
  };

  const cjk = await finish(submitJob({ brief: CJK_BRIEF, brand_text: '', provider: 'gemini', purpose: 'conversion' }, [cjkDraft()], counting([cjkDraft()])));
  assert.equal(cjk.status, 'done', JSON.stringify(cjk.error));
  assert.match(cjk.result?.assumptions_line ?? '', /^我先這樣假設：/);
  assert.ok((cjk.result?.reminders?.items.length ?? 0) > 0);
  assert.ok(cjk.result?.versions.every((v) => (v.adjust?.length ?? 0) > 0));

  const previous = { headline: 'Winter tea', sub: 'A tin for the cold months', body: 'Warm up.', cta: 'Order today', selling_points: [] };
  const literal = await finish(
    submitJob(
      {
        brief: GOLDEN.brief,
        brand_text: GOLDEN.brand_text,
        provider: 'gemini',
        previous,
        assumptions: {
          purpose: { value: 'conversion', given: true },
          audience: { value: 'weekend families', given: true },
          platform: { value: 'Instagram', given: true },
        },
        comment: 'headline: Autumn tea, poured slowly',
      },
      [RAW],
      counting([RAW]),
    ),
  );
  assert.equal(literal.status, 'done', JSON.stringify(literal.error));
  assert.match(literal.result?.assumptions_line ?? '', /^You told me: /);
  assert.match(literal.result?.scope_line ?? '', /headline/);

  const fallback = await finish(submitJob({ brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini', purpose: GOLDEN.purpose }, ['garbage', 'garbage'], counting(['garbage', 'garbage'])));
  assert.equal(fallback.status, 'done', JSON.stringify(fallback.error));
  assert.equal(fallback.result?.versions.length, 1);
  assert.match(fallback.result?.assumptions_line ?? '', /^I assumed: |^You told me: /);
  assert.equal(localizeCalls, 0, 'a CJK, literal or fallback job called the translation model');
});
