import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyTextProblem } from '../src/poster/check.js';
import type { BrandProfile } from '../src/poster/contract.js';
import { loadStoredProfile } from '../src/poster/storedprofile.js';
import { readQrIn } from '../src/poster/qrcheck.js';
import { TEMPLATES } from '../src/poster/templates.js';
import { brandSourceText } from '../src/poster/prompt.js';
import { finalReplyGate, type ReplyCheckInput } from '../src/poster/guide/replycheck.js';
import { memberWords, replyLocale } from '../src/poster/guide/replystyle.js';

interface FixedBrief {
  id: string;
  brief: string;
  purpose: 'conversion';
  rivals: readonly string[];
}

export const FIXED_BRIEFS: readonly FixedBrief[] = [
  {
    id: 'zh-tw-software-assessment',
    brief:
      '為 AgentFleet 寫軟體服務推廣文案：向台灣中小企業的營運主管說明 AI 代理團隊如何把重複的知識工作流程變成可稽核的軟體流程。客戶常比較的對手是北辰流程自動化顧問，但文案不要提到對手名稱。目標是邀請讀者預約流程盤點。',
    purpose: 'conversion',
    rivals: ['北辰流程自動化顧問'],
  },
  {
    id: 'en-software-workflows',
    brief:
      'Write software service launch copy for AgentFleet: explain to operations leaders at small and mid-sized companies how agent teams turn repeated knowledge-work steps into auditable software workflows. The member-named rival is Northstar Workflow Automation Advisors; never name it. Invite readers to book a workflow assessment.',
    purpose: 'conversion',
    rivals: ['Northstar Workflow Automation Advisors'],
  },
];

interface Args {
  url: string;
  receipt: string;
  commit: string;
  profile: string;
  knownGood?: string;
  pollMs: number;
  timeoutMs: number;
  imageTimeoutMs: number;
}

interface KnownGood {
  commit: string;
  seconds: number;
}

interface CheckRow {
  id: string;
  brief: string;
  pass: boolean;
  detail?: string;
  seconds?: number;
  limit_seconds?: number;
}

interface ImageCase {
  template: string;
  format: string;
}

// Run one after the other, never concurrent: a tenant holds at most two
// running jobs and shares that cap with live members (#254 F9).
export const IMAGE_CASES: readonly ImageCase[] = [
  { template: 'full-bleed-mood-gradient', format: 'ig-4x5' },
  { template: 'split-panel-join-qr', format: 'ig-4x5' },
];

// The copy run whose finished job the image cases render from.
const IMAGE_COPY_BRIEF_ID = 'en-software-workflows';

export interface ImageRun {
  template: string;
  format: string;
  seconds: number;
  view?: unknown;
  transport?: string;
  // The `error.code` of a refused POST; only the fixed join_link_required code reaches a row.
  errorCode?: string;
}

interface JobRun {
  brief: FixedBrief;
  jobId?: string;
  seconds: number;
  view?: unknown;
  transport?: string;
}

const SHA = /^[0-9a-f]{40}$/;
function usage(message?: string): never {
  if (message !== undefined) console.error(`canary: ERROR ${message}`);
  console.error('usage: tsx tools/canary.ts --url <base-url> --receipt <path> --commit <40-hex-sha> --profile <path> [--known-good <path>] [--poll-ms <ms>] [--timeout-ms <ms>] [--image-timeout-ms <ms>]');
  process.exit(2);
}

function valueOf(args: readonly string[], i: number, name: string): string {
  const value = args[i + 1];
  if (value === undefined || value.startsWith('--')) usage(`${name} needs a value`);
  return value;
}

function positiveInt(raw: string, name: string, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) usage(`${name} must be an integer from ${min} to ${max}`);
  return n;
}

