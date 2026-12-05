import { randomUUID } from 'node:crypto';
import { renderPoster } from './compose.js';
import { assertQrReads } from './qrcheck.js';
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
import { resolveJobLayout, type Box, type Template } from './templates.js';
import { splitChanges, tooManyChanges } from './changes.js';
import { isComplexScene, referenceLimit, type ImageModel, type Picture } from './imagemodels.js';
import { imageSuggestions } from './changemenu.js';
import { PICTURE_GUIDE } from './pictureguide.js';
import { logLine, type PosterLogSink } from './log.js';
import { buildImagePrompt, PICTURE_PROMPT_VERSION } from './imageprompt.js';
import { splitOverlayCopy } from './overlaytext.js';
import {
  buildJudgePrompt,
  checkTargets,
  correctionComment,
  textTarget,
  JUDGE_SYSTEM,
  mismatchCount,
  judgeReply,
  photoRoles,
  withIssues,
  POSTER_TEXT,
  type PhotoRole,
  type CheckTarget,
} from './imagecheck.js';
import { deliverToTenant, type DiscordApiFactory } from '../discord/deliver.js';
import type { Tenant } from '../tenants.js';
import type { JobStatus, PosterDeliveryView, SubmitOutcome } from './jobs.js';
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
  // Present only on a bearer job that carries a delivery option.
  delivery?: PosterDeliveryView;
}

export const IMAGE_WORKING_LINE = 'Working on the poster.';
export const IMAGE_READY_LINE = 'Poster ready.';
export const IMAGE_FILE_NAME = 'poster.png';

export function imageFailedLine(code: string): string {
  return `Poster failed: ${code}`;
}

// The tenant delivery of a bearer image job: who may be posted to and how.
export interface ImageDeliveryOpts {
  tenant: Tenant;
  deliverTo?: string;
  discord?: DiscordApiFactory;
}

export interface ImageJobStoreDeps {
  // Builds the provider call for one job. The key lives only in this call's
  // closure; the store never holds it.
  modelFactory: (provider: Provider, apiKey: string) => ImageModel;
  // The vision call of the check node; without it no picture is checked.
  visionFactory?: (provider: Provider, apiKey: string) => VisionModel;
  logSink: PosterLogSink;
  now?: () => number;
  // Reads the QR codes out of the primary card's box of a finished poster
  // (default: qrcheck.ts); a test swaps it to prove an unreadable code
  // blocks the job.
  qrReader?: (png: Buffer, box: Box) => Promise<string[]>;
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
  delivery?: PosterDeliveryView;
}

type NodeLog = (
  name: 'picture' | 'compose' | 'check',
  attempt?: number,
) => { start: (v?: string) => void; end: (mismatches?: number) => void; fail: (err: unknown) => void };

// What the judge's last reply on the delivered picture said about the poster
// text: whether it answered for the text lines at all, and its separate
// language answer (IM-06). Absent when no usable reply exists.
interface TextEvidence {
  answered: boolean;
  language?: boolean;
}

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
function hierarchyOf(request: ImageJobRequest): { hero: string; secondary: string[]; product: string } | undefined {
  for (const product of request.brand_profile?.products ?? []) {
    if (product.hierarchy?.hero !== undefined) {
      return { hero: product.hierarchy.hero, secondary: product.hierarchy.secondary ?? [], product: product.name };
    }
  }
  return undefined;
}

