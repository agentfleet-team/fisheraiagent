// Offline stand-ins for the three provider APIs. Each fake is a fetch
// function that applies the checks the real API applies to the request:
// route, method, auth header, and a closed set of body fields with their
// types. A request the real API would answer with 400 gets a 400 here, so a
// wrong shape in the adapter fails a test instead of passing through.
import type { Provider, Purpose } from '../src/poster/contract.js';
import { JUDGE_SYSTEM_PROMPT } from '../src/poster/judge.js';
import { PACK_FIELDS, RUBRIC_ROW_IDS } from '../src/poster/guide/checks.js';
import { SCORE_SYSTEM_PROMPT } from '../src/poster/score.js';
import { LOCALIZE_SYSTEM_PROMPT } from '../src/poster/localize.js';
import { scorerRowsFor } from '../src/poster/guide/copychecks.js';

export interface FakeCall {
  provider: Provider;
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface FakeProviderOptions {
  provider: Provider;
  apiKey: string;
  // Texts the model returns, one per call; the last one repeats.
  texts: string[];
  // A fixed HTTP status for every call, with an error body.
  failStatus?: number;
  // The HTTP status the nth writer call (0-based) answers instead of a text,
  // with an error body. Only the writer lane is counted; the judge, scorer
  // and translation lanes always answer.
  failWriterStatuses?: readonly (number | undefined)[];
  // Writer call numbers (0-based) that never answer; like a real fetch, the call rejects with an AbortError only when its signal aborts.
  hangWriterCalls?: readonly number[];
  // When set, the Gemini reply's promptTokenCount is derived from the real
  // prompt length (~4 chars a token) instead of the fixed 100, so a test can
  // compare prompt sizes across calls.
  measureUsage?: boolean;
  calls: FakeCall[];
  // The S20 judge call (its own system prompt) is answered here, never from
  // `texts`. It gets the headlines and returns one desire per headline. The
  // default is an honest judge: it reads the desire the last scripted writer
  // output chose as each headline's lead.
  judge?: (headlines: string[]) => number[];
  // Judge calls are recorded here, not in `calls`, so a test counts the
  // writer's calls and the judge's calls apart.
  judgeCalls?: FakeCall[];
  // Replaces the whole text of the nth judge reply (0-based, counted per fake) when it returns a string.
  judgeText?: (call: number) => string | undefined;
  // The rubric scorer and claims judge call (its own system prompt) is
  // answered here and recorded in `scoreCalls`, never in `calls`. It gets the
  // version count and the prompt and returns one score object per version. The
  // default is a scorer that passes every row and finds every claim supported.
  score?: (count: number, prompt: string) => unknown[];
  // Replaces the whole text of the nth scorer reply (0-based, counted per fake) when it returns a string.
  scoreText?: (call: number) => string | undefined;
  scoreCalls?: FakeCall[];
  // The translation call for the guide lines of a brief in another language
  // (its own system prompt) gets the numbered lines and returns one string per
  // line. The default echoes them. Calls are recorded in `localizeCalls`.
  localize?: (lines: string[], prompt: string) => string[];
  localizeCalls?: FakeCall[];
}

// A score object in the shape the scorer prompt asks for.
export function passingScore(overrides: { failRows?: string[]; unsupported?: boolean; purpose?: Purpose; reasons?: Record<string, string> } = {}): unknown {
  const row = (id: string): unknown => ({ pass: !(overrides.failRows ?? []).includes(id), reason: (overrides.failRows ?? []).includes(id) ? (overrides.reasons?.[id] ?? 'this part can be stronger') : 'fine' });
  return {
    rows: Object.fromEntries(RUBRIC_ROW_IDS.map((id) => [id, row(id)])),
    pack: Object.fromEntries(PACK_FIELDS.map((f) => [f, row(f)])),
    checks: Object.fromEntries(scorerRowsFor(overrides.purpose ?? 'conversion').map((r) => [r.id, row(r.id)])),
    claims: { unsupported: overrides.unsupported ?? false, reason: overrides.unsupported === true ? 'a deadline the sources do not hold' : 'every claim is in the sources' },
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function onlyKeys(obj: Record<string, unknown>, allowed: string[]): string | undefined {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) return `Unknown name "${k}"`;
  return undefined;
}

function geminiProblem(url: URL, body: unknown, model: string): string | undefined {
  if (url.origin !== 'https://generativelanguage.googleapis.com') return 'wrong host';
  if (url.pathname !== `/v1beta/models/${model}:generateContent`) return 'wrong path';
  if (!isObject(body)) return 'body is not an object';
  const extra = onlyKeys(body, ['contents', 'systemInstruction', 'generationConfig', 'safetySettings', 'tools']);
  if (extra) return extra;
  if (!Array.isArray(body.contents) || body.contents.length === 0) return 'contents is required';
  for (const c of body.contents) {
    if (!isObject(c) || onlyKeys(c, ['role', 'parts'])) return 'bad contents entry';
    if (c.role !== undefined && c.role !== 'user' && c.role !== 'model') return 'bad role';
    if (!Array.isArray(c.parts) || c.parts.length === 0) return 'parts is required';
    for (const p of c.parts) if (!isObject(p) || typeof p.text !== 'string' || onlyKeys(p, ['text'])) return 'bad part';
  }
  if (body.systemInstruction !== undefined) {
    const s = body.systemInstruction;
    if (!isObject(s) || onlyKeys(s, ['role', 'parts']) || !Array.isArray(s.parts)) return 'bad systemInstruction';
    for (const p of s.parts) if (!isObject(p) || typeof p.text !== 'string') return 'bad systemInstruction part';
  }
  if (body.generationConfig !== undefined) {
    const g = body.generationConfig;
    if (!isObject(g)) return 'bad generationConfig';
    const bad = onlyKeys(g, ['responseMimeType', 'temperature', 'maxOutputTokens', 'topP', 'topK', 'seed', 'thinkingConfig']);
    if (bad) return bad;
    if (g.responseMimeType !== undefined && !['text/plain', 'application/json'].includes(String(g.responseMimeType))) {
      return 'bad responseMimeType';
    }
    if (g.thinkingConfig !== undefined) {
      // generationConfig.thinkingConfig: includeThoughts, thinkingBudget, thinkingLevel
      // (https://ai.google.dev/api/generate-content). The level is an upper-case enum;
      // gemini-3.8-flash takes LOW, MEDIUM or HIGH and refuses MINIMAL
      // (https://ai.google.dev/gemini-api/docs/thinking).
      const t = g.thinkingConfig;
      if (!isObject(t)) return 'bad thinkingConfig';
      const unknown = onlyKeys(t, ['includeThoughts', 'thinkingBudget', 'thinkingLevel']);
      if (unknown) return unknown;
      if (t.includeThoughts !== undefined && typeof t.includeThoughts !== 'boolean') return 'bad includeThoughts';
      if (t.thinkingBudget !== undefined && !Number.isInteger(t.thinkingBudget)) return 'bad thinkingBudget';
      if (t.thinkingLevel !== undefined && (typeof t.thinkingLevel !== 'string' || !['LOW', 'MEDIUM', 'HIGH'].includes(t.thinkingLevel))) {
        return `Invalid value at 'generation_config.thinking_config.thinking_level': ${JSON.stringify(t.thinkingLevel)}`;
      }
    }
  }
  return undefined;
}

function responsesProblem(url: URL, body: unknown, host: string, model: string, provider: Provider): string | undefined {
  if (url.origin !== host) return 'wrong host';
  if (url.pathname !== '/v1/responses') return 'wrong path';
  if (!isObject(body)) return 'body is not an object';
  const allowed =
    provider === 'openai'
      ? ['model', 'input', 'instructions', 'text', 'store', 'temperature', 'max_output_tokens']
      : ['model', 'input', 'store', 'temperature', 'max_output_tokens', 'text'];
  const extra = onlyKeys(body, allowed);
  if (extra) return `Unknown parameter: ${extra}`;
  if (body.model !== model) return 'unknown model';
  if (body.store !== undefined && typeof body.store !== 'boolean') return 'store must be boolean';
  let jsonText = '';
  if (typeof body.input === 'string') jsonText += body.input;
  else if (Array.isArray(body.input)) {
    if (body.input.length === 0) return 'input is empty';
    for (const m of body.input) {
      if (!isObject(m) || typeof m.content !== 'string') return 'bad input item';
      if (!['user', 'system', 'developer', 'assistant'].includes(String(m.role))) return 'bad role';
      if (onlyKeys(m, ['role', 'content', 'type'])) return 'bad input item field';
      jsonText += m.content;
    }
  } else return 'input is required';
  if (provider === 'openai' && body.instructions !== undefined) {
    if (typeof body.instructions !== 'string') return 'instructions must be a string';
    jsonText += body.instructions;
  }
  if (provider === 'xai' && body.instructions !== undefined) return 'Unknown parameter: instructions';
  if (body.text !== undefined) {
    const text = body.text;
    if (!isObject(text) || onlyKeys(text, ['format', 'verbosity'])) return 'bad text';
    const fmt = text.format;
    if (fmt !== undefined) {
      if (!isObject(fmt) || !['text', 'json_object', 'json_schema'].includes(String(fmt.type))) return 'bad text.format';
      // The real API refuses JSON mode when no message mentions JSON.
      if (fmt.type === 'json_object' && !/json/i.test(jsonText)) return "input must contain the word 'json' for json_object";
    }
  }
  return undefined;
}

function systemOf(provider: Provider, body: unknown): string {
  if (!isObject(body)) return '';
  if (provider === 'gemini') {
    const s = body.systemInstruction;
    const parts = isObject(s) && Array.isArray(s.parts) ? s.parts : [];
    return parts.map((p) => (isObject(p) && typeof p.text === 'string' ? p.text : '')).join('');
  }
  if (typeof body.instructions === 'string') return body.instructions;
  const first = Array.isArray(body.input) ? body.input[0] : undefined;
  return isObject(first) && first.role === 'system' && typeof first.content === 'string' ? first.content : '';
}

function userOf(provider: Provider, body: unknown): string {
  if (!isObject(body)) return '';
  if (provider === 'gemini') {
    const c = Array.isArray(body.contents) ? body.contents[0] : undefined;
    const parts = isObject(c) && Array.isArray(c.parts) ? c.parts : [];
    return parts.map((p) => (isObject(p) && typeof p.text === 'string' ? p.text : '')).join('');
  }
  if (typeof body.input === 'string') return body.input;
  const last = Array.isArray(body.input) ? body.input[body.input.length - 1] : undefined;
  return isObject(last) && typeof last.content === 'string' ? last.content : '';
}

// The leads the writer's output chose, one per headline, as an honest judge
// would read them.
function leadsOf(text: string): number[] {
  try {
    const out: unknown = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    if (!isObject(out)) return [];
    const lead = (v: unknown): number => (isObject(v) && Array.isArray(v.life_forces) ? Number(v.life_forces[0]) : 0);
    return Array.isArray(out.versions) ? out.versions.map(lead) : [lead(out)];
  } catch {
    return [];
  }
}

export function fakeProviderFetch(options: FakeProviderOptions, model: string): typeof fetch {
  let n = 0;
  let scoreN = 0;
  let judgeN = 0;
  let lastWriter = '';
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    let early: unknown;
    try {
      early = JSON.parse(bodyText);
    } catch {
      early = undefined;
    }
    const judging = systemOf(options.provider, early) === JUDGE_SYSTEM_PROMPT;
    const scoring = systemOf(options.provider, early) === SCORE_SYSTEM_PROMPT;
    const localizing = systemOf(options.provider, early) === LOCALIZE_SYSTEM_PROMPT;
    (localizing ? (options.localizeCalls ?? []) : scoring ? (options.scoreCalls ?? []) : judging ? (options.judgeCalls ?? []) : options.calls).push({ provider: options.provider, url: url.href, headers, body: bodyText });
    const reply = (status: number, payload: unknown): Response =>
      new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
    if (init?.method !== 'POST') return reply(405, { error: 'method' });
    if (headers['content-type'] !== 'application/json') return reply(415, { error: 'content-type' });
    // Auth: exactly the header the real API reads, with the member's key.
    const authOk =
      options.provider === 'gemini'
        ? headers['x-goog-api-key'] === options.apiKey && headers.authorization === undefined
        : headers.authorization === `Bearer ${options.apiKey}` && headers['x-goog-api-key'] === undefined;
    if (!authOk) {
      return options.provider === 'gemini'
        ? reply(400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } })
        : reply(401, { error: { message: 'Incorrect API key provided' } });
    }
    if (options.failStatus !== undefined) return reply(options.failStatus, { error: { message: 'boom' } });
    let body: unknown;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return reply(400, { error: { message: 'invalid JSON' } });
    }
    const problem =
      options.provider === 'gemini'
        ? geminiProblem(url, body, model)
        : responsesProblem(
            url,
            body,
            options.provider === 'openai' ? 'https://api.openai.com' : 'https://api.x.ai',
            model,
            options.provider,
          );
    if (problem) return reply(400, { error: { message: problem } });
    let text: string;
    if (scoring) {
      const prompt = userOf(options.provider, body);
      const count = [...prompt.matchAll(/^<version index="\d+">$/gm)].length;
      const purpose = (/^purpose: (\w+)$/m.exec(prompt)?.[1] ?? 'conversion') as Purpose;
      text = options.scoreText?.(scoreN) ?? JSON.stringify({ scores: options.score?.(count, prompt) ?? Array.from({ length: count }, () => passingScore({ purpose })) });
      scoreN += 1;
    } else if (localizing) {
      const lines = [...userOf(options.provider, body).matchAll(/^\d+\. (.*)$/gm)].map((m) => m[1] ?? '');
      text = JSON.stringify({ lines: options.localize?.(lines, userOf(options.provider, body)) ?? lines });
    } else if (judging) {
      const headlines = [...userOf(options.provider, body).matchAll(/^\d+\. (.*)$/gm)].map((m) => m[1] ?? '');
      const desires = options.judge?.(headlines) ?? leadsOf(lastWriter);
      text = options.judgeText?.(judgeN) ?? JSON.stringify({ judgments: headlines.map((_, i) => ({ index: i + 1, desire: desires[i] ?? 0 })) });
      judgeN += 1;
    } else {
      const i = n;
      n += 1;
      if (options.hangWriterCalls?.includes(i)) {
        const signal = init?.signal;
        if (!signal) throw new Error('a hanging writer call needs an abort signal');
        await new Promise<never>((_, reject) => {
          const abort = (): void => reject(new DOMException('This operation was aborted', 'AbortError'));
          if (signal.aborted) abort();
          else signal.addEventListener('abort', abort, { once: true });
        });
      }
      const status = options.failWriterStatuses?.[i];
      if (status !== undefined) return reply(status, { error: { message: `upstream detail dp7-${status}` } });
      text = options.texts[Math.min(i, options.texts.length - 1)] ?? '';
      lastWriter = text;
    }
    if (options.provider === 'gemini') {
      // Token counts the real reply carries in usageMetadata; the fixed numbers let a test read them back.
      const promptTokens = options.measureUsage === true ? Math.ceil((systemOf(options.provider, body).length + userOf(options.provider, body).length) / 4) : 100;
      return reply(200, {
        candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: promptTokens, candidatesTokenCount: 40, thoughtsTokenCount: 25, totalTokenCount: promptTokens + 65 },
      });
    }
    return reply(200, {
      id: 'resp_fake',
      status: 'completed',
      output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }],
    });
  };
}

