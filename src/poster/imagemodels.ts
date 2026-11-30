import { sniffMime, type ImageMime, type Provider } from './contract.js';
import { PosterError } from './errors.js';
import type { PosterAspect } from './formats.js';
import { errorCodeForStatus } from './models.js';
import { PICTURE_GUIDE } from './pictureguide.js';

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
  // A targeted edit of the previous picture (the first reference) rather than
  // a fresh picture: OpenAI takes low complexity for it.
  edit?: boolean;
  // A scene with many references or many listed items: Gemini thinks harder.
  complex?: boolean;
  // How many pictures to draw from this one request (default 1).
  variants?: number;
  // Gemini only: the interaction that drew the first reference, so a second
  // edit continues that conversation (server-side state) instead of starting cold.
  previous_interaction_id?: string;
}

export type { PosterAspect };

// Provider parameters per ratio, quality and resolution come from the picture
// guide (guides/picture-guide.json), validated at load: OpenAI takes only a
// legal pixel size, Gemini names the ratio and an uppercase image size, xAI
// has no 4:5 so it gets 3:4 and the compose crop fits the canvas.
//   https://developers.openai.com/api/docs/guides/image-generation
//   https://docs.x.ai/developers/model-capabilities/images/generation
const { openai: OPENAI, gemini: GEMINI, xai: XAI } = PICTURE_GUIDE.providers;

export interface Picture {
  data: Buffer;
  mime_type: ImageMime;
  // Gemini: the id of the interaction that returned this picture.
  interaction_id?: string;
}

export type ImageModel = (request: PictureRequest) => Promise<Picture>;
// The same call for N variants: OpenAI and xAI send n=N and keep every output;
// Gemini has no count parameter, so it makes N independent calls.
export type ImageVariantsModel = (request: PictureRequest) => Promise<Picture[]>;

export const MAX_VARIANTS = 10;

// The images[] limit of each provider's edit call (the picture guide holds it).
export const referenceLimit = (provider: Provider): number => PICTURE_GUIDE.providers[provider].max_references;

// Whether the scene is complex enough to ask Gemini for the higher thinking
// level: many inputs, or a long list of items the picture must hold.
export function isComplexScene(references: number, items: number): boolean {
  return references >= GEMINI.complex.min_references || items >= GEMINI.complex.min_items;
}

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

// One output as the provider returned it: base64 bytes, or an image URL.
type Found = { b64?: string; url?: string; interaction_id?: string };

interface Call {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  read: (body: unknown) => Found[];
}

function geminiCall(options: ImageModelOptions, request: PictureRequest): Call {
  const input: unknown[] = [{ type: 'text', text: request.prompt }];
  for (const ref of request.references) {
    input.push({ type: 'image', mime_type: ref.mime_type, data: ref.data.toString('base64') });
  }
  const body: Record<string, unknown> = {
    model: options.model,
    input,
    // The ratio is always explicit: the output follows the first input image otherwise.
    response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: GEMINI.aspect_ratio[request.aspect], image_size: GEMINI.image_size },
  };
  // Thinking is always on; the provider default applies to ordinary scenes.
  if (request.complex === true) body.generation_config = { thinking_level: GEMINI.complex.thinking_level };
  if (request.previous_interaction_id !== undefined) body.previous_interaction_id = request.previous_interaction_id;
  return {
    url: 'https://generativelanguage.googleapis.com/v1beta/interactions',
    headers: { 'x-goog-api-key': options.apiKey, 'Api-Revision': '2026-05-20' },
    body,
    read: (reply) => {
      const steps = field(reply, 'steps');
      if (!Array.isArray(steps)) return [];
      const found: Found[] = [];
      const id = field(reply, 'id');
      const interaction = typeof id === 'string' && id !== '' ? { interaction_id: id } : {};
      for (const step of steps) {
        if (field(step, 'type') !== 'model_output') continue;
        const content = field(step, 'content');
        if (!Array.isArray(content)) continue;
        for (const part of content) {
          const data = field(part, 'data');
          if (field(part, 'type') === 'image' && typeof data === 'string' && data !== '') found.push({ b64: data, ...interaction });
        }
      }
      return found.slice(0, 1);
    },
  };
}

