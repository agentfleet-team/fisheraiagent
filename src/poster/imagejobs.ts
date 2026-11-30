import { randomUUID } from 'node:crypto';
import { renderPoster } from './compose.js';
import type { ImageAsset, ImageJobRequest, ImageMime, Provider, Stage } from './contract.js';
import { errorView, posterCodeOf, type PosterErrorView } from './errors.js';
import type { ImageModel } from './imagemodels.js';
import { logLine, type PosterLogSink } from './log.js';
import { buildModelTextPrompt, buildPicturePrompt } from './prompt.js';
import type { JobStatus, SubmitOutcome } from './jobs.js';

export interface ImageJobResult {
  mime_type: 'image/png';
  png: string; // base64
  width: number;
  height: number;
  gaps: string[];
}

export interface ImageJobView {
  job_id: string;
  status: JobStatus;
  stage: Stage;
  provider: Provider;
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
    this.records.set(id, { owner, provider: request.provider, status: 'queued' });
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
        start: () => logLine(this.deps.logSink, 'node_start', fields),
        end: () => logLine(this.deps.logSink, 'node_end', fields),
        fail: (err: unknown) => logLine(this.deps.logSink, 'node_fail', { ...fields, code: posterCodeOf(err) }),
      };
    };
    try {
      const textMode = request.text_mode ?? 'compose';
      const refs = decodeRefs(request);
      // picture: the model draws only the picture; the copy text enters the
      // prompt only in text_mode 'model'.
      const picture = node('picture');
      let generated;
      picture.start();
      try {
        const model = this.deps.modelFactory(request.provider, apiKey);
        generated = await model({
          prompt: textMode === 'model' ? buildModelTextPrompt(request) : buildPicturePrompt(request),
          references: refs,
        });
        picture.end();
      } catch (err) {
        picture.fail(err);
        throw err;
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
        });
        compose.end();
      } catch (err) {
        compose.fail(err);
        throw err;
      }
      const gaps: string[] = [];
      if (request.logo === undefined) gaps.push('logo');
      if ((request.photos ?? []).length === 0) gaps.push('photos');
      record.result = {
        mime_type: 'image/png',
        png: poster.png.toString('base64'),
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
// once here for the provider reference list. In compose mode the logo rides as
// a reference image (brand context); in model mode it never goes to the model.
// The placed logo always comes from the uploaded file, by code.
function decodeAsset(asset: ImageAsset): { data: Buffer; mime_type: ImageMime } {
  const data = Buffer.from(asset.data, 'base64');
  return { data, mime_type: asset.mime_type };
}

function decodeRefs(request: ImageJobRequest): { data: Buffer; mime_type: ImageMime }[] {
  const refs: { data: Buffer; mime_type: ImageMime }[] = [];
  if (request.logo !== undefined && request.text_mode !== 'model') refs.push(decodeAsset(request.logo));
  for (const photo of request.photos ?? []) refs.push(decodeAsset(photo));
  return refs;
}
