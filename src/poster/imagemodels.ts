import { sniffMime, type ImageMime, type Provider } from './contract.js';
import { PosterError } from './errors.js';
import type { PosterAspect } from './formats.js';
import { errorCodeForStatus } from './models.js';

// The image port: one picture call per provider, used by the picture node of
// an image job. A failure throws PosterError with a fixed code; upstream text
// never leaves this module. Request shapes follow the official references the
// X1 harness verified (allen-ai-os tools/fisheraiagent/x1_poster_text,
// checked 2026-11-30):
//   gemini  POST /v1beta/interactions
//           https://ai.google.dev/gemini-api/docs/image-generation
//           output mime is image/jpeg only — the live endpoint rejects
//           image/png with HTTP 400 (allen-ai-os#2071 lesson)
//   openai  POST /v1/images/generations, /v1/images/edits when reference
//           images are present (JSON images:[{image_url:data-url}])
//           https://developers.openai.com/api/reference/resources/images/
//   xai     POST /v1/images/generations, /v1/images/edits (images:[{url}])
//           https://docs.x.ai/developers/rest-api-reference/inference/images

export interface PictureRequest {
  // The model draws the picture only: the prompt never carries key material
  // and the text layer is code's job (or the model's, in text_mode 'model').
  prompt: string;
  // Reference images the model may draw from (the previous picture, product photos; never the logo).
  references: { mime_type: ImageMime; data: Buffer }[];
  // The poster format's ratio. Each adapter maps it to the provider's own
  // size or aspect parameter.
  aspect: PosterAspect;
}

export type { PosterAspect };

// Provider parameters per ratio. Gemini takes both ratios by name. OpenAI
// takes only a pixel size (custom WIDTHxHEIGHT: multiples of 16, ratio
// within 1:3..3:1). xAI has no 4:5, so it gets its nearest portrait, 3:4;
// the prompt still states 4:5 and the compose crop fits the canvas.
//   https://developers.openai.com/api/docs/guides/image-generation
//   https://docs.x.ai/developers/model-capabilities/images/generation
export const OPENAI_SIZE: Record<PosterAspect, string> = { '4:5': '1024x1280', '9:16': '1152x2048', '1:1': '1024x1024' };
export const XAI_ASPECT: Record<PosterAspect, string> = { '4:5': '3:4', '9:16': '9:16', '1:1': '1:1' };

export interface Picture {
  data: Buffer;
  mime_type: ImageMime;
}

export type ImageModel = (request: PictureRequest) => Promise<Picture>;

export interface ImageModelOptions {
  provider: Provider;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

// Image generation takes longer than a copy call (X1 mean ~20s, tail ~31s).
const DEFAULT_TIMEOUT_MS = 240_000;

const dataUrl = (mime: ImageMime, data: Buffer): string => `data:${mime};base64,${data.toString('base64')}`;

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value ? Reflect.get(value, key) : undefined;
}

interface Call {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  read: (body: unknown) => string | { b64?: string; url?: string };
}

function geminiCall(options: ImageModelOptions, request: PictureRequest): Call {
  const input: unknown[] = [{ type: 'text', text: request.prompt }];
  for (const ref of request.references) {
    input.push({ type: 'image', mime_type: ref.mime_type, data: ref.data.toString('base64') });
  }
  return {
    url: 'https://generativelanguage.googleapis.com/v1beta/interactions',
    headers: { 'x-goog-api-key': options.apiKey, 'Api-Revision': '2026-05-20' },
    body: {
      model: options.model,
      input,
      response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: request.aspect, image_size: '1K' },
    },
    read: (body) => {
      const steps = field(body, 'steps');
      if (!Array.isArray(steps)) return '';
      for (const step of steps) {
        if (field(step, 'type') !== 'model_output') continue;
        const content = field(step, 'content');
        if (!Array.isArray(content)) continue;
        for (const part of content) {
          const data = field(part, 'data');
          if (field(part, 'type') === 'image' && typeof data === 'string' && data !== '') return data;
        }
      }
      return '';
    },
  };
}