// The per-run quality rows (IM-06, IM-21): each row's verdict comes only from
// evidence the run actually exercised — product fidelity needs an observed
// product, the text rows need the judge's poster-text readback, the format
// row compares the delivered poster with the requested canvas — each PASS,
// FAIL, NEEDS_REVIEW or NOT_RUN.
function qualityRows(input: {
  roles: readonly PhotoRole[];
  // The product targets the judge actually got (paired products).
  productTargets: readonly CheckTarget[];
  // The judge's poster-text evidence; absent when no usable reply exists.
  text: TextEvidence | undefined;
  check: PictureCheck | undefined;
  hasLogo: boolean;
  textMode: 'compose' | 'model';
  // The delivered poster's pixels, compared with the requested canvas.
  delivered: { width: number; height: number };
  canvas: { width: number; height: number };
  boundPrevious: boolean;
}): QualityRow[] {
  const rows: QualityRow[] = [];
  const productRefs = input.roles.some((r) => r.role !== 'style');
  const checked = input.check !== undefined && input.check.status !== 'unchecked';
  const findings = input.check?.findings ?? [];
  const productIssues = findings.some((f) => f.product !== POSTER_TEXT);
  const textIssues = findings.some((f) => f.product === POSTER_TEXT);
  // Fidelity needs an observed product: style-only inputs have none, an
  // unlinked photo has no contents description to verify against.
  if (!productRefs || input.productTargets.length === 0) rows.push({ id: 'PRODUCT_FIDELITY', state: 'NEEDS_REVIEW' });
  else if (!checked) rows.push({ id: 'PRODUCT_FIDELITY', state: 'NOT_RUN' });
  else rows.push({ id: 'PRODUCT_FIDELITY', state: productIssues ? 'FAIL' : 'PASS' });
  rows.push({ id: 'MANDATORY_BRAND_ELEMENTS', state: input.hasLogo ? 'PASS' : 'NEEDS_REVIEW' });
  // The drawn type against the approved lines, as its own rows: compose sets
  // it by code; in model mode the judge's poster-text readback is the
  // evidence (the same readback covers the wording, so each row carries its
  // own verdict).
  // Each row has its own evidence: exact lines come from the typed finding,
  // the language from the judge's separate answer. A reply that omits either
  // leaves the row for review, never a PASS.
  const textState = (): QualityRow['state'] => {
    if (input.textMode === 'compose') return 'PASS';
    if (input.text === undefined) return 'NOT_RUN';
    if (!input.text.answered) return 'NEEDS_REVIEW';
    return textIssues ? 'FAIL' : 'PASS';
  };
  const languageState = (): QualityRow['state'] => {
    if (input.textMode === 'compose') return 'PASS';
    if (input.text === undefined) return 'NOT_RUN';
    if (input.text.language === undefined) return 'NEEDS_REVIEW';
    return input.text.language ? 'PASS' : 'FAIL';
  };
  rows.push({ id: 'TEXT_FIDELITY', state: textState() });
  rows.push({ id: 'LANGUAGE_COMPLIANCE', state: languageState() });
  if (checked) {
    const marked = findings.some((f) => f.extra.some((e) => e.toLowerCase().startsWith('visible text or mark')));
    rows.push({ id: 'FORBIDDEN_ELEMENTS', state: marked ? 'FAIL' : 'PASS' });
  } else rows.push({ id: 'FORBIDDEN_ELEMENTS', state: 'NOT_RUN' });
  // The delivered poster against the requested canvas: whatever the provider
  // drew, the compositor crops and sizes to the format's canvas — the check
  // is on the poster the member gets.
  const { width, height } = input.delivered;
  const { width: cw, height: ch } = input.canvas;
  const ok = cw !== 0 && ch !== 0 && Math.abs(width / height - cw / ch) <= 0.02;
  rows.push({ id: 'FORMAT_COMPLIANCE', state: ok ? 'PASS' : 'FAIL' });
  rows.push({ id: 'PARENT_IMAGE_BINDING', state: input.boundPrevious ? 'PASS' : 'NOT_RUN' });
  return rows;
}

async function postImageDelivery(
  delivery: ImageDeliveryOpts,
  input: Parameters<typeof deliverToTenant>[2],
): Promise<PosterDeliveryView> {
  const target = delivery.deliverTo;
  if (target === undefined) return { status: 'none' };
  const result = await deliverToTenant(delivery.tenant, target, input, {
    ...(delivery.discord === undefined ? {} : { discord: delivery.discord }),
  });
  if (result.status === 'sent') return { status: 'sent', message_id: result.message_id };
  if (result.code === 'delivery_refused') return { status: 'refused' };
  return { status: 'failed', code: result.code };
}

export class ImageJobStore {
  private readonly records = new Map<string, ImageJobRecord>();

