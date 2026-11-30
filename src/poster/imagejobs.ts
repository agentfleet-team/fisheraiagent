import { randomUUID } from 'node:crypto';
import { renderPoster } from './compose.js';
import type { ImageAsset, ImageJobRequest, ImageMime, PictureVersionRecord, Provider, Stage } from './contract.js';
import { errorView, posterCodeOf, type PosterErrorView } from './errors.js';
import { DEFAULT_FORMAT_ID, FORMATS, getFormat } from './formats.js';
import type { ImageModel, Picture } from './imagemodels.js';
import { logLine, type PosterLogSink } from './log.js';
import { buildImagePrompt, PICTURE_PROMPT_VERSION } from './imageprompt.js';
import type { JobStatus, SubmitOutcome } from './jobs.js';

export interface ImageJobResult {
  mime_type: 'image/png';
  png: string; // base64 of the composed poster
  // The raw picture the compose node drew on (the model's output, or the
  // previous version's picture on a recompose). The page keeps it in the
  // version record so the next revision can send it back.
  picture: { mime_type: ImageMime; data: string };
  format: string;
  layout: string;
  // The picture prompt that drew the picture (rule 28). A recompose keeps
  // the previous version's record.
  picture_prompt_version?: PictureVersionRecord;
  width: number;
  height: number;
  gaps: string[];
}

export interface ImageJobView {
  job_id: string;
  status: JobStatus;
  stage: Stage;
  provider: Provider;
  // The brand-profile version the job carried, echoed back (#160).
  brand_profile_version?: number;
  result?: ImageJobResult;
  error?: PosterErrorView;
}

export interface ImageJobStoreDeps {
  // Builds the provider call for one job. The key lives only in this call's
  // closure; the store never holds it.
  modelFactory: (provider: Provider, apiKey: string) => ImageModel;
  logSink: PosterLogSink;
  now?: () => number;
}

const MAX_RUNNING_PER_MEMBER = 2;
const MAX_JOBS = 500;
const RESULT_TTL_MS = 60 * 60 * 1000;

// A record holds the job's outcome only. The assets, the brand text and the
// key are arguments of run() and are gone when it returns; the PNG itself
// goes back in the job view and is never written to disk or a database.
interface ImageJobRecord {
  owner: string;
  provider: Provider;
  brandProfileVersion?: number;
  status: JobStatus;
  finishedAt?: number;
  result?: ImageJobResult;
  error?: PosterErrorView;
}

export class ImageJobStore {
  private readonly records = new Map<string, ImageJobRecord>();

