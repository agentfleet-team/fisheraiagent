import { randomUUID } from 'node:crypto';
import { checkDraft, checkRevision, claimValues, numbers, parseDraft, parseRevision, sellingPointText, versionClaimText, type CheckPass, type CheckResult, type FrozenBrief, type InternalStrategy } from './check.js';
import { judgeHeadlines } from './judge.js';
import { draftFallbackVersion, reviseFallbackVersion } from './fallback.js';
import { scoreVersions, type ScoreInput, type VersionScore } from './score.js';
import { BLOCK_ORDER, FIELD_ORDER, NOTES_TITLE, SUGGESTIONS_TITLE, assumptionsHead, assumptionsLine, noteBlocks, normalizeQuestions, packFor, scopeLine } from './guide/checks.js';
import { industryRow } from './industries.js';
import { localizeLines } from './localize.js';
import { isCjkBrief } from './guide/expert.js';
import { REPLY_REPAIR_SYSTEM, buildReplyRepairPrompt, fallbackReply, finalReplyGate, joinReplyParts, parseReplyRepair, replyPartsProblems, replyProblems, trimReply, type RawReply, type ReplyCheckInput, type ReplyProblem } from './guide/replycheck.js';
import { memberWords, replyLocale } from './guide/replystyle.js';
import { positionProof, positionWord } from './guide/position.js';
import { applyAnswers, applyReplacements, parseComment, type ParsedComment } from './comment.js';
import { menuLabel } from './guide/menulabels.js';
import { COPY_PROMPT_VERSION, FRAME_OF } from './copyprompt.js';
import { draftToMarkdown, isOpenField, isReviseRequest, type Assumptions, type CopyDraft, type CopyResult, type CopyVersion, type CopyJobRequest, type CopyRequest, type Provider, type Purpose, type Question, type ReviseRequest, type Stage, type NoteFacts } from './contract.js';
import { bound, deliverToTenant, type DiscordApiFactory, type TenantDeliveryInput } from '../discord/deliver.js';
import { errorView, faultOf, PosterError, posterCodeOf, type PosterErrorCode, type PosterErrorView } from './errors.js';
import { logLine, type PosterLogFields, type PosterLogSink, type PosterNode } from './log.js';
import type { CopyModel } from './models.js';
import { brandSourceText, buildDraftPrompt, buildRepairPrompt, buildRevisePrompt, buildReviseRepairPrompt, SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE } from './prompt.js';
import type { Tenant } from '../tenants.js';

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';
// The part of a running job: writing the draft, checking it, improving it
// after a failed check, or putting the notes into the member's language.
export type CopyStep = 'writing' | 'checking' | 'improving' | 'translating';

export type PosterDeliveryStatus = 'sent' | 'refused' | 'failed' | 'none';

export interface PosterDeliveryView {
  status: PosterDeliveryStatus;
  message_id?: string;
  // A fixed failure code; set by the image job only.
  code?: 'delivery_failed' | 'invalid_config' | 'attachment_too_large';
}

export const COPY_WORKING_LINE = 'Working on the copy.';
export const COPY_MESSAGE_MAX = 2000;

export function copyFailedLine(code: PosterErrorCode): string {
  return `Copy failed: ${code}`;
}

export interface CopyJobView {
  job_id: string;
  status: JobStatus;
  stage: Stage;
  // What a running job is doing now; the page words it in plain language.
  step?: CopyStep;
  provider: Provider;
  // The brand-profile version the job carried, echoed back (#160).
  brand_profile_version?: number;
  result?: CopyResult;
  error?: PosterErrorView;
  delivery?: PosterDeliveryView;
}

export interface CopyDeliveryOpts {
  tenant: Tenant;
  deliverTo?: string;
  discord?: DiscordApiFactory;
}

export interface JobStoreDeps {
  // Builds the provider call for one job. The key lives only in this call's
  // closure; the store never holds it.
  modelFactory: (provider: Provider, apiKey: string) => CopyModel;
  logSink: PosterLogSink;
  now?: () => number;
  // Per-attempt limits of the writer calls, in milliseconds. Defaults:
  // WRITER_LIMIT_MS. The judge and score calls keep the provider limit.
  writerLimitsMs?: Partial<Record<'draft' | 'revise' | 'reply', number>>;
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
  brandProfileVersion?: number;
  status: JobStatus;
  step?: CopyStep;
  finishedAt?: number;
  result?: CopyResult;
  error?: PosterErrorView;
  delivery?: PosterDeliveryView;
}

export type CopyJobForImage =
  | { kind: 'missing' }
  | { kind: 'not_ready' }
  | { kind: 'failed' }
  | { kind: 'done'; versions: CopyVersion[] };

export type SubmitOutcome = { kind: 'accepted'; jobId: string } | { kind: 'too_many_jobs' };

export class CopyJobStore {
  private readonly records = new Map<string, JobRecord>();