// --- image providers ----------------------------------------------------
// The same strictness for the image endpoints: each fake applies the checks
// the real image API applies (route, method, auth header, closed body field
// set, the values it accepts). A shape the real API would refuse is refused
// here with the real status, so a wrong adapter field fails a test.

export interface FakeImageCall {
  provider: Provider;
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface FakeImageProviderOptions {
  provider: Provider;
  apiKey: string;
  // Base64 image payloads the model returns, one per call; the last one
  // repeats. For xAI a payload of 'url:<http-url>' answers the API call with
  // that URL instead of b64_json; the follow-up GET serves urlImage bytes.
  images: string[];
  // Base64 of the image served for the xAI URL-fallback GET.
  urlImage?: string;
  failStatus?: number;
  calls: FakeImageCall[];
}

const GEMINI_IMAGE_SIZES = ['1K', '2K', '4K'];
const OPENAI_IMAGE_SIZES = ['1024x1024', '1536x1024', '1024x1536'];
// Gemini names the ratio; the real list includes 4:5 and 9:16.
const GEMINI_ASPECTS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
// xAI documents these ratios; 4:5 is not among them.
const XAI_ASPECTS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '2:1', '1:2', '19.5:9', '9:19.5', '20:9', '9:20', '21:9', '5:2', 'auto'];
// OpenAI custom sizes: multiples of 16, ratio within 1:3..3:1, edge <= 3840,
// 655360..8294400 pixels.
function openaiSizeOk(size: string): boolean {
  if (OPENAI_IMAGE_SIZES.includes(size)) return true;
  const m = /^(\d+)x(\d+)$/.exec(size);
  if (!m) return false;
  const w = Number(m[1]);
  const h = Number(m[2]);
  return w % 16 === 0 && h % 16 === 0 && w <= 3840 && h <= 3840 && w * h >= 655360 && w * h <= 8294400 && w <= 3 * h && h <= 3 * w;
}
const OPENAI_IMAGE_QUALITIES = ['low', 'medium', 'high', 'auto'];
const XAI_RESOLUTIONS = ['1k', '2k'];
const XAI_QUALITIES = ['low', 'medium', 'auto'];
const OPENAI_IMAGE_COMPLEXITIES = ['low', 'medium', 'high'];
const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

