import { randomUUID } from 'node:crypto';
import { imageDims, renderPoster } from './compose.js';
import type {
  CheckFinding,
  ImageAsset,
  ImageJobRequest,
  ImageMime,
  ImageSuggestion,
  PictureCheck,
  PictureVersionRecord,
  QualityRow,
  Provider,
  Stage,
} from './contract.js';
import { errorView, PosterError, posterCodeOf, type PosterErrorView } from './errors.js';
import { DEFAULT_FORMAT_ID, FORMATS, type PosterFormat } from './formats.js';
import { resolveJobLayout, type Template } from './templates.js';
import { splitChanges, tooManyChanges } from './changes.js';
import { isComplexScene, referenceLimit, type ImageModel, type Picture } from './imagemodels.js';
import { imageSuggestions } from './changemenu.js';
import { askedAspect, PICTURE_GUIDE } from './pictureguide.js';
import { logLine, type PosterLogSink } from './log.js';
import { buildImagePrompt, PICTURE_PROMPT_VERSION } from './imageprompt.js';
import {
  buildJudgePrompt,
  checkTargets,
  correctionComment,
  textTarget,
  JUDGE_SYSTEM,
  mismatchCount,
  parseJudgement,
  photoRoles,
  withIssues,
  type PhotoRole,
  type CheckTarget,
} from './imagecheck.js';
import type { JobStatus, SubmitOutcome } from './jobs.js';
import type { VisionModel } from './visionmodels.js';