function openaiCall(options: ImageModelOptions, request: PictureRequest): Call {
  const body: Record<string, unknown> = {
    model: options.model,
    prompt: request.prompt,
    size: OPENAI_SIZE[request.aspect],
    quality: 'medium',
    output_format: 'png',
    n: 1,
  };
  if (request.references.length > 0) {
    body.images = request.references.map((ref) => ({ image_url: dataUrl(ref.mime_type, ref.data) }));
  }
  return {
    url: `https://api.openai.com/v1/images/${request.references.length > 0 ? 'edits' : 'generations'}`,
    headers: { authorization: `Bearer ${options.apiKey}` },
    body,
    read: (body) => ({ b64: readB64(body) }),
  };
}

function xaiCall(options: ImageModelOptions, request: PictureRequest): Call {
  const body: Record<string, unknown> = {
    model: options.model,
    prompt: request.prompt,
    n: 1,
    aspect_ratio: XAI_ASPECT[request.aspect],
    resolution: '1k',
    quality: 'medium',
    response_format: 'b64_json',
  };
  if (request.references.length > 0) {
    body.images = request.references.map((ref) => ({ url: dataUrl(ref.mime_type, ref.data) }));
  }
  return {
    url: `https://api.x.ai/v1/images/${request.references.length > 0 ? 'edits' : 'generations'}`,
    headers: { authorization: `Bearer ${options.apiKey}` },
    body,
    read: (body) => {
      const data = field(body, 'data');
      const item = Array.isArray(data) ? data[0] : undefined;
      const b64 = field(item, 'b64_json');
      const url = field(item, 'url');
      return { b64: typeof b64 === 'string' ? b64 : undefined, url: typeof url === 'string' ? url : undefined };
    },
  };
}

function readB64(body: unknown): string | undefined {
  const data = field(body, 'data');
  const item = Array.isArray(data) ? data[0] : undefined;
  const b64 = field(item, 'b64_json');
  return typeof b64 === 'string' ? b64 : undefined;
}

const CALLS: Record<Provider, (o: ImageModelOptions, r: PictureRequest) => Call> = {
  gemini: geminiCall,
  openai: openaiCall,
  xai: xaiCall,
};

export function createImageModel(options: ImageModelOptions): ImageModel {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const post = async (call: Call): Promise<unknown> => {
    let res: Response;
    try {
      res = await fetchImpl(call.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...call.headers },
        body: JSON.stringify(call.body),
        signal: AbortSignal.timeout(timeout),
      });
    } catch {
      throw new PosterError('upstream_timeout');
    }
    const text = await res.text().catch(() => '');
    if (!res.ok) throw new PosterError(errorCodeForStatus(res.status, text.slice(0, 2000)));
    try {
      return JSON.parse(text);
    } catch {
      throw new PosterError('bad_model_output');
    }
  };
  return async (request) => {
    const call = CALLS[options.provider](options, request);
    const parsed = await post(call);
    const found = call.read(parsed);
    const b64 = typeof found === 'string' ? found : (found.b64 ?? '');
    let bytes: Buffer | undefined;
    if (b64 !== '') {
      bytes = Buffer.from(b64, 'base64');
    } else if (typeof found !== 'string' && found.url !== undefined) {
      // xAI may return an image URL even when asked for b64_json; fetch it.
      let res: Response;
      try {
        res = await fetchImpl(found.url, { signal: AbortSignal.timeout(timeout) });
      } catch {
        throw new PosterError('upstream_timeout');
      }
      if (!res.ok) throw new PosterError('upstream_rejected');
      bytes = Buffer.from(await res.arrayBuffer());
    }
    if (bytes === undefined || bytes.length === 0) throw new PosterError('bad_model_output');
    const mime = sniffMime(bytes);
    if (mime === undefined) throw new PosterError('bad_model_output');
    return { data: bytes, mime_type: mime };
  };
}