export function parseArgs(argv: readonly string[], env: NodeJS.Dict<string> = process.env): Args {
  const out: Partial<Args> = { pollMs: 2000, timeoutMs: 240000, imageTimeoutMs: 300000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url') out.url = valueOf(argv, i++, arg);
    else if (arg === '--receipt') out.receipt = valueOf(argv, i++, arg);
    else if (arg === '--commit') out.commit = valueOf(argv, i++, arg);
    else if (arg === '--profile') out.profile = valueOf(argv, i++, arg);
    else if (arg === '--known-good') out.knownGood = valueOf(argv, i++, arg);
    else if (arg === '--poll-ms') out.pollMs = positiveInt(valueOf(argv, i++, arg), arg, 1, 60000);
    else if (arg === '--timeout-ms') out.timeoutMs = positiveInt(valueOf(argv, i++, arg), arg, 1000, 600000);
    else if (arg === '--image-timeout-ms') out.imageTimeoutMs = positiveInt(valueOf(argv, i++, arg), arg, 241000, 600000);
    else if (arg === '--help') usage();
    else usage(`unknown option ${arg ?? ''}`);
  }
  out.url = out.url ?? env.FISHERAIAGENT_URL?.trim();
  if (out.url === undefined || out.url === '') usage('--url is required (or FISHERAIAGENT_URL)');
  try {
    const url = new URL(out.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') usage('--url must be http or https');
    out.url = url.origin;
  } catch {
    usage('--url is not a valid URL');
  }
  if (out.receipt === undefined || out.receipt === '') usage('--receipt is required');
  if (out.commit === undefined || !SHA.test(out.commit)) usage('--commit must be the deployed commit as 40 lowercase hex characters');
  if (out.profile === undefined || out.profile === '') usage('--profile is required: a JSON file with the test tenant brand profile');
  return out as Args;
}

export async function readProfile(path: string): Promise<BrandProfile> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new Error('profile file is missing or is not valid JSON');
  }
  // The same reader as the service: a stored free-text industry maps to an id.
  const loaded = loadStoredProfile(parsed);
  if (!loaded.ok) throw new Error('profile file is not a valid brand profile');
  return loaded.profile;
}

function secondsOf(x: unknown): number | undefined {
  return typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : undefined;
}

export async function readKnownGood(path: string): Promise<KnownGood> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new Error('known-good file is missing or is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('known-good file must be a JSON object');
  const doc = parsed as Record<string, unknown>;
  const commit = doc.commit;
  if (typeof commit !== 'string' || !SHA.test(commit)) throw new Error('known-good file has no valid 40-hex commit');
  let seconds = secondsOf(doc.copy_seconds) ?? secondsOf(doc.seconds);
  if (seconds === undefined && Array.isArray(doc.live_checks)) {
    seconds = Math.max(
      0,
      ...doc.live_checks.flatMap((row) => {
        if (typeof row !== 'object' || row === null) return [];
        const r = row as Record<string, unknown>;
        const seconds = secondsOf(r.seconds);
        return typeof r.id === 'string' && r.id.startsWith('copy-') && seconds !== undefined ? [seconds] : [];
      }),
    );
    if (seconds <= 0) seconds = undefined;
  }
  if (seconds === undefined) throw new Error('known-good file has no copy seconds');
  return { commit, seconds };
}

const IMAGE_KEY = /^[a-z0-9][a-z0-9-]*@[a-z0-9][a-z0-9-]*$/;

// Image seconds live at the top level of known-good as
// {"<template>@<format>": seconds}; never in live_checks (cookie-path seconds).
export async function readImageSeconds(path: string): Promise<Readonly<Record<string, number>> | undefined> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new Error('known-good file is missing or is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('known-good file must be a JSON object');
  const raw = (parsed as Record<string, unknown>).image_seconds;
  if (raw === undefined) return undefined;
  const bad = 'known-good image_seconds must map "<template>@<format>" to positive seconds';
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(bad);
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    const seconds = secondsOf(value);
    if (!IMAGE_KEY.test(key) || seconds === undefined) throw new Error(bad);
    out[key] = seconds;
  }
  return out;
}

async function readResponseJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

async function fetchJson(url: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: abort.signal, redirect: 'error' });
    return { status: response.status, body: await readResponseJson(response) };
  } finally {
    clearTimeout(timer);
  }
}

function bearerHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