export interface ImageJobResult {
  mime_type: 'image/png';
  png: string; // base64 of the composed poster
  // The raw picture the compose node drew on (the model's output, or the
  // previous version's picture on a recompose). The page keeps it in the
  // version record so the next revision can send it back.
  picture: { mime_type: ImageMime; data: string };
  format: string;
  // The template id (the stage 2b `layout` field carries the same value).
  layout: string;
  template: string;
  template_version: number;
  // The picture prompt that drew the picture (rule 28). A recompose keeps
  // the previous version's record.
  picture_prompt_version?: PictureVersionRecord;
  // The post-generation check (#159): absent when no photo is paired with a
  // contents description and no quality row ran. The page shows a remaining
  // mismatch, never blocks.
  check?: PictureCheck;
  // The three numbered picture changes the menu offers (IM-17), beside the
  // free-text comment.
  suggestions?: ImageSuggestion[];
  width: number;
  height: number;
  // Template variables with no data (their zones stay reserved and empty).
  gaps: string[];
  // Copy that did not fit its zone as written (see ComposedPoster.flags);
  // absent when nothing was flagged.
  flags?: string[];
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
  // The vision call of the check node; without it no picture is checked.
  visionFactory?: (provider: Provider, apiKey: string) => VisionModel;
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

type NodeLog = (
  name: 'picture' | 'compose' | 'check',
  attempt?: number,
) => { start: (v?: string) => void; end: (mismatches?: number) => void; fail: (err: unknown) => void };

interface CheckJob {
  request: ImageJobRequest;
  format: PosterFormat;
  template: Template;
  textMode: 'compose' | 'model';
  refs: Picture[];
  roles: PhotoRole[];
  targets: CheckTarget[];
  picture: Picture;
  apiKey: string;
}

// The named tiers the judge answers its hierarchy question with (IM-12,
// IM-21): the first product that carries tenant hierarchy data.
function hierarchyOf(request: ImageJobRequest): { hero: string; secondary: string[] } | undefined {
  for (const product of request.brand_profile?.products ?? []) {
    if (product.hierarchy?.hero !== undefined) {
      return { hero: product.hierarchy.hero, secondary: product.hierarchy.secondary ?? [] };
    }
  }
  return undefined;
}

// The per-run quality rows (IM-06, IM-21): product fidelity from the paired
// check, the delivered-vs-asked ratio, the logo, the drawn text against the
// approved lines and the parent binding — each PASS, FAIL, NEEDS_REVIEW or
// NOT_RUN.
function qualityRows(input: {
  provider: Provider;
  aspect: [number, number];
  asked: [number, number];
  dims: { width: number; height: number };
  roles: readonly PhotoRole[];
  check: PictureCheck | undefined;
  hasLogo: boolean;
  textMode: 'compose' | 'model';
  boundPrevious: boolean;
}): QualityRow[] {
  const rows: QualityRow[] = [];
  const productRefs = input.roles.some((r) => r.role !== 'style');
  const checked = input.check !== undefined && input.check.status !== 'unchecked';
  if (!productRefs) rows.push({ id: 'PRODUCT_FIDELITY', state: 'NEEDS_REVIEW' });
  else if (checked) rows.push({ id: 'PRODUCT_FIDELITY', state: input.check?.status === 'clean' ? 'PASS' : 'FAIL' });
  else rows.push({ id: 'PRODUCT_FIDELITY', state: 'NOT_RUN' });
  rows.push({ id: 'MANDATORY_BRAND_ELEMENTS', state: input.hasLogo ? 'PASS' : 'NEEDS_REVIEW' });
  // The drawn type against the approved lines: compose sets it by code; in
  // model mode the judge's poster-text finding is the evidence.
  if (input.textMode === 'compose') {
    rows.push({ id: 'TEXT_FIDELITY', state: 'PASS' });
    rows.push({ id: 'LANGUAGE_COMPLIANCE', state: 'PASS' });
  } else if (checked) {
    rows.push({ id: 'TEXT_FIDELITY', state: input.check?.status === 'clean' ? 'PASS' : 'FAIL' });
    rows.push({ id: 'LANGUAGE_COMPLIANCE', state: input.check?.status === 'clean' ? 'PASS' : 'FAIL' });
  } else {
    rows.push({ id: 'TEXT_FIDELITY', state: 'NOT_RUN' });
    rows.push({ id: 'LANGUAGE_COMPLIANCE', state: 'NOT_RUN' });
  }
  if (checked) {
    const marked = (input.check?.findings ?? []).some((f) => f.extra.some((e) => e.toLowerCase().startsWith('visible text or mark')));
    rows.push({ id: 'FORBIDDEN_ELEMENTS', state: marked ? 'FAIL' : 'PASS' });
  } else rows.push({ id: 'FORBIDDEN_ELEMENTS', state: 'NOT_RUN' });
  // The delivered ratio against what the provider was asked to draw (not the
  // requested aspect — xAI answers 4:5 with 3:4, then code crops).
  const [aw, ah] = input.asked;
  const ok = Math.abs(input.dims.width / input.dims.height - aw / ah) <= 0.02;
  rows.push({ id: 'FORMAT_COMPLIANCE', state: ok ? 'PASS' : 'FAIL' });
  rows.push({ id: 'PARENT_IMAGE_BINDING', state: input.boundPrevious ? 'PASS' : 'NOT_RUN' });
  return rows;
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
    const node = (name: 'picture' | 'compose' | 'check', attempt?: number) => {
      const fields = { node: name, ...ctx, ...(attempt === undefined ? {} : { attempt }) };
      return {
        start: (pictureVersion?: string) =>
          logLine(this.deps.logSink, 'node_start', pictureVersion === undefined ? fields : { ...fields, picture_prompt_version: pictureVersion }),
        end: (mismatches?: number) =>
          logLine(this.deps.logSink, 'node_end', mismatches === undefined ? fields : { ...fields, mismatches }),
        fail: (err: unknown) => logLine(this.deps.logSink, 'node_fail', { ...fields, code: posterCodeOf(err) }),
      };
    };
    try {
      // A revision keeps the version's own mode and (when the request does
      // not say otherwise) its format; a fresh job defaults to compose mode
      // and the default format.
      const textMode = request.text_mode ?? request.previous?.text_mode ?? 'compose';
      // The template and format: a revision inherits the previous version's.
      // A different template or format draws the picture again (#136): the
      // zones, the product area and the empty area are not the same.
      const resolved = resolveJobLayout(request, DEFAULT_FORMAT_ID);
      const template = resolved.template;
      const format = FORMATS[resolved.formatId] ?? FORMATS[DEFAULT_FORMAT_ID];
      if (format === undefined) throw new PosterError('internal_error');
      const recompose = request.previous !== undefined && request.comment === undefined && !resolved.switched;
      const sourcePrevious = request.previous !== undefined && !resolved.switched;
      let generated: Picture;
      let promptVersion: PictureVersionRecord | undefined;
      let check: PictureCheck | undefined;
      let roles: PhotoRole[] = [];
      if (request.previous !== undefined && recompose) {
        // Text/layout revision: recompose on the stored picture bytes. Zero
        // model calls — there is no picture node.
        generated = decodeAsset(request.previous.picture);
        promptVersion = request.previous.picture_prompt_version;
        // The same picture, so its recorded check still holds.
        check = request.previous.check;
      } else {
        // The provider takes a fixed number of input images (xAI five, a
        // previous picture included): the previous picture keeps its slot and
        // the member's first photos fill the rest. The prompt names exactly
        // the photos that are sent, in the same order.
        const slots = referenceLimit(request.provider) - (sourcePrevious ? 1 : 0);
        const refs = decodeRefs(request).slice(0, slots);
        roles = photoRoles(request).slice(0, slots);
        const complex = isComplexScene(
          refs.length + (sourcePrevious ? 1 : 0),
          roles.reduce((n, r) => n + (r.contents?.length ?? 0), 0),
        );
        const promptFor = (hasPrevious: boolean, comment: string | undefined): string =>
          buildImagePrompt({
            request,
            provider: request.provider,
            format,
            template,
            textMode,
            hasPrevious,
            photoCount: refs.length,
            photoRoles: roles,
            ...(comment === undefined ? {} : { comment }),
          });
        promptVersion = { ...PICTURE_PROMPT_VERSION };
        const picture = node('picture');
        picture.start(promptVersion.id);
        try {
          const model = this.deps.modelFactory(request.provider, apiKey);
          const aspect = format.picture.aspect;
          if (request.previous !== undefined && sourcePrevious) {
            // A picture revision is one edit per change: each change draws on
            // the picture the one before it produced; the photos follow.
            let current: Picture = decodeAsset(request.previous.picture);
            const changes = splitChanges(request.comment ?? '');
            // More changes than the limit are refused, never merged into one call.
            if (tooManyChanges(request.comment ?? '', PICTURE_GUIDE.edit.max_changes)) throw new PosterError('invalid_request');
            for (const change of changes) {
              current = await model({
                prompt: promptFor(true, change),
                references: [current, ...refs],
                aspect,
                edit: true,
                complex,
                // Gemini continues the interaction that drew the picture it is editing.
                ...(current.interaction_id === undefined ? {} : { previous_interaction_id: current.interaction_id }),
              });
            }
            generated = current;
          } else {
            // A fresh job gets only the brand references; a template switch
            // draws again with the member's comment as a requested change.
            generated = await model({ prompt: promptFor(false, request.comment), references: refs, aspect, complex });
          }
          picture.end();
        } catch (err) {
          picture.fail(err);
          throw err;
        }
        // check: compare the picture with the contents descriptions of the
        // paired products; one self-correction at most, then stop.
        const typed = textMode === 'model' ? textTarget(request.copy) : undefined;
        const targets = [...checkTargets(roles), ...(typed === undefined ? [] : [typed])];
        if (targets.length > 0 && this.deps.visionFactory !== undefined) {
          const outcome = await this.checkAndCorrect(
            { request, format, template, textMode, refs, roles, targets, picture: generated, apiKey },
            node,
          );
          generated = outcome.picture;
          check = outcome.check;
        }
        // The per-run quality rows ride on the check record (IM-06, IM-21).
        const quality = qualityRows({
          provider: request.provider,
          aspect: [0, 0],
          asked: askedAspect(request.provider, format.picture.aspect),
          dims: imageDims(generated.data),
          roles,
          check,
          hasLogo: request.logo !== undefined,
          textMode,
          boundPrevious: request.previous !== undefined && sourcePrevious,
        });
        check = { status: 'unchecked', corrected: false, findings: [], ...check, quality };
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
          template,
          colours: request.brand_profile?.colours,
          // Regions the member asked to keep pixel-identical come back from the
          // picture before this revision, never from the model's redraw.
          ...(sourcePrevious && request.previous !== undefined && request.fixed_regions !== undefined && !recompose
            ? { fixed: { original: decodeAsset(request.previous.picture), regions: request.fixed_regions } }
            : {}),
        });
        compose.end();
      } catch (err) {
        compose.fail(err);
        throw err;
      }
      const gaps: string[] = [];
      if (request.logo === undefined) gaps.push('logo');
      // Photos only feed the model call; a recompose never uses them.
      if (!recompose) {
        if ((request.photos ?? []).length === 0) gaps.push('photos');
      }
      record.result = {
        mime_type: 'image/png',
        png: poster.png.toString('base64'),
        picture: { mime_type: generated.mime_type, data: generated.data.toString('base64') },
        format: format.id,
        layout: template.id,
        template: template.id,
        template_version: template.version,
        ...(promptVersion === undefined ? {} : { picture_prompt_version: promptVersion }),
        ...(check === undefined ? {} : { check }),
        width: poster.width,
        height: poster.height,
        gaps: [...new Set([...gaps, ...poster.gaps])],
        ...(poster.flags.length === 0 ? {} : { flags: poster.flags }),
        suggestions: imageSuggestions(template, format.id, request, roles),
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