  constructor(private readonly deps: JobStoreDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  submit(owner: string, request: CopyJobRequest, apiKey: string, delivery?: CopyDeliveryOpts): SubmitOutcome {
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
      ...(delivery === undefined ? {} : { delivery: { status: 'none' } }),
    });
    logLine(this.deps.logSink, 'job_submitted', { job_id: id, provider: request.provider });
    setImmediate(() => void this.run(id, request, apiKey, delivery));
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
    if (record.status === 'running' && record.step !== undefined) view.step = record.step;
    if (record.brandProfileVersion !== undefined) view.brand_profile_version = record.brandProfileVersion;
    if (record.result !== undefined) view.result = record.result;
    if (record.error !== undefined) view.error = record.error;
    if (record.delivery !== undefined) view.delivery = record.delivery;
    return view;
  }

  // What a bearer image job needs from a copy job: the versions of a done
  // job inside its 1 h life. A missing, expired or foreign job is one answer
  // ('missing'), so the caller cannot tell them apart.
  forImage(owner: string, id: string): CopyJobForImage {
    const record = this.records.get(id);
    if (!record || record.owner !== owner) return { kind: 'missing' };
    if (record.finishedAt !== undefined && this.now() - record.finishedAt > RESULT_TTL_MS) return { kind: 'missing' };
    if (record.status === 'failed') return { kind: 'failed' };
    if (record.status !== 'done' || record.result === undefined) return { kind: 'not_ready' };
    return { kind: 'done', versions: record.result.versions };
  }

  private async run(id: string, request: CopyJobRequest, apiKey: string, delivery?: CopyDeliveryOpts): Promise<void> {
    const record = this.records.get(id);
    if (!record) return;
    record.status = 'running';
    if (delivery !== undefined && delivery.deliverTo !== undefined) {
      record.delivery = await postCopyDelivery(delivery, { content: COPY_WORKING_LINE });
    }
    try {
      const model = this.deps.modelFactory(request.provider, apiKey);
      const ctx: NodeLogContext = {
        job_id: id,
        provider: request.provider,
        sink: this.deps.logSink,
        now: () => this.now(),
        writerLimitsMs: { ...WRITER_LIMIT_MS, ...this.deps.writerLimitsMs },
        step: (step) => {
          record.step = step;
        },
      };
      const made = isReviseRequest(request)
        ? await reviseAndCheck(model, request, ctx)
        : await draftAndCheck(model, request, ctx);
      const prepared = prepareResult(made, request);
      record.result = prepared.result;
      const finish = (): void => {
        record.status = 'done';
        logLine(this.deps.logSink, 'job_done', {
          job_id: id,
          provider: request.provider,
          purpose: made.assumptions.purpose.value,
          frames: made.strategies.map((s) => `${s.frame.toLowerCase()}:${s.life_forces.join(',')}:${(s.hook ?? '').toLowerCase()}:${(s.formula ?? '').toLowerCase()}`).join('|'),
        });
      };
      if (delivery === undefined) finish();
      if (prepared.translation !== undefined) {
        void localizeAfterDone(record, made, request, prepared.translation, model, ctx).catch(() => undefined);
      }
      if (delivery !== undefined) {
        // Delivery waits for the reply to settle so the thread summary never
        // races the copy. A bearer job is terminal only when its reply and
        // delivery receipt are final; cookie jobs keep the fire-and-forget reply.
        const reply = await settleReply(made, request, model, ctx).catch(() => undefined);
        if (reply !== undefined && record.result !== undefined) record.result.reply = reply;
        if (delivery.deliverTo !== undefined && record.delivery?.status !== 'refused') {
          record.delivery = await postCopyDelivery(delivery, () => summaryMessage(record.result));
        }
        finish();
      } else {
        void settleReply(made, request, model, ctx)
          .then((reply) => {
            if (reply !== undefined && record.result !== undefined) record.result.reply = reply;
          })
          .catch(() => undefined);
        await Promise.resolve();
      }
    } catch (err) {
      const code = posterCodeOf(err);
      record.error = errorView(code);
      if (delivery !== undefined && delivery.deliverTo !== undefined && record.delivery?.status !== 'refused') {
        record.delivery = await postCopyDelivery(delivery, { content: copyFailedLine(code) });
      }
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

async function postCopyDelivery(delivery: CopyDeliveryOpts, input: TenantDeliveryInput): Promise<PosterDeliveryView> {
  const target = delivery.deliverTo;
  if (target === undefined) return { status: 'none' };
  const result = await deliverToTenant(delivery.tenant, target, input, {
    ...(delivery.discord === undefined ? {} : { discord: delivery.discord }),
  });
  if (result.status === 'sent') return { status: 'sent', message_id: result.message_id };
  if (result.code === 'delivery_refused') return { status: 'refused' };
  return { status: 'failed' };
}

function summaryMessage(result: CopyResult | undefined): { content: string; attachment?: { name: string; data: string; mimeType?: string } } {
  const versions = result?.versions ?? [];
  const lines = versions.map((v, i) => `${i + 1}. ${v.headline} — ${v.cta}`);
  const content = bound(lines.join('\n') || COPY_WORKING_LINE, COPY_MESSAGE_MAX);
  const attachment =
    versions.length === 0
      ? undefined
      : {
          name: 'copy.md',
          data: versions.map((v, i) => `## ${i + 1}\n\n${draftToMarkdown(v)}`).join('\n'),
          mimeType: 'text/markdown',
        };
  return attachment === undefined ? { content } : { content, attachment };
}

interface NodeLogContext {
  job_id: string;
  provider: Provider;
  sink: PosterLogSink;
  // The clock for per-node durations and the setter of the member-visible step.
  now: () => number;
  step: (step: CopyStep) => void;
  writerLimitsMs: Record<'draft' | 'revise' | 'reply', number>;
}

function addTokens(tokens: PosterLogFields, u: { promptTokens?: number | undefined; outputTokens?: number | undefined; thoughtTokens?: number | undefined }): void {
  if (u.promptTokens !== undefined) tokens.prompt_tokens = (tokens.prompt_tokens ?? 0) + u.promptTokens;
  if (u.outputTokens !== undefined) tokens.output_tokens = (tokens.output_tokens ?? 0) + u.outputTokens;
  if (u.thoughtTokens !== undefined) tokens.thought_tokens = (tokens.thought_tokens ?? 0) + u.thoughtTokens;
}

// One provider timeout may be a slow call, not a lost one: a call that fails
// with upstream_timeout runs once more before the job fails.
const MAX_TIMEOUT_RETRIES = 1;

// Per-attempt limit of one writer call. Live successful calls took up to 64 s
// (draft) and 31 s (revise); a provider hang past the limit is cut and
// retried once, so the worst case is two limits, not two provider timeouts.
// The reply repair gets a shorter limit and no retry: it is one bounded call,
// and the copy stands without it.
export const WRITER_LIMIT_MS: Readonly<Record<'draft' | 'revise' | 'reply', number>> = { draft: 90_000, revise: 60_000, reply: 30_000 };

// Runs one model-call node and logs node_start, then node_end or node_fail,
// each end with the whole milliseconds the node took (never member text).
// `run` gets the model with a usage reporter attached; the token counts the
// provider reported (numbers only) join the node_end line. A timed-out call
// is retried once: the retried call logs the same attempt with `retry: 1`.
// With `limitMs`, an attempt that is not done by then is aborted and logs
// node_fail with code `attempt_timeout` and `limit_ms`; it counts as an
// upstream_timeout, so the same single retry applies. `retries` caps the
// upstream-timeout retries (0 = one attempt only, as for the reply repair).
async function timed<T>(ctx: NodeLogContext, fields: PosterLogFields, model: CopyModel, run: (model: CopyModel) => Promise<T>, limitMs?: number, retries = MAX_TIMEOUT_RETRIES): Promise<T> {
  const tokens: PosterLogFields = {};
  for (let retry = 0; ; retry += 1) {
    const f: PosterLogFields = retry === 0 ? fields : { ...fields, retry };
    const t0 = ctx.now();
    const abort = new AbortController();
    let cut = false;
    let timer: NodeJS.Timeout | undefined;
    const counted: CopyModel = (request) =>
      model({
        ...request,
        signal: abort.signal,
        onUsage: (u) => addTokens(tokens, u),
      });
    logLine(ctx.sink, 'node_start', f);
    try {
      const attempt = run(counted);
      let out: T;
      if (limitMs === undefined) {
        out = await attempt;
      } else {
        attempt.catch(() => undefined);
        const limit = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            cut = true;
            abort.abort();
            reject(new PosterError('upstream_timeout'));
          }, limitMs);
          // The limit bounds the call, not the process: a job already done
          // (a still-pending reply repair) never holds the event loop open.
          timer.unref?.();
        });
        out = await Promise.race([attempt, limit]);
      }
      logLine(ctx.sink, 'node_end', { ...f, ...tokens, ms: ctx.now() - t0 });
      return out;
    } catch (err) {
      const code = cut ? 'upstream_timeout' : posterCodeOf(err);
      const reason = cut ? undefined : faultOf(err);
      logLine(ctx.sink, 'node_fail', {
        ...f,
        code: cut ? 'attempt_timeout' : code,
        ...(cut ? { limit_ms: limitMs } : {}),
        ...(reason === undefined ? {} : { reason }),
        ms: ctx.now() - t0,
      });
      if (code !== 'upstream_timeout' || retry >= retries) throw cut ? new PosterError('upstream_timeout') : err;
    } finally {
      clearTimeout(timer);
    }
  }
}

