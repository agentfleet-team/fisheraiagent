import type { ImageMime, Provider } from './contract.js';
import { PosterError } from './errors.js';
import { BASE_URLS, errorCodeForStatus } from './models.js';

// The vision port: one text-out call per provider that takes images, used by
// the check node of an image job. It is the copy model's endpoint with image
// parts added to the user turn. A failure throws PosterError with a fixed
// code; upstream text never leaves this module. Shapes follow:
//   gemini  POST /v1beta/models/{model}:generateContent, parts[].inlineData
//           https://ai.google.dev/gemini-api/docs/image-understanding
//   openai  POST /v1/responses, content[] of input_text and input_image
//           https://platform.openai.com/docs/guides/images-vision
//   xai     POST /v1/responses, the same item types
//           https://docs.x.ai/developers/model-capabilities/images/understanding

export interface VisionRequest {
  system: string;
  prompt: string;
  images: { mime_type: ImageMime; data: Buffer }[];
}

export type VisionModel = (request: VisionRequest) => Promise<string>;

export interface VisionModelOptions {
  provider: Provider;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;

const dataUrl = (mime: ImageMime, data: Buffer): string => `data:${mime};base64,${data.toString('base64')}`;

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value ? Reflect.get(value, key) : undefined;
}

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
}

function buildCall(options: VisionModelOptions, request: VisionRequest): Call {
  const base = BASE_URLS[options.provider];
  switch (options.provider) {
    case 'gemini':
      return {
        url: `${base}/v1beta/models/${encodeURIComponent(options.model)}:generateContent`,
        headers: { 'x-goog-api-key': options.apiKey },
        body: {
          systemInstruction: { parts: [{ text: request.system }] },
          contents: [
            {
              role: 'user',
              parts: [
                { text: request.prompt },
                ...request.images.map((i) => ({ inlineData: { mimeType: i.mime_type, data: i.data.toString('base64') } })),
              ],
            },
          ],
          generationConfig: { responseMimeType: 'application/json' },
        },
        read: geminiText,
      };
    case 'openai':
      return {
        url: `${base}/v1/responses`,
        headers: { authorization: `Bearer ${options.apiKey}` },
        body: {
          model: options.model,
          instructions: request.system,
          input: [
            {
              role: 'user',
              content: [
                { type: 'input_text', text: request.prompt },
                ...request.images.map((i) => ({ type: 'input_image', image_url: dataUrl(i.mime_type, i.data) })),
              ],
            },
          ],
          text: { format: { type: 'json_object' } },
          store: false,
        },
        read: responsesText,
      };
    case 'xai':
      return {
        url: `${base}/v1/responses`,
        headers: { authorization: `Bearer ${options.apiKey}` },
        body: {
          model: options.model,
          input: [
            { role: 'system', content: request.system },
            {
              role: 'user',
              content: [
                { type: 'input_text', text: request.prompt },
                ...request.images.map((i) => ({ type: 'input_image', image_url: dataUrl(i.mime_type, i.data) })),
              ],
            },
          ],
          store: false,
        },
        read: responsesText,
      };
  }
}

export function createVisionModel(options: VisionModelOptions): VisionModel {
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (request) => {
    const call = buildCall(options, request);
    let res: Response;
    try {
      res = await fetchImpl(call.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...call.headers },
        body: JSON.stringify(call.body),
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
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
    if (out.trim() === '') throw new PosterError('bad_model_output');
    return out;
  };
}