  // One vision call: the typed findings, or undefined when the call or its
  // reply failed. A failed check never fails the job (show, never block).
  private async judge(
    input: CheckJob,
    picture: Picture,
    node: NodeLog,
    attempt: number,
  ): Promise<CheckFinding[] | undefined> {
    const log = node('check', attempt);
    log.start();
    try {
      const vision = this.deps.visionFactory?.(input.request.provider, input.apiKey);
      if (vision === undefined) throw new PosterError('internal_error');
      const text = await vision({
        system: JUDGE_SYSTEM,
        prompt: buildJudgePrompt(input.targets, input.textMode, input.refs.length, hierarchyOf(input.request)),
        // The reference photos follow the generated picture, so the judge can
        // tell a label the product already carries from one the model added.
        images: [picture, ...input.refs],
      });
      const findings = parseJudgement(text, input.targets);
      if (findings === undefined) throw new PosterError('bad_model_output');
      log.end(mismatchCount(findings));
      return withIssues(findings);
    } catch (err) {
      log.fail(err);
      return undefined;
    }
  }

  // The check node and its one self-correction. Code decides: any non-empty
  // list triggers exactly one regeneration whose prompt names the mismatch;
  // the corrected picture is judged once more only to report what remains.
  private async checkAndCorrect(
    input: CheckJob,
    node: NodeLog,
  ): Promise<{ picture: Picture; check: PictureCheck }> {
    const first = await this.judge(input, input.picture, node, 0);
    if (first === undefined) return { picture: input.picture, check: { status: 'unchecked', corrected: false, findings: [] } };
    if (first.length === 0) return { picture: input.picture, check: { status: 'clean', corrected: false, findings: [] } };
    const mismatch: PictureCheck = { status: 'mismatch', corrected: false, findings: first };
    // The first picture takes one input slot: keep within the provider limit.
    const retryRefs = input.refs.slice(0, referenceLimit(input.request.provider) - 1);
    // The one regeneration: the first picture goes in as the previous picture
    // (first image input), the photos follow, and the comment names the fix.
    const prompt = buildImagePrompt({
      request: input.request,
      provider: input.request.provider,
      format: input.format,
      template: input.template,
      textMode: input.textMode,
      hasPrevious: true,
      photoCount: retryRefs.length,
      photoRoles: input.roles.slice(0, retryRefs.length),
      comment: correctionComment(first),
    });
    const retry = node('picture', 1);
    retry.start(PICTURE_PROMPT_VERSION.id);
    let second: Picture;
    try {
      const model = this.deps.modelFactory(input.request.provider, input.apiKey);
      second = await model({
        prompt,
        references: [input.picture, ...retryRefs],
        aspect: input.format.picture.aspect,
        edit: true,
        complex: isComplexScene(
          retryRefs.length + 1,
          input.roles.slice(0, retryRefs.length).reduce((n, r) => n + (r.contents?.length ?? 0), 0),
        ),
      });
      retry.end();
    } catch (err) {
      retry.fail(err);
      return { picture: input.picture, check: mismatch };
    }
    const after = await this.judge(input, second, node, 1);
    if (after === undefined) return { picture: second, check: { status: 'unchecked', corrected: true, findings: [] } };
    return {
      picture: second,
      check: { status: after.length === 0 ? 'clean' : 'mismatch', corrected: true, findings: after },
    };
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