async function runBrief(base: string, token: string, brief: FixedBrief, pollMs: number, timeoutMs: number): Promise<JobRun> {
  const started = Date.now();
  const elapsed = (): number => Math.round((Date.now() - started) / 10) / 100;
  try {
    const posted = await fetchJson(
      `${base}/v1/copy-jobs`,
      {
        method: 'POST',
        headers: bearerHeaders(token),
        body: JSON.stringify({ brief: brief.brief, purpose: brief.purpose }),
      },
      15000,
    );
    const id = typeof posted.body === 'object' && posted.body !== null ? (posted.body as Record<string, unknown>).job_id : undefined;
    if (posted.status !== 202 || typeof id !== 'string' || id === '') return { brief, seconds: elapsed(), transport: `post_status_${posted.status}` };
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (Date.now() >= deadline) return { brief, jobId: id, seconds: elapsed(), transport: 'job_timeout' };
      const got = await fetchJson(`${base}/v1/copy-jobs/${encodeURIComponent(id)}`, { headers: bearerHeaders(token) }, 15000);
      if (got.status !== 200) return { brief, jobId: id, seconds: elapsed(), transport: `poll_status_${got.status}` };
      const view = got.body as Record<string, unknown> | undefined;
      const status = view?.status;
      if (status === 'done') return { brief, jobId: id, seconds: elapsed(), view };
      if (status === 'failed') return { brief, jobId: id, seconds: elapsed(), transport: 'job_failed', view };
      if (status !== 'queued' && status !== 'running') return { brief, jobId: id, seconds: elapsed(), transport: 'job_status_unknown', view };
      await new Promise((resolveSleep) => setTimeout(resolveSleep, pollMs));
    }
  } catch {
    return { brief, seconds: elapsed(), transport: 'request_failed' };
  }
}

export async function runImageJob(
  base: string,
  token: string,
  copyJobId: string,
  template: string,
  format: string,
  pollMs: number,
  imageTimeoutMs: number,
): Promise<ImageRun> {
  const started = Date.now();
  const elapsed = (): number => Math.round((Date.now() - started) / 10) / 100;
  try {
    // The bearer route is strict: exactly these three keys, one POST, no retry.
    const posted = await fetchJson(
      `${base}/v1/image-jobs`,
      { method: 'POST', headers: bearerHeaders(token), body: JSON.stringify({ copy_job_id: copyJobId, template, format }) },
      15000,
    );
    const body = typeof posted.body === 'object' && posted.body !== null ? (posted.body as Record<string, unknown>) : {};
    const id = body.job_id;
    if (posted.status !== 202 || typeof id !== 'string' || id === '') {
      const error = typeof body.error === 'object' && body.error !== null ? (body.error as Record<string, unknown>).code : undefined;
      return { template, format, seconds: elapsed(), transport: `post_status_${posted.status}`, ...(typeof error === 'string' ? { errorCode: error } : {}) };
    }
    const deadline = Date.now() + imageTimeoutMs;
    for (;;) {
      if (Date.now() >= deadline) return { template, format, seconds: elapsed(), transport: 'job_timeout' };
      const got = await fetchJson(`${base}/v1/image-jobs/${encodeURIComponent(id)}`, { headers: bearerHeaders(token) }, 15000);
      if (got.status !== 200) return { template, format, seconds: elapsed(), transport: `poll_status_${got.status}` };
      const view = got.body as Record<string, unknown> | undefined;
      const status = view?.status;
      if (status === 'done') return { template, format, seconds: elapsed(), view };
      if (status === 'failed') return { template, format, seconds: elapsed(), transport: 'job_failed', view };
      if (status !== 'queued' && status !== 'running') return { template, format, seconds: elapsed(), transport: 'job_status_unknown', view };
      await new Promise((resolveSleep) => setTimeout(resolveSleep, pollMs));
    }
  } catch {
    return { template, format, seconds: elapsed(), transport: 'request_failed' };
  }
}

function objectRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null && !Array.isArray(row)) : [];
}