// Two independent calls run together. Both finish before this returns; if
// either fails, the first one's error is thrown, so the failure code does not
// depend on which call answered first.
async function together<A, B>(a: () => Promise<A>, b: () => Promise<B>): Promise<[A, B]> {
  const [ra, rb] = await Promise.allSettled([a(), b()]);
  if (ra.status === 'rejected') throw ra.reason;
  if (rb.status === 'rejected') throw rb.reason;
  return [ra.value, rb.value];
}

interface Pipeline {
  // The model-call node ('draft' for a new draft, 'revise' for a revision).
  node: PosterNode;
  system: string;
  firstPrompt: string;
  repairPrompt: (output: string, problems: string[]) => string;
  // The check node. It may make the independent S20 judge call; `judge` logs
  // and runs that call as an attempt of the judge node.
  check: (output: string, judge: Judge, score: Scorer) => Promise<CheckResult>;
  // The fixed result code ships when the writer stays unusable after the one
  // repair (rule 55): the stage never fails the job for it.
  fallback: () => Made;
  // What code does when no version is left to ship (every version withheld, or
  // the writer's facts stay invented): a draft ends with the plain
  // invented_fact message; a revision has one version, so it ships the fallback.
  whenNoneLeft: 'fail' | 'fallback';
}

// undefined: the judge reply was unreadable, so the headlines were not judged (no S20 hint).
type Judge = (headlines: readonly string[]) => Promise<number[] | undefined>;
// undefined: the scorer reply was unreadable twice, so the facts were not checked by the model.
type Scorer = (input: ScoreInput) => Promise<VersionScore[] | undefined>;

// The model node and the check node: one model call, then up to
// MAX_REPAIR_CALLS repair calls that name the failed checks. Every model
// call is an attempt of its node and every check run a check attempt; each
// logs node_start then node_end, or node_fail with the fixed code that
// ends the job.
// `literal` marks a revision made of the member's own text only: the job makes no model call at all, so its reply lines stay in the guide's language.
type Made = {
  unchecked?: true;
  versions: CopyVersion[];
  assumptions: Assumptions;
  questions: Question[];
  strategies: InternalStrategy[];
  brief?: FrozenBrief | undefined;
  // The writer's conversational reply, before the pre-check (settleReply).
  reply?: RawReply | undefined;
  literal?: true;
  // The result is the fixed fallback of the stage, not the writer's own (rule 55).
  fallback?: true;
  // The comment only answered the pending questions and the draft node wrote
  // a new round of three versions (#210): the result presents like a fresh
  // draft — no "changed only" scope line.
  redraft?: true;
  // The note facts a revision echoes forward (the draft's own facts come from
  // `brief`): updated when the comment's answers supply a proof or a period.
  noteFacts?: { proof_supplied: boolean; date_named: boolean } | undefined;
};

// The writer needs room to think; the checks only read and answer.
const DRAFT_THINKING = 'medium';