function geminiImageProblem(url: URL, body: unknown, model: string, issued: ReadonlySet<string>): string | undefined {
  if (url.origin !== 'https://generativelanguage.googleapis.com') return 'wrong host';
  if (url.pathname !== '/v1beta/interactions') return 'wrong path';
  if (!isObject(body)) return 'body is not an object';
  const extra = onlyKeys(body, ['model', 'input', 'response_format', 'generation_config', 'previous_interaction_id']);
  if (extra) return extra;
  if (body.model !== model) return 'unknown model';
  if (!Array.isArray(body.input) || body.input.length === 0) return 'input is required';
  // Up to 14 reference images in total, of which at most 10 are objects. The
  // wire has no character marker, so every image here is an object reference.
  const images = body.input.filter((i) => isObject(i) && i.type === 'image').length;
  if (images > 10) return 'too many object reference images (10 at most)';
  if (body.previous_interaction_id !== undefined && (typeof body.previous_interaction_id !== 'string' || !issued.has(body.previous_interaction_id))) {
    return 'unknown previous_interaction_id';
  }
  if (body.generation_config !== undefined) {
    const g = body.generation_config;
    if (!isObject(g) || onlyKeys(g, ['thinking_level']) || !['minimal', 'medium', 'high'].includes(String(g.thinking_level))) {
      return 'bad generation_config';
    }
  }
  for (const item of body.input) {
    if (!isObject(item)) return 'bad input item';
    if (item.type === 'text') {
      if (typeof item.text !== 'string' || onlyKeys(item, ['type', 'text'])) return 'bad text item';
    } else if (item.type === 'image') {
      if (onlyKeys(item, ['type', 'mime_type', 'data'])) return 'bad image item';
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(String(item.mime_type))) return 'bad image mime_type';
      if (typeof item.data !== 'string' || item.data === '') return 'bad image data';
    } else return 'bad input item type';
  }
  const fmt = body.response_format;
  if (!isObject(fmt) || onlyKeys(fmt, ['type', 'mime_type', 'aspect_ratio', 'image_size'])) return 'bad response_format';
  if (fmt.type !== 'image') return 'response_format.type must be image';
  // The live endpoint answers image/png requests with HTTP 400.
  if (fmt.mime_type !== 'image/jpeg') return 'output mime_type must be image/jpeg';
  if (!GEMINI_ASPECTS.includes(String(fmt.aspect_ratio))) return 'bad or missing aspect_ratio';
  if (!GEMINI_IMAGE_SIZES.includes(String(fmt.image_size))) return 'bad image_size';
  return undefined;
}

