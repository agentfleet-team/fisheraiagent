import { randomUUID } from 'node:crypto';
import { checkDraft } from './check.js';
import type { CopyDraft, CopyRequest, Provider, Stage } from './contract.js';
import { errorView, PosterError, posterCodeOf, type PosterErrorCode, type PosterErrorView } from './errors.js';
import { logLine, type PosterLogFields, type PosterLogSink } from './log.js';
import type { CopyModel } from './models.js';
import { buildDraftPrompt, buildRepairPrompt, SYSTEM_PROMPT } from './prompt.js';

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface CopyJobView {
  job_id: string;
  status: JobStatus;
  stage: Stage;
  provider: Provider;
  result?: CopyDraft;
  error?: PosterErrorView;
}

export interface JobStoreDeps {
  // Builds the provider call for one job. The key lives only in this call's
  // closure; the store never holds it.
  modelFactory: (provider: Provider, apiKey: string) => CopyModel;
  logSink: PosterLogSink;
  now?: () => number;
}

// One repair call after a failed check, then the job fails.
export const MAX_REPAIR_CALLS = 1;
export const MAX_RUNNING_PER_MEMBER = 2;
const MAX_JOBS = 500;
const RESULT_TTL_MS = 60 * 60 * 1000;

// A record holds the job's outcome only. The brief, the brand text and the
// key are arguments of run() and are gone when it returns.
interface JobRecord {
  owner: string;
  provider: Provider;
  status: JobStatus;
  finishedAt?: number;
  result?: CopyDraft;
  error?: PosterErrorView;
}

export type SubmitOutcome = { kind: 'accepted'; jobId: string } | { kind: 'too_many_jobs' };

export class CopyJobStore {
  private readonly records = new Map<string, JobRecord>();

  constructor(private readonly deps: JobStoreDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  submit(owner: string, request: CopyRequest, apiKey: string): SubmitOutcome {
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

  // A job is visible to the member who submitted it, and to nobody else.
  get(owner: string, id: string): CopyJobView | undefined {
    const record = this.records.get(id);
    if (!record || record.owner !== owner) return undefined;
    const view: CopyJobView = {
      job_id: id,
      status: record.status,
      stage: record.status === 'done' ? 'copy' : 'empty',
      provider: record.provider,
    };
    if (record.result !== undefined) view.result = record.result;
    if (record.error !== undefined) view.error = record.error;
    return view;
  }

  private async run(id: string, request: CopyRequest, apiKey: string): Promise<void> {
    const record = this.records.get(id);
    if (!record) return;
    record.status = 'running';
    try {
      const model = this.deps.modelFactory(request.provider, apiKey);
      record.result = await draftAndCheck(model, request, { job_id: id, provider: request.provider, sink: this.deps.logSink });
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

interface NodeLogContext {
  job_id: string;
  provider: Provider;
  sink: PosterLogSink;
}

// The draft node and the check node: one model call, then up to
// MAX_REPAIR_CALLS repair calls that name the failed checks. Every model
// call is a draft attempt and every checkDraft run a check attempt; each
// logs node_start then node_end, or node_fail with the fixed code that
// ends the job.
async function draftAndCheck(model: CopyModel, request: CopyRequest, ctx: NodeLogContext): Promise<CopyDraft> {
  const sources = { brief: request.brief, brandText: request.brand_text };
  const draft = async (attempt: number, prompt: string): Promise<string> => {
    const fields: PosterLogFields = { node: 'draft', job_id: ctx.job_id, provider: ctx.provider, attempt };
    logLine(ctx.sink, 'node_start', fields);
    try {
      const out = await model({ system: SYSTEM_PROMPT, prompt });
      logLine(ctx.sink, 'node_end', fields);
      return out;
    } catch (err) {
      logLine(ctx.sink, 'node_fail', { ...fields, code: posterCodeOf(err) });
      throw err;
    }
  };
  let output = await draft(0, buildDraftPrompt(request));
  for (let attempt = 0; ; attempt += 1) {
    const fields: PosterLogFields = { node: 'check', job_id: ctx.job_id, provider: ctx.provider, attempt };
    logLine(ctx.sink, 'node_start', fields);
    const checked = checkDraft(output, sources);
    if (checked.ok) {
      logLine(ctx.sink, 'node_end', fields);
      return checked.draft;
    }
    if (attempt >= MAX_REPAIR_CALLS) {
      const code: PosterErrorCode = checked.kind === 'invented' ? 'invented_fact' : 'bad_model_output';
      logLine(ctx.sink, 'node_fail', { ...fields, code });
      throw new PosterError(code);
    }
    // The check ran and named problems; the repair call is the next attempt.
    logLine(ctx.sink, 'node_end', fields);
    output = await draft(attempt + 1, buildRepairPrompt(request, output, checked.problems));
  }
}