async function runPipeline(model: CopyModel, pipeline: Pipeline, ctx: NodeLogContext): Promise<Made> {
  const call = (attempt: number, prompt: string): Promise<string> => {
    ctx.step(attempt === 0 ? 'writing' : 'improving');
    return timed(ctx, { node: pipeline.node, job_id: ctx.job_id, provider: ctx.provider, attempt }, model, (m) => m({ system: pipeline.system, prompt, thinking: DRAFT_THINKING }), ctx.writerLimitsMs[pipeline.node === 'revise' ? 'revise' : 'draft']);
  };
  let output = await call(0, pipeline.firstPrompt);
  // The first candidate that passed every shape and fact check and carries only hints.
  let standing: { candidate: CheckPass; problems: readonly string[]; unchecked: boolean } | undefined;
  for (let attempt = 0; ; attempt += 1) {
    const fields: PosterLogFields = { node: 'check', job_id: ctx.job_id, provider: ctx.provider, attempt };
    logLine(ctx.sink, 'node_start', fields);
    ctx.step('checking');
    const checkStart = ctx.now();
    const judge: Judge = (headlines) => timed(ctx, { node: 'judge', job_id: ctx.job_id, provider: ctx.provider, attempt }, model, (m) => judgeHeadlines(m, headlines));
    let unchecked = false;
    let scoreReasons = 0;
    // An unreadable scorer reply is retried once with the same input; a second
    // unreadable reply leaves the facts unchecked instead of failing the job.
    // Any other failure (timeout, key, quota) still ends the job.
    const score: Scorer = async (input) => {
      for (let tries = 0; ; tries += 1) {
        try {
          const scored = await timed(ctx, { node: 'score', job_id: ctx.job_id, provider: ctx.provider, attempt }, model, (m) => scoreVersions(m, input));
          // The reasons are for the log as a count; the member reads fixed hints.
          scoreReasons += scored.reduce((n, v) => n + v.reasonCount, 0);
          return scored;
        } catch (err) {
          if (faultOf(err) === undefined) throw err;
          if (tries >= 1) {
            unchecked = true;
            return undefined;
          }
        }
      }
    };
    let checked: CheckResult;
    try {
      checked = await pipeline.check(output, judge, score);
    } catch (err) {
      logLine(ctx.sink, 'node_fail', { ...fields, code: posterCodeOf(err), ms: ctx.now() - checkStart });
      throw err;
    }
    // S20 and the quality checks are hints: after the repair call the
    // candidate stands with its hints, and the log counts the problems left. An unsupported claim is the one
    // failure that withholds: the candidate stands without those versions, and
    // a draft with none left fails as an invented fact.
    const stand = (c: CheckPass, problems: readonly string[], wasUnchecked: boolean): Made => {
      const kept = c.versions.map((v, i) => ({ v, i })).filter(({ i }) => !c.unsupported.includes(i));
      if (kept.length === 0) {
        // A blocked industry word costs its own version, never the draft: with none left the fixed fallback ships (rule 57).
        if (pipeline.whenNoneLeft === 'fallback' || c.vocabularyWithheld.length > 0) {
          logLine(ctx.sink, 'node_end', { ...fields, trigger: 'unsupported', mismatches: problems.length, ms: ctx.now() - checkStart });
          return pipeline.fallback();
        }
        logLine(ctx.sink, 'node_fail', { ...fields, code: 'invented_fact', ms: ctx.now() - checkStart });
        throw new PosterError('invented_fact');
      }
      logLine(ctx.sink, 'node_end', { ...fields, mismatches: problems.length, score_reasons: scoreReasons, ms: ctx.now() - checkStart });
      return { ...(wasUnchecked ? { unchecked: true } : {}), versions: kept.map(({ v }) => v), assumptions: c.assumptions, questions: c.questions, strategies: kept.flatMap(({ i }) => c.strategies[i] ?? []), brief: c.brief, reply: c.reply };
    };
    // A readable unsupported verdict sticks to the claim, not the wording. When
    // this score is unreadable, a withheld version stays withheld if the repair
    // returns it word for word anywhere, or if a version still asserts a claim
    // value that verdict named ("$249", "may 24"). An unrelated count plays no
    // part; a verdict that names no value falls back to the withheld version's
    // own numbers in the same slot.
    if (unchecked && standing !== undefined && (checked.ok || (checked.kind === 'advisory'))) {
      const pass: CheckPass = checked.ok ? checked : checked.candidate;
      const copyOf = (v: CopyVersion): string => JSON.stringify([v.headline, v.sub, v.body, v.cta]);
      const withheld = standing.candidate.claimJudgeUnsupported.flatMap((j) => { const v = standing?.candidate.versions[j]; return v === undefined ? [] : [{ j, v }]; });
      const carried = pass.versions.flatMap((v, i) =>
        withheld.some((w) => {
          if (copyOf(w.v) === copyOf(v)) return true;
          const named = standing?.candidate.unsupportedClaims[w.j] ?? [];
          if (named.length > 0) {
            const has = new Set(claimValues(versionClaimText(v)));
            return named.some((c) => has.has(c));
          }
          const claim = numbers(versionClaimText(w.v));
          const has = new Set(numbers(versionClaimText(v)));
          return w.j === i && claim.length > 0 && claim.every((n) => has.has(n));
        }) ? [i] : []);
      if (carried.length > 0) return stand({ ...pass, unsupported: [...new Set([...pass.unsupported, ...carried])] }, checked.ok ? [] : checked.problems, true);
    }
    // A shape-valid, grounded draft with only hints ships after one writer call.
    if (!checked.ok && checked.kind === 'advisory') return stand(checked.candidate, checked.problems, unchecked);
    if (!checked.ok && checked.kind === 'unsupported') {
      if (attempt >= MAX_REPAIR_CALLS) return stand(checked.candidate, checked.problems, unchecked);
      standing = { candidate: checked.candidate, problems: checked.problems, unchecked };
    }
    // A required hint (S1/S2) gets the one repair; a candidate that still misses it ships with the plain hint.
    if (!checked.ok && checked.kind === 'required') {
      if (attempt >= MAX_REPAIR_CALLS) return stand(checked.candidate, checked.problems, unchecked);
      standing = { candidate: checked.candidate, problems: checked.problems, unchecked };
    }
    if (checked.ok) {
      logLine(ctx.sink, 'node_end', { ...fields, score_reasons: scoreReasons, ms: ctx.now() - checkStart });
      return { ...(unchecked ? { unchecked: true } : {}), versions: checked.versions, assumptions: checked.assumptions, questions: checked.questions, strategies: checked.strategies, brief: checked.brief, reply: checked.reply };
    }
    if (attempt >= MAX_REPAIR_CALLS) {
      // The repair is optional: a grounded, shape-valid first candidate stands with its hints.
      if (standing !== undefined) return stand(standing.candidate, standing.problems, standing.unchecked);
      // Only a draft whose facts stay invented ends with the plain message
      // (the orchestrator's ruling); every other exit ships the fixed fallback.
      if (checked.kind === 'invented' && pipeline.whenNoneLeft === 'fail') {
        logLine(ctx.sink, 'node_fail', { ...fields, code: 'invented_fact', ms: ctx.now() - checkStart });
        throw new PosterError('invented_fact');
      }
      logLine(ctx.sink, 'node_end', { ...fields, trigger: checked.kind, mismatches: checked.problems.length, ms: ctx.now() - checkStart });
      return pipeline.fallback();
    }
    // The check ran and named problems; the repair call is the next attempt.
    // The rule that failed travels as its id, so the log can say what a repair
    // cost (#212); an advisory result never reaches here — it stands above.
    logLine(ctx.sink, 'node_end', { ...fields, trigger: checked.kind, ms: ctx.now() - checkStart });
    try {
      output = await call(attempt + 1, pipeline.repairPrompt(output, checked.problems));
    } catch (err) {
      if (standing === undefined) throw err;
      return stand(standing.candidate, standing.problems, standing.unchecked);
    }
  }
}