function openaiImageProblem(url: URL, body: unknown, model: string): string | undefined {
  if (url.origin !== 'https://api.openai.com') return 'wrong host';
  const edits = url.pathname === '/v1/images/edits';
  if (url.pathname !== '/v1/images/generations' && !edits) return 'wrong path';
  if (!isObject(body)) return 'body is not an object';
  const extra = onlyKeys(body, ['model', 'prompt', 'size', 'quality', 'output_format', 'n', 'images', 'complexity', 'background', 'moderation', 'partial_images', 'output_compression']);
  if (extra) return extra;
  if (body.model !== model) return 'unknown model';
  if (typeof body.prompt !== 'string' || body.prompt === '') return 'prompt is required';
  if (!openaiSizeOk(String(body.size))) return 'bad or missing size';
  if (!OPENAI_IMAGE_QUALITIES.includes(String(body.quality))) return 'bad quality';
  if (body.complexity !== undefined && !OPENAI_IMAGE_COMPLEXITIES.includes(String(body.complexity))) return 'bad complexity';
  if (body.output_format !== undefined && !['png', 'jpeg', 'webp'].includes(String(body.output_format))) return 'bad output_format';
  if (body.n !== undefined && (!Number.isInteger(body.n) || (body.n as number) < 1 || (body.n as number) > 10)) return 'bad n';
  if (edits) {
    if (!Array.isArray(body.images) || body.images.length === 0) return 'edits needs images';
    if (body.images.length > 16) return 'too many images (16 at most)';
    for (const img of body.images) {
      if (!isObject(img) || onlyKeys(img, ['image_url']) || typeof img.image_url !== 'string' || !IMAGE_DATA_URL.test(img.image_url)) {
        return 'bad images entry';
      }
    }
  } else if (body.images !== undefined) return 'images only on edits';
  return undefined;
}

