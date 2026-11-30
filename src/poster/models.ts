import { PosterError, UnreadableReplyError, type PosterErrorCode } from './errors.js';
import type { Provider } from './contract.js';

// The provider port: one text model call per provider. A failure throws
// PosterError with a fixed code; upstream text never leaves this module.
// Request shapes follow each provider's official reference:
//   gemini  POST /v1beta/models/{model}:generateContent
//           https://ai.google.dev/api/generate-content
//   openai  POST /v1/responses (Responses API)
//           https://platform.openai.com/docs/api-reference/responses/create
//   xai     POST /v1/responses (OpenAI-compatible Responses API)
//           https://docs.x.ai/developers/model-capabilities/text/generate-text

// Whole token counts of one call (numbers only), as the provider reports them.
export interface ModelUsage {
  promptTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
}

// Gemini `generationConfig.thinkingConfig.thinkingLevel`
// (https://ai.google.dev/api/generate-content, GenerationConfig.ThinkingConfig;
// levels and per-model support: https://ai.google.dev/gemini-api/docs/thinking).
// The default model gemini-3.8-flash supports low, medium and high (default
// medium) and refuses minimal. The field is for Gemini 3 or later; an earlier
// model refuses it. The other providers ignore it.
export type ThinkingLevel = 'low' | 'medium' | 'high';

export interface ModelRequest {
  system: string;
  prompt: string;
  thinking?: ThinkingLevel;
  // Called once with the token counts of a successful call.
  onUsage?: (usage: ModelUsage) => void;
  // Aborts the call when the caller's per-attempt limit passes.
  signal?: AbortSignal;
}

export type CopyModel = (request: ModelRequest) => Promise<string>;

export interface ModelFactoryOptions {
  provider: Provider;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export const BASE_URLS: Readonly<Record<Provider, string>> = {
  gemini: 'https://generativelanguage.googleapis.com',
  openai: 'https://api.openai.com',
  xai: 'https://api.x.ai',
};

const DEFAULT_TIMEOUT_MS = 120_000;

export function errorCodeForStatus(status: number, bodyHint: string): PosterErrorCode {
  if (status === 429) return 'quota_exceeded';
  if (status === 401 || status === 403) return 'key_rejected';
  // Gemini answers a bad key with 400 and an API_KEY_INVALID status.
  if (status === 400) return /api.?key/i.test(bodyHint) ? 'key_rejected' : 'upstream_rejected';
  if (status === 404) return 'model_not_found';
  if (status === 408 || status >= 500) return 'upstream_timeout';
  return 'upstream_rejected';
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value ? Reflect.get(value, key) : undefined;
}

// The text of an OpenAI-style Responses reply: the output_text parts of every
// message item, joined.
function responsesText(body: unknown): string {
  const output = field(body, 'output');
  if (!Array.isArray(output)) return '';
  const parts: string[] = [];
  for (const item of output) {
    if (field(item, 'type') !== 'message') continue;
    const content = field(item, 'content');
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      const text = field(part, 'text');
      if (field(part, 'type') === 'output_text' && typeof text === 'string') parts.push(text);
    }
  }
  return parts.join('');
}

function geminiText(body: unknown): string {
  const candidates = field(body, 'candidates');
  if (!Array.isArray(candidates)) return '';
  const parts = field(field(candidates[0], 'content'), 'parts');
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => field(p, 'text'))
    .filter((t): t is string => typeof t === 'string')
    .join('');
}

interface Call {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  read: (body: unknown) => string;
  usage: (body: unknown) => ModelUsage;
}

const count = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined);

// Gemini `usageMetadata`: promptTokenCount, candidatesTokenCount, thoughtsTokenCount.
function geminiUsage(body: unknown): ModelUsage {
  const meta = field(body, 'usageMetadata');
  const out: ModelUsage = {};
  const prompt = count(field(meta, 'promptTokenCount'));
  const output = count(field(meta, 'candidatesTokenCount'));
  const thought = count(field(meta, 'thoughtsTokenCount'));
  if (prompt !== undefined) out.promptTokens = prompt;
  if (output !== undefined) out.outputTokens = output;
  if (thought !== undefined) out.thoughtTokens = thought;
  return out;
}

const noUsage = (): ModelUsage => ({});

function buildCall(options: ModelFactoryOptions, request: ModelRequest): Call {
  const base = BASE_URLS[options.provider];
  switch (options.provider) {
    case 'gemini':
      return {
        url: `${base}/v1beta/models/${encodeURIComponent(options.model)}:generateContent`,
        headers: { 'x-goog-api-key': options.apiKey },
        body: {
          systemInstruction: { parts: [{ text: request.system }] },
          contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            ...(request.thinking === undefined ? {} : { thinkingConfig: { thinkingLevel: request.thinking.toUpperCase() } }),
          },
        },
        read: geminiText,
        usage: geminiUsage,
      };
    case 'openai':
      return {
        url: `${base}/v1/responses`,
        headers: { authorization: `Bearer ${options.apiKey}` },
        body: {
          model: options.model,
          instructions: request.system,
          input: request.prompt,
          text: { format: { type: 'json_object' } },
          store: false,
        },
        read: responsesText,
        usage: noUsage,
      };
    case 'xai':
      return {
        url: `${base}/v1/responses`,
        headers: { authorization: `Bearer ${options.apiKey}` },
        body: {
          model: options.model,
          input: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.prompt },
          ],
          store: false,
        },
        read: responsesText,
        usage: noUsage,
      };
  }
}

export function createCopyModel(options: ModelFactoryOptions): CopyModel {
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (request) => {
    const call = buildCall(options, request);
    let res: Response;
    try {
      res = await fetchImpl(call.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...call.headers },
        body: JSON.stringify(call.body),
        signal: AbortSignal.any([AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS), ...(request.signal === undefined ? [] : [request.signal])]),
      });
    } catch {
      throw new PosterError('upstream_timeout');
    }
    const text = await res.text().catch(() => '');
    if (!res.ok) throw new PosterError(errorCodeForStatus(res.status, text.slice(0, 2000)));
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new PosterError('bad_model_output');
    }
    const out = call.read(parsed);
    if (out.trim() === '') throw new UnreadableReplyError('not_json');
    request.onUsage?.(call.usage(parsed));
    return out;
  };
}