function draftFallbackMade(request: CopyRequest): Made {
  const assumptions = defaultAssumptions(request.purpose);
  return {
    fallback: true,
    versions: [draftFallbackVersion(request)],
    assumptions,
    questions: [],
    strategies: [{ frame: FRAME_OF[assumptions.purpose.value], life_forces: [] }],
  };
}

// `memberText` is what the member wrote when the request's brief also holds model text (a
// redraft echoes the pending questions into it); the industry vocabulary check and the fixed
// fallback of a row that blocks a set read it, so a model-written question never becomes member
// text (rule 57). A row that blocks nothing keeps the base fallback over the whole brief.
function draftAndCheck(model: CopyModel, request: CopyRequest, ctx: NodeLogContext, memberText: string = request.brief): Promise<Made> {
  const vocabularySource = `${memberText}\n${brandSourceText(request)}`;
  return runPipeline(
    model,
    {
      node: 'draft',
      system: SYSTEM_PROMPT,
      firstPrompt: buildDraftPrompt(request),
      repairPrompt: (output, problems) => buildRepairPrompt(request, output, problems),
      fallback: () => draftFallbackMade(industryRow(request.brand_profile?.industry).vocabulary_blocked.length === 0 ? request : { ...request, brief: memberText }),
      whenNoneLeft: 'fail',
      check: async (output, judge, score) => {
        const parsed = parseDraft(output);
        // A blocked industry term withholds only its own version (rule 57): the judge and the
        // scorer still read every version, so each shipped version is checked and scored.
        // The headline judge and the scorer read the same draft and do not
        // depend on each other: one wait, not two.
        const [headlineDesires, scores] =
          parsed === undefined
            ? [undefined, undefined]
            : await together(
                () => judge(parsed.versions.map((v) => v.headline)),
                () =>
                  score({
                    brief: request.brief,
                    brandText: brandSourceText(request),
                    purpose: request.purpose ?? parsed.purpose.value,
                    proposition: parsed.brief.proposition.value,
                    positionWord: positionWord(request.brand_profile),
                    proof: [...parsed.brief.proof.items, ...positionProof(request.brand_profile)],
                    versions: parsed.versions.map((v) => ({ ...v, selling_points: v.selling_points.map(sellingPointText) })),
                  }),
              );
        return checkDraft(output, {
          brief: request.brief,
          brandText: brandSourceText(request),
          givenPurpose: request.purpose,
          headlineDesires,
          scores,
          pack: packFor(request.brand_profile),
          position: request.brand_profile?.position,
          audience: (request.brand_profile?.audience ?? []).map((a) => a.name),
          industry: request.brand_profile?.industry,
          vocabularySource,
        });
      },
    },
    ctx,
  );
}

// A version stored before the assumptions line existed carries none; the
// revision stands in with explicit assumed values, never silent defaults.
function defaultAssumptions(purpose: Purpose | undefined): Assumptions {
  return {
    purpose: { value: purpose ?? 'conversion', given: purpose !== undefined },
    audience: { value: 'not specified yet', given: false },
    platform: { value: 'not specified yet', given: false },
  };
}

const FALLBACK_ANGLE = 'updated draft';

// A comment that only answers the pending questions regenerates through the
// draft node (#210): the answers settle the strategy, so three new versions
// come back under the draft limit — a full-field revise costs far more for
// the same end. The resolved answers are frozen into the brief the draft
// reads, so they count as member-given facts; a stated purpose travels as the
// request's own and the answered fields come back marked given.
async function redraftAndCheck(model: CopyModel, request: ReviseRequest, parsed: ParsedComment, pending: readonly Question[], ctx: NodeLogContext): Promise<Made> {
  const prior = request.assumptions ?? defaultAssumptions(request.purpose);
  const resolved = applyAnswers(prior, parsed.answers);
  const answered = pending.flatMap((q) => {
    const said = isOpenField(q.field) ? parsed.openAnswers.get(q.field) : parsed.answers.get(q.field);
    return said === undefined ? [] : [{ question: q.text, said }];
  });
  const lines = answered.map((a) => `- ${a.question}: ${a.said}`);
  const effective: CopyRequest = {
    brief: `${request.brief}\n\nThe member already answered:\n${lines.join('\n')}`,
    brand_text: request.brand_text,
    provider: request.provider,
    ...(request.brand_profile === undefined ? {} : { brand_profile: request.brand_profile }),
    ...(resolved.purpose.given ? { purpose: resolved.purpose.value } : {}),
  };
  const made = await draftAndCheck(model, effective, ctx, [request.brief, ...answered.map((a) => a.said)].join('\n'));
  made.redraft = true;
  made.assumptions = applyAnswers(made.assumptions, parsed.answers);
  made.questions = normalizeQuestions(
    made.questions.filter((q) => !(isOpenField(q.field) && parsed.openAnswers.has(q.field))),
    made.assumptions,
  );
  made.noteFacts = {
    proof_supplied: (request.note_facts?.proof_supplied ?? false) || parsed.openAnswers.has('proof') || (made.brief?.proof.items.length ?? 0) > 0,
    date_named: (request.note_facts?.date_named ?? false) || parsed.openAnswers.has('period') || (made.brief?.period.given ?? false),
  };
  return made;
}