function xaiImageProblem(url: URL, body: unknown, model: string): string | undefined {
  if (url.origin !== 'https://api.x.ai') return 'wrong host';
  const edits = url.pathname === '/v1/images/edits';
  if (url.pathname !== '/v1/images/generations' && !edits) return 'wrong path';
  if (!isObject(body)) return 'body is not an object';
  const extra = onlyKeys(body, ['model', 'prompt', 'n', 'aspect_ratio', 'resolution', 'quality', 'response_format', 'images', 'style']);
  if (extra) return extra;
  if (body.model !== model) return 'unknown model';
  if (typeof body.prompt !== 'string' || body.prompt === '') return 'prompt is required';
  if (body.n !== undefined && (!Number.isInteger(body.n) || (body.n as number) < 1 || (body.n as number) > 10)) return 'bad n';
  if (!XAI_ASPECTS.includes(String(body.aspect_ratio))) return 'bad or missing aspect_ratio';
  if (!XAI_RESOLUTIONS.includes(String(body.resolution))) return 'bad resolution';
  if (!XAI_QUALITIES.includes(String(body.quality))) return 'bad quality';
  if (body.response_format !== 'b64_json' && body.response_format !== 'url') return 'bad response_format';
  if (edits) {
    if (!Array.isArray(body.images) || body.images.length === 0) return 'edits needs images';
    if (body.images.length > 5) return 'too many images (5 at most)';
    for (const img of body.images) {
      if (!isObject(img) || onlyKeys(img, ['url']) || typeof img.url !== 'string' || !IMAGE_DATA_URL.test(img.url)) return 'bad images entry';
    }
  } else if (body.images !== undefined) return 'images only on edits';
  return undefined;
}