const variantsOf = (request: PictureRequest): number => request.variants ?? 1;

function readData(reply: unknown): Found[] {
  const data = field(reply, 'data');
  if (!Array.isArray(data)) return [];
  return data.map((item) => {
    const b64 = field(item, 'b64_json');
    const url = field(item, 'url');
    return { b64: typeof b64 === 'string' ? b64 : undefined, url: typeof url === 'string' ? url : undefined };
  });
}

function openaiCall(options: ImageModelOptions, request: PictureRequest): Call {
  const body: Record<string, unknown> = {
    model: options.model,
    prompt: request.prompt,
    size: OPENAI.sizes[request.aspect],
    quality: OPENAI.quality,
    // High for a fresh picture (layout decisions are open), low for a targeted edit.
    complexity: request.edit === true ? OPENAI.complexity.edit : OPENAI.complexity.generate,
    output_format: 'png',
    n: variantsOf(request),
  };
  if (request.references.length > 0) {
    body.images = request.references.map((ref) => ({ image_url: dataUrl(ref.mime_type, ref.data) }));
  }
  return {
    url: `https://api.openai.com/v1/images/${request.references.length > 0 ? 'edits' : 'generations'}`,
    headers: { authorization: `Bearer ${options.apiKey}` },
    body,
    read: readData,
  };
}

function xaiCall(options: ImageModelOptions, request: PictureRequest): Call {
  const body: Record<string, unknown> = {
    model: options.model,
    prompt: request.prompt,
    n: variantsOf(request),
    aspect_ratio: XAI.aspect_ratio[request.aspect],
    resolution: XAI.resolution,
    quality: XAI.quality,
    response_format: 'b64_json',
  };
  if (request.references.length > 0) {
    body.images = request.references.map((ref) => ({ url: dataUrl(ref.mime_type, ref.data) }));
  }
  return {
    url: `https://api.x.ai/v1/images/${request.references.length > 0 ? 'edits' : 'generations'}`,
    headers: { authorization: `Bearer ${options.apiKey}` },
    body,
    read: readData,
  };
}

const CALLS: Record<Provider, (o: ImageModelOptions, r: PictureRequest) => Call> = {
  gemini: geminiCall,
  openai: openaiCall,
  xai: xaiCall,
};

export function createImageVariantsModel(options: ImageModelOptions): ImageVariantsModel {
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
  const decode = async (found: Found): Promise<Picture> => {
    let bytes: Buffer | undefined;
    if (found.b64 !== undefined && found.b64 !== '') {
      bytes = Buffer.from(found.b64, 'base64');
    } else if (found.url !== undefined) {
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
    return { data: bytes, mime_type: mime, ...(found.interaction_id === undefined ? {} : { interaction_id: found.interaction_id }) };
  };
  const one = async (request: PictureRequest): Promise<Picture[]> => {
    // The provider limit is enforced before dispatch; a caller that sends more
    // has a bug, so the call never leaves.
    if (request.references.length > referenceLimit(options.provider)) throw new PosterError('invalid_request');
    const call = CALLS[options.provider](options, request);
    const found = call.read(await post(call));
    if (found.length === 0) throw new PosterError('bad_model_output');
    return Promise.all(found.slice(0, variantsOf(request)).map(decode));
  };
  return async (request) => {
    const wanted = request.variants ?? 1;
    if (!Number.isInteger(wanted) || wanted < 1 || wanted > MAX_VARIANTS) throw new PosterError('invalid_request');
    if (options.provider !== 'gemini') return one(request);
    // Gemini has no reliable count parameter: N independent calls.
    const pictures = await Promise.all(Array.from({ length: wanted }, () => one({ ...request, variants: 1 })));
    return pictures.flat();
  };
}

export function createImageModel(options: ImageModelOptions): ImageModel {
  const many = createImageVariantsModel(options);
  return async (request) => {
    const [first] = await many({ ...request, variants: 1 });
    if (first === undefined) throw new PosterError('bad_model_output');
    return first;
  };
}