async function reviseAndCheck(model: CopyModel, request: ReviseRequest, ctx: NodeLogContext): Promise<Made> {
  const prior = request.assumptions ?? defaultAssumptions(request.purpose);
  const pending = request.questions ?? [];
  const parsed = parseComment(request.comment, pending);
  if (parsed.answersOnly) return redraftAndCheck(model, request, parsed, pending, ctx);
  // A numbered answer marks its field given before the model sees the job.
  let assumptions = applyAnswers(prior, parsed.answers);
  if (request.purpose !== undefined) assumptions = { ...assumptions, purpose: { value: request.purpose, given: true } };
  // The member's resolved choices travel with the request so the writer acts on the chosen option.
  const selections = pending.flatMap((q) => (isOpenField(q.field) && parsed.openAnswers.has(q.field) ? [{ question: q.text, answer: parsed.openAnswers.get(q.field) ?? '' }] : []));
  const questions = normalizeQuestions(
    pending.filter((q) => !isOpenField(q.field) || !parsed.openAnswers.has(q.field)),
    assumptions,
  );
  // The note facts the draft sent, updated when the comment's answers supply
  // a proof or a period; absent (an older page) the revision carries no
  // recomputed notes and the page keeps the ones it has.
  const noteFacts =
    request.note_facts === undefined
      ? undefined
      : {
          proof_supplied: request.note_facts.proof_supplied || parsed.openAnswers.has('proof'),
          date_named: request.note_facts.date_named || parsed.openAnswers.has('period'),
        };

  // Only literal replacements ("headline: X"): the member's text is applied
  // verbatim and the job makes no model call at all.
  if (parsed.direction === '' && parsed.answers.size === 0 && Object.keys(parsed.replacements).length > 0) {
    const draft = applyReplacements(request.previous, parsed.replacements);
    if (draft === undefined) throw new PosterError('invalid_request');
    const version: CopyVersion = {
      ...draft,
      angle: request.angle ?? FALLBACK_ANGLE,
      ...(request.feeling === undefined ? {} : { feeling: request.feeling }),
    };
    return {
      versions: [version],
      assumptions,
      questions,
      strategies: [{ frame: FRAME_OF[assumptions.purpose.value], life_forces: [] }],
      literal: true,
      ...(noteFacts === undefined ? {} : { noteFacts }),
    };
  }

  const made = await runPipeline(
    model,
    {
      node: 'revise',
      system: SYSTEM_PROMPT_REVISE,
      firstPrompt: buildRevisePrompt(request, assumptions, selections),
      repairPrompt: (output, problems) => buildReviseRepairPrompt(request, assumptions, output, problems, selections),
      fallback: () => ({
        fallback: true,
        versions: [reviseFallbackVersion(request.brief, request.previous, request.angle ?? FALLBACK_ANGLE, request.feeling)],
        assumptions,
        questions,
        strategies: [{ frame: FRAME_OF[assumptions.purpose.value], life_forces: [] }],
      }),
      whenNoneLeft: 'fallback',
      check: async (output, judge, score) => {
        // A revision that declares new drivers has its new headline judged,
        // unless the member's own literal headline replaced it.
        const patch = parseRevision(output);
        const headline = parsed.replacements.headline ?? patch?.changes.headline ?? request.previous.headline;
        const [judged, scoredAll] = await together(
          async () => (patch?.life_forces !== undefined && parsed.replacements.headline === undefined ? (await judge([headline]))?.[0] : undefined),
          async (): Promise<VersionScore[] | undefined> => {
            if (patch === undefined) return undefined;
            const { selling_points: points, ...text } = patch.changes;
            const revised: CopyDraft = { ...request.previous, ...text, ...(points === undefined ? {} : { selling_points: points.map(sellingPointText) }), ...parsed.replacements };
            return score({
              brief: request.brief,
              brandText: brandSourceText(request),
              purpose: assumptions.purpose.value,
              positionWord: positionWord(request.brand_profile),
              proof: positionProof(request.brand_profile),
              versions: [{ ...revised, feeling: patch.feeling ?? request.feeling, angle: patch.angle ?? request.angle, life_forces: patch.life_forces }],
            });
          },
        );
        const scored: VersionScore | undefined = scoredAll?.[0];
        return checkRevision(output, {
          headlineDesire: judged,
          score: scored,
          brief: request.brief,
          brandText: brandSourceText(request),
          comment: request.comment,
          previous: request.previous,
          industry: request.brand_profile?.industry,
          angle: request.angle,
          feeling: request.feeling,
          assumptions,
          questions,
          lockedFields: new Set(parsed.answers.keys()),
          replacements: parsed.replacements,
          givenPurpose: request.purpose,
          pack: packFor(request.brand_profile),
          position: request.brand_profile?.position,
        });
      },
    },
    ctx,
  );
  if (noteFacts !== undefined) made.noteFacts = noteFacts;
  return made;
}

const COPY_FIELDS: readonly (keyof CopyDraft)[] = ['headline', 'sub', 'body', 'selling_points', 'cta'];

// The conversational reply (CP-25): the writer returns four typed parts
// (reflect, insight, action, next) which code checks individually and joins in
// order. A failing reply gets one targeted, time-bounded repair call; what
// still fails is removed sentence by sentence, or replaced by the guide's own
// reply. Every exit (model reply, repair, trim, fallback, literal revision)
// runs through one final gate (`finalReplyGate`). A reply never blocks the
// copy: the job is already done, and any fault here leaves the result as it is.
async function settleReply(made: Made, request: CopyJobRequest, model: CopyModel, ctx: NodeLogContext): Promise<string | undefined> {
  const locale = replyLocale(request.brief);
  const words = memberWords(request.brief, request.brand_profile);
  const profile = request.brand_profile;
  const input: ReplyCheckInput = {
    locale,
    words,
    profile,
    memberSource: [request.brief, brandSourceText(request), isReviseRequest(request) ? request.comment : '', profile?.name ?? '', profile?.industry ?? ''].join('\n'),
    versionText: made.versions.map((v) => [v.headline, v.sub, v.body, v.cta, ...v.selling_points].join('\n')).join('\n'),
  };
  // A literal revision made no model call: the member's own words went in
  // byte-exact, and the guide acknowledges that in its own voice through the
  // same final gate every exit uses.
  if (made.literal === true) {
    const ack = fallbackReply(input, true);
    return ack === undefined ? undefined : finalReplyGate(ack, input);
  }
  if (made.reply === undefined) return undefined;

  const evaluate = (raw: RawReply): { text: string; problems: ReplyProblem[] } => {
    if (typeof raw === 'string') return { text: raw, problems: replyProblems(raw, input) };
    const text = joinReplyParts({ reflect: raw.reflect ?? '', insight: raw.insight ?? '', action: raw.action ?? '', next: raw.next ?? '' }, locale);
    return { text, problems: replyPartsProblems(raw, input) };
  };

  let current = evaluate(made.reply);
  const logged = (attempt: number): PosterLogFields => ({ node: 'reply', job_id: ctx.job_id, provider: ctx.provider, attempt });
  if (current.problems.length === 0) return finalReplyGate(current.text, input);

  const start = ctx.now();
  logLine(ctx.sink, 'node_start', logged(0));
  try {
    ctx.step('improving');
    const repaired = parseReplyRepair(
      await timed(
        ctx,
        { node: 'reply', job_id: ctx.job_id, provider: ctx.provider, attempt: 1 },
        model,
        (m) => m({ system: REPLY_REPAIR_SYSTEM, prompt: buildReplyRepairPrompt(current.text, current.problems, words, locale), thinking: 'low' }),
        ctx.writerLimitsMs.reply,
        0,
      ),
    );
    if (repaired !== undefined) current = evaluate(repaired);
  } catch {
    // The repair is optional: the writer's reply goes on to the removal step.
  }
  const candidate = current.problems.length === 0 ? current.text : (trimReply(current.text, input) ?? fallbackReply(input));
  const shipped = candidate === undefined ? undefined : finalReplyGate(candidate, input);
  logLine(ctx.sink, 'node_end', { ...logged(0), mismatches: current.problems.length, ms: ctx.now() - start });
  return shipped;
}