export function fakeImageProviderFetch(options: FakeImageProviderOptions, model: string): typeof fetch {
  let n = 0;
  // Interaction ids this fake has handed out (Gemini server-side state).
  const issued = new Set<string>();
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    options.calls.push({ provider: options.provider, url: url.href, headers, body: bodyText });
    const reply = (status: number, payload: unknown): Response =>
      new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
    // The xAI URL fallback: an image fetch, not an API call.
    if (init?.method === undefined || init.method === 'GET') {
      if (options.urlImage === undefined) return reply(404, { error: { message: 'not found' } });
      return new Response(Buffer.from(options.urlImage, 'base64'), { status: 200 });
    }
    if (init?.method !== 'POST') return reply(405, { error: 'method' });
    if (headers['content-type'] !== 'application/json') return reply(415, { error: 'content-type' });
    const authOk =
      options.provider === 'gemini'
        ? headers['x-goog-api-key'] === options.apiKey &&
          headers.authorization === undefined &&
          headers['api-revision'] === '2026-05-20'
        : headers.authorization === `Bearer ${options.apiKey}` && headers['x-goog-api-key'] === undefined;
    if (!authOk) {
      return options.provider === 'gemini'
        ? reply(400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } })
        : reply(401, { error: { message: 'Incorrect API key provided' } });
    }
    if (options.failStatus !== undefined) return reply(options.failStatus, { error: { message: 'boom' } });
    let body: unknown;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return reply(400, { error: { message: 'invalid JSON' } });
    }
    const problem =
      options.provider === 'gemini'
        ? geminiImageProblem(url, body, model, issued)
        : options.provider === 'openai'
          ? openaiImageProblem(url, body, model)
          : xaiImageProblem(url, body, model);
    if (problem) return reply(400, { error: { message: problem } });
    const payload = options.images[Math.min(n, options.images.length - 1)] ?? '';
    n += 1;
    if (options.provider === 'gemini') {
      const id = `interaction-${issued.size + 1}`;
      issued.add(id);
      return reply(200, {
        id,
        steps: [{ type: 'model_output', content: [{ type: 'image', data: payload, mime_type: 'image/jpeg' }] }],
      });
    }
    // n outputs for n requested (OpenAI and xAI).
    const count = isObject(body) && typeof body.n === 'number' ? body.n : 1;
    const item = (p: string): Record<string, string> => (options.provider === 'xai' && p.startsWith('url:') ? { url: p.slice(4) } : { b64_json: p });
    const data = [item(payload)];
    for (let i = 1; i < count; i += 1) {
      data.push(item(options.images[Math.min(n, options.images.length - 1)] ?? ''));
      n += 1;
    }
    return reply(200, { data });
  };
}