  constructor(private readonly deps: ImageJobStoreDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  submit(owner: string, request: ImageJobRequest, apiKey: string): SubmitOutcome {
    this.prune();
    let running = 0;
    for (const r of this.records.values()) {
      if (r.owner === owner && (r.status === 'queued' || r.status === 'running')) running += 1;
    }
    if (running >= MAX_RUNNING_PER_MEMBER) return { kind: 'too_many_jobs' };
    const id = randomUUID();
    this.records.set(id, {
      owner,
      provider: request.provider,
      ...(request.brand_profile_version === undefined ? {} : { brandProfileVersion: request.brand_profile_version }),
      status: 'queued',
    });
    logLine(this.deps.logSink, 'job_submitted', { job_id: id, provider: request.provider });
    setImmediate(() => void this.run(id, request, apiKey));
    return { kind: 'accepted', jobId: id };
  }

  get(owner: string, id: string): ImageJobView | undefined {
    const record = this.records.get(id);
    if (!record || record.owner !== owner) return undefined;
    const view: ImageJobView = {
      job_id: id,
      status: record.status,
      stage: record.status === 'done' ? 'image' : 'empty',
      provider: record.provider,
    };
    if (record.brandProfileVersion !== undefined) view.brand_profile_version = record.brandProfileVersion;
    if (record.result !== undefined) view.result = record.result;
    if (record.error !== undefined) view.error = record.error;
    return view;
  }

  private async run(id: string, request: ImageJobRequest, apiKey: string): Promise<void> {
    const record = this.records.get(id);
    if (!record) return;
    record.status = 'running';
    const ctx = { job_id: id, provider: request.provider };
    const node = (name: 'picture' | 'compose') => {
      const fields = { node: name, ...ctx };
      return {
        start: (pictureVersion?: string) =>
          logLine(this.deps.logSink, 'node_start', pictureVersion === undefined ? fields : { ...fields, picture_prompt_version: pictureVersion }),
        end: () => logLine(this.deps.logSink, 'node_end', fields),
        fail: (err: unknown) => logLine(this.deps.logSink, 'node_fail', { ...fields, code: posterCodeOf(err) }),
      };
    };
    try {
      // A revision keeps the version's own mode and (when the request does
      // not say otherwise) its format; a fresh job defaults to compose mode
      // and the default format.
      const textMode = request.text_mode ?? request.previous?.text_mode ?? 'compose';
      const format = getFormat(request.format ?? request.previous?.format) ?? FORMATS[DEFAULT_FORMAT_ID];
      let generated: Picture;
      let promptVersion: PictureVersionRecord | undefined;
      if (request.previous !== undefined && request.comment === undefined) {
        // Text/layout revision: recompose on the stored picture bytes. Zero
        // model calls — there is no picture node.
        generated = decodeAsset(request.previous.picture);
        promptVersion = request.previous.picture_prompt_version;
      } else {
        const refs = decodeRefs(request);
        // A picture revision puts the previous picture first on the edit
        // route; a fresh job gets only the brand references.
        const references =
          request.previous === undefined ? refs : [decodeAsset(request.previous.picture), ...refs];
        const prompt = buildImagePrompt({
          request,
          format,
          textMode,
          hasPrevious: request.previous !== undefined,
          photoCount: refs.length,
          ...(request.comment === undefined ? {} : { comment: request.comment }),
        });
        // picture: the model draws only the picture; the copy text enters the
        // prompt only in text_mode 'model'.
        promptVersion = { ...PICTURE_PROMPT_VERSION };
        const picture = node('picture');
        picture.start(promptVersion.id);
        try {
          const model = this.deps.modelFactory(request.provider, apiKey);
          generated = await model({ prompt, references, aspect: format.picture.aspect });
          picture.end();
        } catch (err) {
          picture.fail(err);
          throw err;
        }
      }
      // compose: code places the logo and (in compose mode) the text.
      const compose = node('compose');
      let poster;
      compose.start();
      try {
        poster = renderPoster({
          picture: generated,
          copy: request.copy,
          logo: request.logo === undefined ? undefined : decodeAsset(request.logo),
          text_mode: textMode,
          format,
        });
        compose.end();
      } catch (err) {
        compose.fail(err);
        throw err;
      }
      const gaps: string[] = [];
      if (request.logo === undefined) gaps.push('logo');
      // Photos only feed the model call; a recompose never uses them.
      if (request.comment !== undefined || request.previous === undefined) {
        if ((request.photos ?? []).length === 0) gaps.push('photos');
      }
      record.result = {
        mime_type: 'image/png',
        png: poster.png.toString('base64'),
        picture: { mime_type: generated.mime_type, data: generated.data.toString('base64') },
        format: format.id,
        layout: format.layout,
        ...(promptVersion === undefined ? {} : { picture_prompt_version: promptVersion }),
        width: poster.width,
        height: poster.height,
        gaps,
      };
      record.status = 'done';
      logLine(this.deps.logSink, 'job_done', { job_id: id, provider: request.provider });
    } catch (err) {
      const code = posterCodeOf(err);
      record.error = errorView(code);
      record.status = 'failed';
      logLine(this.deps.logSink, 'job_failed', { job_id: id, provider: request.provider, code });
    }
    record.finishedAt = this.now();
  }

  private prune(): void {
    const now = this.now();
    for (const [id, r] of this.records) {
      if (r.finishedAt !== undefined && now - r.finishedAt > RESULT_TTL_MS) this.records.delete(id);
    }
    if (this.records.size < MAX_JOBS) return;
    for (const [id, r] of this.records) {
      if (r.finishedAt !== undefined) this.records.delete(id);
      if (this.records.size < MAX_JOBS) return;
    }
  }
}

// Assets are validated at the validate node (base64 already checked); decode
// once here for the provider reference list. Only the member's product photos
// are references; the logo never goes to any image model, in any mode or job
// kind. The placed logo always comes from the uploaded file, by code.
function decodeAsset(asset: ImageAsset): { data: Buffer; mime_type: ImageMime } {
  const data = Buffer.from(asset.data, 'base64');
  return { data, mime_type: asset.mime_type };
}

function decodeRefs(request: ImageJobRequest): { data: Buffer; mime_type: ImageMime }[] {
  return (request.photos ?? []).map(decodeAsset);
}