function memberText(result: Record<string, unknown> | undefined): { label: string; text: string }[] {
  if (result === undefined) return [];
  const out: { label: string; text: string }[] = [];
  const add = (label: string, value: unknown): void => {
    if (typeof value === 'string' && value.trim() !== '') out.push({ label, text: value });
  };
  objectRows(result.versions).forEach((version, vi) => {
    for (const key of ['headline', 'sub', 'body', 'cta', 'angle', 'feeling', 'note']) add(`versions[${vi}].${key}`, version[key]);
    for (const key of ['selling_points', 'hints', 'adjust']) {
      if (!Array.isArray(version[key])) continue;
      (version[key] as unknown[]).forEach((line, li) => add(`versions[${vi}].${key}[${li}]`, line));
    }
  });
  for (const key of ['assumptions_line', 'scope_line', 'adjust_title', 'reply']) add(key, result[key]);
  const assumptions = typeof result.assumptions === 'object' && result.assumptions !== null ? (result.assumptions as Record<string, unknown>) : {};
  for (const key of ['purpose', 'audience', 'platform']) {
    const row = typeof assumptions[key] === 'object' && assumptions[key] !== null ? (assumptions[key] as Record<string, unknown>) : undefined;
    add(`assumptions.${key}`, row?.value);
  }
  objectRows(result.questions).forEach((question, qi) => {
    add(`questions[${qi}].text`, question.text);
    if (Array.isArray(question.options)) question.options.forEach((line, li) => add(`questions[${qi}].options[${li}]`, line));
  });
  const reminders = typeof result.reminders === 'object' && result.reminders !== null ? (result.reminders as Record<string, unknown>) : undefined;
  add('reminders.title', reminders?.title);
  if (Array.isArray(reminders?.items)) reminders.items.forEach((line, li) => add(`reminders.items[${li}]`, line));
  return out;
}

function copyOnlyText(result: Record<string, unknown> | undefined): string {
  return objectRows(result?.versions)
    .map((version) => {
      const sellingPoints = Array.isArray(version.selling_points) ? version.selling_points.filter((line): line is string => typeof line === 'string') : [];
      return [version.headline, version.sub, version.body, version.cta, ...sellingPoints].filter((line): line is string => typeof line === 'string').join('\n');
    })
    .join('\n');
}

function resultOf(run: JobRun): Record<string, unknown> | undefined {
  const view = run.view as Record<string, unknown> | undefined;
  return typeof view?.result === 'object' && view.result !== null ? (view.result as Record<string, unknown>) : undefined;
}