// --- vision providers ---------------------------------------------------
// The text endpoints with image parts in the user turn (the check node's
// call). Same strictness as the copy fakes, plus the image part shapes the
// real APIs accept: Gemini `inlineData` {mimeType, data}, Responses
// `input_image` with a data-URL `image_url`. A shape the real API would
// refuse is refused here with its status.

export interface FakeVisionProviderOptions {
  provider: Provider;
  apiKey: string;
  // The JSON texts the judge returns, one per call; the last one repeats.
  texts: string[];
  failStatus?: number;
  calls: FakeCall[];
}

const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'];
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function geminiVisionProblem(url: URL, body: unknown, model: string): string | undefined {
  if (url.origin !== 'https://generativelanguage.googleapis.com') return 'wrong host';
  if (url.pathname !== `/v1beta/models/${model}:generateContent`) return 'wrong path';
  if (!isObject(body)) return 'body is not an object';
  const extra = onlyKeys(body, ['contents', 'systemInstruction', 'generationConfig']);
  if (extra) return extra;
  if (!Array.isArray(body.contents) || body.contents.length === 0) return 'contents is required';
  let images = 0;
  for (const c of body.contents) {
    if (!isObject(c) || onlyKeys(c, ['role', 'parts'])) return 'bad contents entry';
    if (!Array.isArray(c.parts) || c.parts.length === 0) return 'parts is required';
    for (const p of c.parts) {
      if (!isObject(p)) return 'bad part';
      if ('text' in p) {
        if (typeof p.text !== 'string' || onlyKeys(p, ['text'])) return 'bad text part';
      } else if ('inlineData' in p) {
        const d = p.inlineData;
        if (onlyKeys(p, ['inlineData']) || !isObject(d) || onlyKeys(d, ['mimeType', 'data'])) return 'bad inlineData part';
        if (!IMAGE_MIMES.includes(String(d.mimeType))) return 'bad mimeType';
        if (typeof d.data !== 'string' || !BASE64.test(d.data)) return 'bad inlineData data';
        images += 1;
      } else return 'bad part';
    }
  }
  if (images === 0) return 'the check call carries no image';
  const s = body.systemInstruction;
  if (s !== undefined && (!isObject(s) || !Array.isArray(s.parts))) return 'bad systemInstruction';
  if (body.generationConfig !== undefined) {
    const g = body.generationConfig;
    if (!isObject(g) || onlyKeys(g, ['responseMimeType']) || !['text/plain', 'application/json'].includes(String(g.responseMimeType))) {
      return 'bad generationConfig';
    }
  }
  return undefined;
}