// The guide's lines of one result, in the guide's language: the reply lines,
// the situational notes and the "you can adjust" lines with their titles.
interface GuideLines {
  assumptions: string;
  scope?: string;
  notesTitle?: string;
  notes: string[];
  adjustTitle?: string;
  // The suggestion rows; {{cta}} stands for each version's call to action.
  suggestions: string[];
}

function changedFields(made: Made, request: CopyJobRequest): (keyof CopyDraft)[] {
  const version = made.versions[0];
  if (!isReviseRequest(request) || version === undefined) return [];
  return COPY_FIELDS.filter((f) => JSON.stringify(version[f]) !== JSON.stringify(request.previous[f]));
}

// A literal revision makes no model call, so the reply lines of a non-CJK
// brief are built in code from fixed English words: the assumed values and
// the fields the member's own text changed.
const ENGLISH_FIELD: Readonly<Record<keyof CopyDraft, string>> = { headline: 'headline', sub: 'sub headline', body: 'body', selling_points: 'selling points', cta: 'call to action' };

function englishLiteralLines(assumptions: Assumptions, changed: readonly (keyof CopyDraft)[], industry?: string): GuideLines {
  const part = (label: string, v: { value: string; given: boolean }, menu = false): string =>
    `${label} = ${menu ? menuLabel(v.value, 'en', industry) : v.value}${v.given ? ' (you set this)' : ''}`;
  const out: GuideLines = {
    assumptions: `${assumptionsHead(assumptions, 'en')}: ${[part('goal', assumptions.purpose, true), part('audience', assumptions.audience), part('platform', assumptions.platform, true)].join('; ')}`,
    notes: [],
    suggestions: [],
  };
  if (changed.length > 0) out.scope = `Changed only: ${changed.map((f) => ENGLISH_FIELD[f]).join(', ')}. Everything else stays the same.`;
  return out;
}

const flatten = (g: GuideLines): string[] => [g.assumptions, ...(g.scope === undefined ? [] : [g.scope]), ...(g.notesTitle === undefined ? [] : [g.notesTitle]), ...g.notes, ...(g.adjustTitle === undefined ? [] : [g.adjustTitle]), ...g.suggestions];

function rebuild(g: GuideLines, lines: readonly string[]): GuideLines {
  let i = 0;
  const next = (): string => lines[i++] ?? '';
  const out: GuideLines = { assumptions: next(), notes: [], suggestions: [] };
  if (g.scope !== undefined) out.scope = next();
  if (g.notesTitle !== undefined) out.notesTitle = next();
  out.notes = g.notes.map(next);
  if (g.adjustTitle !== undefined) out.adjustTitle = next();
  out.suggestions = g.suggestions.map(next);
  return out;
}

// The member-facing result: the versions with their hints, the field order of
// the output template, the reply-rule lines, the situational notes and each
// draft version's "you can adjust" block. The notes and the lines are rows of
// the guide (sections 2.12 and 2.16), selected by their conditions for every
// brief; a brief in a language other than the rows' own gets the same selected
// lines translated by one call, and none of them when the call fails. Keys
// follow the output template: the versions, then the notes block, then the
// adjust title.
// The one plain line a member reads when the scorer could not be read twice.
// The English line is translated with the other lines of a non-CJK brief.
const UNCHECKED_LINE_EN = 'Some facts could not be checked automatically; please confirm prices, dates and claims.';
const UNCHECKED_LINE_CJK = '部分事實無法自動查核，請自行確認價格、日期與宣稱是否正確。';

interface PreparedResult {
  result: CopyResult;
  translation?: {
    guide: GuideLines;
    noteFacts: NoteFacts | undefined;
  };
}

function withoutGuideAdjust(version: CopyVersion): CopyVersion {
  const next = { ...version };
  delete next.adjust;
  return next;
}

// The guide-line fields of one result. `base` carries every non-guide field;
// this function never touches them. The revision and draft shapes differ as
// the output template does: a revision with echoed note facts always carries
// its reminders, empty or not, while a draft carries them only when a note is
// present.
function withGuideLines(base: CopyResult, made: Made, request: CopyJobRequest, lines: GuideLines, noteFacts: NoteFacts | undefined): CopyResult {
  const out: CopyResult = { ...base, versions: [...base.versions] };
  out.assumptions_line = lines.assumptions;
  if (lines.scope === undefined) delete out.scope_line;
  else out.scope_line = lines.scope;
  const noteBlocksOut = noteFacts !== undefined && made.literal !== true;
  if (isReviseRequest(request)) {
    if (noteBlocksOut) {
      out.reminders = { title: lines.notesTitle ?? NOTES_TITLE, items: lines.notes };
      if (lines.adjustTitle === undefined) delete out.adjust_title;
      else out.adjust_title = lines.adjustTitle;
      out.versions = made.versions.map((v) => ({ ...v, adjust: lines.suggestions.map((t) => t.replaceAll('{{cta}}', v.cta)) }));
    } else {
      delete out.reminders;
      delete out.adjust_title;
      out.versions = base.versions.map(withoutGuideAdjust);
    }
    return out;
  }
  out.versions = made.versions.map((v) => {
    const adjust = lines.suggestions.map((t) => t.replaceAll('{{cta}}', v.cta));
    return adjust.length === 0 ? withoutGuideAdjust(v) : { ...v, adjust };
  });
  const parts: [number, () => void][] = [
    [BLOCK_ORDER.notes, () => {
      if (lines.notesTitle !== undefined && lines.notes.length > 0) out.reminders = { title: lines.notesTitle, items: lines.notes };
      else delete out.reminders;
    }],
    [BLOCK_ORDER.adjust, () => {
      if (lines.adjustTitle !== undefined) out.adjust_title = lines.adjustTitle;
      else delete out.adjust_title;
    }],
  ];
  for (const [, put] of [...parts].sort((a, b) => a[0] - b[0])) put();
  return out;
}