  constructor(private readonly deps: ImageJobStoreDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  submit(owner: string, request: ImageJobRequest, apiKey: string, delivery?: ImageDeliveryOpts): SubmitOutcome {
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
    if (record.delivery !== undefined) view.delivery = record.delivery;
    return view;
  }

  private async run(id: string, request: ImageJobRequest, apiKey: string, delivery?: ImageDeliveryOpts): Promise<void> {
    const record = this.records.get(id);
    if (!record) return;
    record.status = 'running';
    if (delivery?.deliverTo !== undefined) {
      record.delivery = await postImageDelivery(delivery, { content: IMAGE_WORKING_LINE });
    }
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
      // The join link a QR template draws: the job's own, else the brand profile's.
      const joinLink = request.join_link ?? request.brand_profile?.join_link;
      if (format === undefined) throw new PosterError('internal_error');
      // Exact brand-critical lines (prices, contact details, legal copy) are
      // a code layer in model text mode (IM-07): the model-facing request
      // carries every other approved line byte for byte, and no overlay line.
      const split = textMode === 'model' ? splitOverlayCopy(request.copy) : undefined;
      const modelRequest: ImageJobRequest = split !== undefined && split.overlay.length > 0 ? { ...request, copy: split.modelCopy } : request;
      const recompose = request.previous !== undefined && request.comment === undefined && !resolved.switched;
      const sourcePrevious = request.previous !== undefined && !resolved.switched;
      let generated: Picture;
      let promptVersion: PictureVersionRecord | undefined;
      let check: PictureCheck | undefined;
      let textEvidence: TextEvidence | undefined;
      let roles: PhotoRole[] = [];
      // The check-side inputs for the quality rows; set only when the picture
      // was drawn this run (a recompose keeps the stored check untouched).
      let qualityInput:
        | {
            roles: readonly PhotoRole[];
            productTargets: readonly CheckTarget[];
            text: TextEvidence | undefined;
            check: PictureCheck | undefined;
            hasLogo: boolean;
            textMode: 'compose' | 'model';
            boundPrevious: boolean;
          }
        | undefined;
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
            request: modelRequest,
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
        // paired products; one self-correction at most, then stop. A
        // hierarchy without any paired product still gets the question — the
        // hero's product joins the targets when it has contents.
        const typed = textMode === 'model' ? textTarget(modelRequest.copy) : undefined;
        const hier = hierarchyOf(request);
        const productTargets = checkTargets(roles);
        if (hier !== undefined) {
          const hp = (request.brand_profile?.products ?? []).find((p) => p.hierarchy?.hero !== undefined);
          if (
            hp !== undefined &&
            hp.contents.length > 0 &&
            !productTargets.some((t) => t.product.trim().toLowerCase() === hp.name.trim().toLowerCase())
          ) {
            productTargets.push({ product: hp.name, contents: hp.contents });
          }
        }
        const targets = [...productTargets, ...(typed === undefined ? [] : [typed])];
        if ((targets.length > 0 || hier !== undefined) && this.deps.visionFactory !== undefined) {
          const outcome = await this.checkAndCorrect(
            { request: modelRequest, format, template, textMode, refs, roles, targets, picture: generated, apiKey },
            node,
          );
          generated = outcome.picture;
          check = outcome.check;
          textEvidence = typed === undefined ? undefined : outcome.text;
        }
        qualityInput = {
          roles,
          productTargets,
          text: textEvidence,
          check,
          hasLogo: request.logo !== undefined,
          textMode,
          boundPrevious: request.previous !== undefined && sourcePrevious,
        };
      }
      // compose: code places the logo and (in compose mode) the text.
      const compose = node('compose');
      const qrZone = template.formats[format.id]?.zones.find((z) => z.kind === 'qr');
      let poster;
      compose.start();
      try {
        poster = renderPoster({
          picture: generated,
          copy: request.copy,
          logo: request.logo === undefined ? undefined : decodeAsset(request.logo),
          ...(request.qr === undefined ? {} : { qr: decodeAsset(request.qr) }),
          ...(joinLink === undefined ? {} : { join_link: joinLink }),
          // Tenant values for non-copy zones: the shop name the QR card's
          // identity strip prints (template 1.4).
          ...(request.brand_profile?.name === undefined ? {} : { values: { shop_name: request.brand_profile.name } }),
          ...(split === undefined || split.overlay.length === 0 ? {} : { overlay: split.overlay }),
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
        // The QR is proved on the finished PNG, inside its own card only: it
        // must decode to the link where the template draws it.
        if (joinLink !== undefined && qrZone !== undefined) {
          await assertQrReads(poster.png, joinLink, qrZone.box, this.deps.qrReader);
        }
        compose.end();
      } catch (err) {
        compose.fail(err);
        throw err;
      }
      // The per-run quality rows ride on the check record (IM-06, IM-21); the
      // format row compares the delivered poster with the requested canvas,
      // so it is computed after composition.
      if (qualityInput !== undefined) {
        const quality = qualityRows({
          ...qualityInput,
          delivered: { width: poster.width, height: poster.height },
          canvas: format.canvas,
        });
        check = { status: 'unchecked', corrected: false, findings: [], ...check, quality };
      }
      const gaps: string[] = [];
      if (request.logo === undefined) gaps.push('logo');
      // Photos only feed the model call; a recompose never uses them.
      if (!recompose) {
        if ((request.photos ?? []).length === 0) gaps.push('photos');
        // Style references alone leave no product to stay faithful to (IM-05):
        // the page says so in plain words, beside the NEEDS_REVIEW row.
        else if (roles.length > 0 && roles.every((r) => r.role === 'style')) gaps.push('product');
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
      // A bearer job is terminal only when its delivery receipt is final; a
      // delivery failure never fails the image job.
      const png = poster.png;
      if (delivery?.deliverTo !== undefined && record.delivery?.status !== 'refused') {
        record.delivery = await postImageDelivery(delivery, () => ({
          content: IMAGE_READY_LINE,
          attachment: { name: IMAGE_FILE_NAME, data: new Uint8Array(png), mimeType: 'image/png' },
        }));
      }
      record.status = 'done';
      logLine(this.deps.logSink, 'job_done', { job_id: id, provider: request.provider });
    } catch (err) {
      const code = posterCodeOf(err);
      record.error = errorView(code);
      if (delivery?.deliverTo !== undefined && record.delivery?.status !== 'refused') {
        record.delivery = await postImageDelivery(delivery, { content: imageFailedLine(code) });
      }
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
  ): Promise<{ findings: CheckFinding[]; text: TextEvidence } | undefined> {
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
      const reply = judgeReply(text, input.targets, hierarchyOf(input.request)?.product);
      if (reply === undefined) throw new PosterError('bad_model_output');
      const issues = withIssues(reply.findings);
      // A type in another language is a text mismatch even when the lines
      // were not compared: it triggers the same one correction.
      if (reply.language === false && !issues.some((f) => f.product === POSTER_TEXT)) {
        issues.push({ product: POSTER_TEXT, missing: [], extra: ['type written in a different language than the approved lines'], count_issues: [] });
      }
      log.end(mismatchCount(issues));
      return {
        findings: issues,
        text: {
          answered: reply.answered.some((name) => name === POSTER_TEXT),
          ...(reply.language === undefined ? {} : { language: reply.language }),
        },
      };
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
  ): Promise<{ picture: Picture; check: PictureCheck; text?: TextEvidence }> {
    const judged = await this.judge(input, input.picture, node, 0);
    if (judged === undefined) return { picture: input.picture, check: { status: 'unchecked', corrected: false, findings: [] } };
    const first = judged.findings;
    if (first.length === 0) return { picture: input.picture, check: { status: 'clean', corrected: false, findings: [] }, text: judged.text };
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
      return { picture: input.picture, check: mismatch, text: judged.text };
    }
    const afterJudged = await this.judge(input, second, node, 1);
    if (afterJudged === undefined) return { picture: second, check: { status: 'unchecked', corrected: true, findings: [] } };
    const after = afterJudged.findings;
    return {
      picture: second,
      check: { status: after.length === 0 ? 'clean' : 'mismatch', corrected: true, findings: after },
      text: afterJudged.text,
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