function responsesVisionProblem(url: URL, body: unknown, provider: Provider, model: string): string | undefined {
  if (url.origin !== (provider === 'openai' ? 'https://api.openai.com' : 'https://api.x.ai')) return 'wrong host';
  if (url.pathname !== '/v1/responses') return 'wrong path';
  if (!isObject(body)) return 'body is not an object';
  const extra = onlyKeys(body, provider === 'openai' ? ['model', 'input', 'instructions', 'text', 'store'] : ['model', 'input', 'text', 'store']);
  if (extra) return `Unknown parameter: ${extra}`;
  if (body.model !== model) return 'unknown model';
  if (body.store !== false) return 'store must be false';
  if (!Array.isArray(body.input) || body.input.length === 0) return 'input is required';
  let jsonText = typeof body.instructions === 'string' ? body.instructions : '';
  let images = 0;
  for (const m of body.input) {
    if (!isObject(m) || onlyKeys(m, ['role', 'content'])) return 'bad input item';
    if (!['user', 'system', 'developer'].includes(String(m.role))) return 'bad role';
    if (typeof m.content === 'string') {
      jsonText += m.content;
      continue;
    }
    if (!Array.isArray(m.content) || m.role !== 'user') return 'bad content';
    for (const part of m.content) {
      if (!isObject(part)) return 'bad content part';
      if (part.type === 'input_text') {
        if (typeof part.text !== 'string' || onlyKeys(part, ['type', 'text'])) return 'bad input_text';
        jsonText += part.text;
      } else if (part.type === 'input_image') {
        if (onlyKeys(part, ['type', 'image_url', 'detail']) || !IMAGE_DATA_URL.test(String(part.image_url))) return 'bad input_image';
        images += 1;
      } else return 'bad content part type';
    }
  }
  if (images === 0) return 'the check call carries no image';
  if (body.text !== undefined) {
    const t = body.text;
    if (!isObject(t) || onlyKeys(t, ['format']) || !isObject(t.format) || t.format.type !== 'json_object') return 'bad text';
    if (!/json/i.test(jsonText)) return "input must contain the word 'json' for json_object";
  }
  return undefined;
}

export function fakeVisionProviderFetch(options: FakeVisionProviderOptions, model: string): typeof fetch {
  let n = 0;
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    options.calls.push({ provider: options.provider, url: url.href, headers, body: bodyText });
    const reply = (status: number, payload: unknown): Response =>
      new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
    if (init?.method !== 'POST') return reply(405, { error: 'method' });
    if (headers['content-type'] !== 'application/json') return reply(415, { error: 'content-type' });
    const authOk =
      options.provider === 'gemini'
        ? headers['x-goog-api-key'] === options.apiKey && headers.authorization === undefined
        : headers.authorization === `Bearer ${options.apiKey}` && headers['x-goog-api-key'] === undefined;
    if (!authOk) return reply(401, { error: { message: 'Incorrect API key provided' } });
    if (options.failStatus !== undefined) return reply(options.failStatus, { error: { message: 'boom' } });
    let body: unknown;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return reply(400, { error: { message: 'invalid JSON' } });
    }
    const problem =
      options.provider === 'gemini'
        ? geminiVisionProblem(url, body, model)
        : responsesVisionProblem(url, body, options.provider, model);
    if (problem) return reply(400, { error: { message: problem } });
    const text = options.texts[Math.min(n, options.texts.length - 1)] ?? '';
    n += 1;
    if (options.provider === 'gemini') {
      return reply(200, { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] });
    }
    return reply(200, {
      id: 'resp_fake',
      status: 'completed',
      output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }],
    });
  };
}

// The member-visible selling point a model FAB object becomes.
export const pointsOf = (v: { selling_points: readonly { feature: string; benefit: string }[] }): string[] =>
  v.selling_points.map((p) => `${p.feature}: ${p.benefit}`);