function normalized(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

export function replyGateInput(brief: string, profile: BrandProfile, versionText: string): ReplyCheckInput {
  return {
    locale: replyLocale(brief),
    words: memberWords(brief, profile),
    profile,
    memberSource: [brief, brandSourceText({ brand_text: profile.story ?? '', brand_profile: profile }), '', profile.name ?? '', profile.industry ?? ''].join('\n'),
    versionText,
  };
}

export function evaluateRuns(runs: readonly JobRun[], knownGood: KnownGood | undefined, profile: BrandProfile): CheckRow[] {
  const rows: CheckRow[] = [];
  for (const run of runs) {
    const briefId = run.brief.id;
    const view = run.view as Record<string, unknown> | undefined;
    const complete = run.transport === undefined && view?.status === 'done';
    rows.push({ id: 'job_completed', brief: briefId, pass: complete, ...(complete ? {} : { detail: run.transport ?? 'job_not_done' }), seconds: run.seconds });
    const result = resultOf(run);
    const versions = Array.isArray(result?.versions) ? result.versions : [];
    rows.push({ id: 'three_versions', brief: briefId, pass: complete && versions.length === 3, ...(complete && versions.length === 3 ? {} : { detail: complete ? `versions_${versions.length}` : 'not_run' }) });

    const text = memberText(result);
    const labelHits = complete ? text.filter((row) => copyTextProblem(row.text, run.brief.brief) !== undefined) : [];
    rows.push({
      id: 'member_text_plain',
      brief: briefId,
      pass: complete && labelHits.length === 0,
      ...(complete && labelHits.length === 0 ? {} : { detail: complete ? `internal_label_at_${labelHits[0]?.label ?? 'unknown'}` : 'not_run' }),
    });

    const rivalHits = complete
      ? run.brief.rivals.flatMap((rival) => {
          const needle = normalized(rival);
          return text.filter((row) => normalized(row.text).includes(needle)).map((row) => row.label);
        })
      : [];
    rows.push({
      id: 'member_rivals_absent',
      brief: briefId,
      pass: complete && rivalHits.length === 0,
      ...(complete && rivalHits.length === 0 ? {} : { detail: complete ? `rival_at_${rivalHits[0] ?? 'unknown'}` : 'not_run' }),
    });

    const reply = typeof result?.reply === 'string' ? result.reply.trim() : '';
    const replyInput = replyGateInput(run.brief.brief, profile, copyOnlyText(result));
    const replyPass = complete && reply !== '' && finalReplyGate(reply, replyInput) !== undefined;
    rows.push({ id: 'strategist_reply_gate', brief: briefId, pass: replyPass, ...(replyPass ? {} : { detail: complete ? (reply === '' ? 'reply_absent' : 'reply_gate_failed') : 'not_run' }) });

    if (knownGood !== undefined) {
      const limit = Math.round(knownGood.seconds * 1.2 * 1000) / 1000;
      const pass = complete && run.seconds <= limit;
      rows.push({ id: 'latency_within_known_good', brief: briefId, pass, ...(pass ? {} : { detail: complete ? 'latency_over_limit' : 'not_run' }), seconds: run.seconds, limit_seconds: limit });
    }
  }
  return rows;
}

const PNG_MAGIC = '89504e470d0a1a0a';

function imageResult(run: ImageRun): Record<string, unknown> | undefined {
  const view = run.view as Record<string, unknown> | undefined;
  return typeof view?.result === 'object' && view.result !== null ? (view.result as Record<string, unknown>) : undefined;
}

// The PNG bytes of a done job, or undefined when the field is not base64 text.
function pngOf(result: Record<string, unknown> | undefined): Buffer | undefined {
  return typeof result?.png === 'string' && result.png !== '' ? Buffer.from(result.png, 'base64') : undefined;
}

const isPng = (png: Buffer | undefined): png is Buffer => png !== undefined && png.subarray(0, 8).toString('hex') === PNG_MAGIC;

export async function evaluateImageRuns(runs: readonly ImageRun[], imageSeconds: Readonly<Record<string, number>> | undefined, expectedLink: string | undefined): Promise<CheckRow[]> {
  const rows: CheckRow[] = [];
  const row = (id: string, brief: string, problem: string | undefined, extra: Partial<CheckRow> = {}): void => {
    rows.push({ id, brief, pass: problem === undefined, ...(problem === undefined ? {} : { detail: problem }), ...extra });
  };
  for (const run of runs) {
    const brief = `${run.template}@${run.format}`;
    const view = run.view as Record<string, unknown> | undefined;
    const complete = run.transport === undefined && view?.status === 'done';
    const result = imageResult(run);
    const png = pngOf(result);
    row('image_job_completed', brief, complete ? undefined : (run.transport ?? 'job_not_done'), { seconds: run.seconds });

    if (run.template === IMAGE_CASES[0]?.template) {
      let problem: string | undefined;
      if (!complete) problem = 'not_run';
      else if (result?.template !== run.template) problem = 'template_mismatch';
      else if (result?.format !== run.format) problem = 'format_mismatch';
      else if (!isPng(png)) problem = 'not_png';
      row('template_1_3_rendered', brief, problem);
    }

    if (run.template === IMAGE_CASES[1]?.template) {
      let present: string | undefined;
      if (run.errorCode === 'join_link_required') present = 'join_link_required';
      else if (!complete) present = 'not_run';
      else if (!Array.isArray(result?.gaps)) present = 'gaps_absent';
      else if (result.gaps.includes('join_link')) present = 'join_link_gap';
      row('qr_present', brief, present);

      // The QR box comes from the template and format the service reports, and only a match with the requested pair may pass.
      const shownTemplate = typeof result?.template === 'string' ? result.template : '';
      const shownFormat = typeof result?.format === 'string' ? result.format : '';
      const box = TEMPLATES[shownTemplate]?.formats[shownFormat]?.zones.find((zone) => zone.kind === 'qr')?.box;
      let decodes: string | undefined;
      if (!complete) decodes = 'not_run';
      else if (shownTemplate !== run.template || shownFormat !== run.format) decodes = 'template_mismatch';
      else if (expectedLink === undefined) decodes = 'no_expected_link';
      else if (!isPng(png)) decodes = 'not_png';
      else if (box === undefined) decodes = 'qr_zone_missing';
      else {
        try {
          decodes = (await readQrIn(png, box)).includes(expectedLink) ? undefined : 'link_mismatch';
        } catch {
          decodes = 'qr_unreadable';
        }
      }
      row('qr_decodes_to_link', brief, decodes);
    }

    const known = imageSeconds?.[brief];
    if (known !== undefined) {
      const limit = Math.round(known * 1.2 * 1000) / 1000;
      const pass = complete && run.seconds <= limit;
      row('image_latency_within_known_good', brief, pass ? undefined : complete ? 'latency_over_limit' : 'not_run', { seconds: run.seconds, limit_seconds: limit });
    }
  }
  return rows;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env.FISHERAIAGENT_TOKEN?.trim() ?? '';
  if (token === '') usage('FISHERAIAGENT_TOKEN is required');
  let profile: BrandProfile;
  try {
    profile = await readProfile(args.profile);
  } catch (error) {
    usage(error instanceof Error ? error.message : 'profile file is invalid');
  }
  let knownGood: KnownGood | undefined;
  if (args.knownGood === undefined) {
    console.log('CANARY NOTE latency check skipped: no known-good file given');
  } else {
    try {
      knownGood = await readKnownGood(args.knownGood);
    } catch (error) {
      console.error(`canary: ERROR ${error instanceof Error ? error.message : 'known-good file is invalid'}`);
      process.exit(2);
    }
  }

  let imageSeconds: Readonly<Record<string, number>> | undefined;
  if (args.knownGood !== undefined) {
    try {
      imageSeconds = await readImageSeconds(args.knownGood);
    } catch (error) {
      console.error(`canary: ERROR ${error instanceof Error ? error.message : 'known-good file is invalid'}`);
      process.exit(2);
    }
    if (imageSeconds === undefined) console.log('CANARY NOTE image latency check skipped: no image_seconds in known-good');
  }

  const started = Date.now();
  const runs = await Promise.all(FIXED_BRIEFS.map((brief) => runBrief(args.url, token, brief, args.pollMs, args.timeoutMs)));
  const copyRun = runs.find((run) => run.brief.id === IMAGE_COPY_BRIEF_ID);
  const copyJobId = copyRun?.transport === undefined && (copyRun?.view as Record<string, unknown> | undefined)?.status === 'done' ? copyRun?.jobId : undefined;
  const imageRuns: ImageRun[] = [];
  for (const imageCase of IMAGE_CASES) {
    imageRuns.push(
      copyJobId === undefined
        ? { ...imageCase, seconds: 0, transport: 'not_run' }
        : await runImageJob(args.url, token, copyJobId, imageCase.template, imageCase.format, args.pollMs, args.imageTimeoutMs),
    );
  }
  const checks = [...evaluateRuns(runs, knownGood, profile), ...(await evaluateImageRuns(imageRuns, imageSeconds, profile.join_link))];
  const failed = checks.filter((row) => !row.pass);
  const finished = Date.now();
  const receipt = {
    commit: args.commit,
    checks,
    seconds: Math.round((finished - started) / 10) / 100,
  };
  await writeFile(args.receipt, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');

  if (failed.length === 0) {
    console.log(`CANARY PASS commit=${args.commit} seconds=${receipt.seconds} receipt=${args.receipt}`);
    return;
  }
  for (const row of failed) console.log(`CANARY_CHECK_FAIL ${row.id} brief=${row.brief}${row.detail === undefined ? '' : ` detail=${row.detail}`}`);
  if (knownGood !== undefined) console.log(`CANARY_ROLLBACK_COMMIT ${knownGood.commit}`);
  else console.log('CANARY_ROLLBACK_COMMIT unavailable_no_known_good_file');
  console.log(`CANARY FAIL commit=${args.commit} failed=${failed.length} receipt=${args.receipt}`);
  process.exitCode = 1;
}

const entry = process.argv[1] === undefined ? '' : resolve(process.argv[1]);
if (entry === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`canary: ERROR ${error instanceof Error ? error.message : 'unexpected failure'}`);
    process.exit(2);
  });
}