// A late translation replaces the guide-line fields in place. Everything
// else, including the copy fields, hints, note facts, prompt version and a
// reply that settled first, keeps its object and value.
function replaceGuideLineFields(target: CopyResult, source: CopyResult): void {
  if (source.assumptions_line === undefined) delete target.assumptions_line;
  else target.assumptions_line = source.assumptions_line;
  if (source.scope_line === undefined) delete target.scope_line;
  else target.scope_line = source.scope_line;
  if (source.reminders === undefined) delete target.reminders;
  else target.reminders = source.reminders;
  if (source.adjust_title === undefined) delete target.adjust_title;
  else target.adjust_title = source.adjust_title;
  target.versions.forEach((version, index) => {
    const adjust = source.versions[index]?.adjust;
    if (adjust === undefined) delete version.adjust;
    else version.adjust = adjust;
  });
}

// Build the result the member can use as soon as the versions exist. A CJK
// brief uses the guide's rows directly; a literal or fallback job of another
// language uses the fixed English rows, exactly as before. Only an ordinary
// non-CJK job needs the translation model: it starts from the same shape a
// failed translation produces today, and the successful translation joins it
// after `done`.
function prepareResult(made: Made, request: CopyJobRequest): PreparedResult {
  const cjk = isCjkBrief(request.brief);
  const revising = isReviseRequest(request);
  const base: CopyResult = {
    versions: made.versions,
    assumptions: made.assumptions,
    questions: made.questions,
    field_order: [...FIELD_ORDER],
    prompt_version: COPY_PROMPT_VERSION,
  };
  const guide: GuideLines = { assumptions: assumptionsLine(made.assumptions, request.brand_profile?.industry), notes: [], suggestions: [] };
  if (revising && made.redraft !== true) {
    const changed = changedFields(made, request);
    const line = scopeLine(changed);
    if (line !== undefined) guide.scope = line;
  }
  // The facts the notes read: the frozen brief's on a draft, the echoed
  // `note_facts` on a revision (the service stores nothing). A revision
  // without them keeps the page's current notes. A proof or a period the
  // comment just answered counts as given.
  const noteFacts = revising
    ? made.noteFacts
    : made.brief === undefined
      ? undefined
      : { proof_supplied: made.brief.proof.items.length > 0, date_named: made.brief.period.given };
  if (noteFacts !== undefined) {
    base.note_facts = noteFacts;
    const pack = packFor(request.brand_profile);
    const blocks = noteBlocks(
      {
        purpose: made.assumptions.purpose.value,
        proof_supplied: noteFacts.proof_supplied,
        channel_named: made.assumptions.platform.given,
        date_named: noteFacts.date_named,
        audience_named: made.assumptions.audience.given,
        laws: pack?.laws ?? [],
        industry: request.brand_profile?.industry,
      },
      pack !== undefined,
    );
    guide.notes = blocks.notes;
    if (blocks.notes.length > 0) guide.notesTitle = NOTES_TITLE;
    guide.suggestions = blocks.suggestions('{{cta}}');
    if (guide.suggestions.length > 0) guide.adjustTitle = SUGGESTIONS_TITLE;
  }
  if (made.unchecked === true) {
    const line = cjk ? UNCHECKED_LINE_CJK : UNCHECKED_LINE_EN;
    if (revising) guide.scope = guide.scope === undefined ? line : `${guide.scope} ${line}`;
    else {
      guide.notes = [...guide.notes, line];
      guide.notesTitle ??= NOTES_TITLE;
    }
  }
  if (cjk) return { result: withGuideLines(base, made, request, guide, noteFacts) };
  if (made.literal === true || made.fallback === true) {
    return { result: withGuideLines(base, made, request, englishLiteralLines(made.assumptions, changedFields(made, request), request.brand_profile?.industry), noteFacts) };
  }
  // The failed-translation shape: no translated guide lines, except the plain
  // unchecked line, which stays in English when the translation never lands.
  if (made.unchecked === true) {
    if (revising) base.scope_line = guide.scope ?? UNCHECKED_LINE_EN;
    else base.reminders = { title: NOTES_TITLE, items: [UNCHECKED_LINE_EN] };
  }
  return { result: base, translation: { guide, noteFacts } };
}

async function localizeAfterDone(
  record: JobRecord,
  made: Made,
  request: CopyJobRequest,
  translation: { guide: GuideLines; noteFacts: NoteFacts | undefined },
  model: CopyModel,
  ctx: NodeLogContext,
): Promise<void> {
  const logged: PosterLogFields = { node: 'localize', job_id: ctx.job_id, provider: ctx.provider };
  ctx.step('translating');
  logLine(ctx.sink, 'node_start', logged);
  const t0 = ctx.now();
  const tokens: PosterLogFields = {};
  const counted: CopyModel = (req) => model({ ...req, onUsage: (u) => addTokens(tokens, u) });
  const translated = await localizeLines(counted, request.brief, flatten(translation.guide));
  logLine(ctx.sink, translated === undefined ? 'node_fail' : 'node_end', translated === undefined ? { ...logged, code: 'bad_model_output', ms: ctx.now() - t0 } : { ...logged, ...tokens, ms: ctx.now() - t0 });
  if (translated === undefined || record.result === undefined) return;
  const localized = withGuideLines(record.result, made, request, rebuild(translation.guide, translated), translation.noteFacts);
  replaceGuideLineFields(record.result, localized);
}
