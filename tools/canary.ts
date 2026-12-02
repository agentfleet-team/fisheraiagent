import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyTextProblem } from '../src/poster/check.js';
import { brandProfileSchema, type BrandProfile } from '../src/poster/contract.js';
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
  console.error('usage: tsx tools/canary.ts --url <base-url> --receipt <path> --commit <40-hex-sha> --profile <path> [--known-good <path>] [--poll-ms <ms>] [--timeout-ms <ms>]');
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
  const out: Partial<Args> = { pollMs: 2000, timeoutMs: 240000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url') out.url = valueOf(argv, i++, arg);
    else if (arg === '--receipt') out.receipt = valueOf(argv, i++, arg);
    else if (arg === '--commit') out.commit = valueOf(argv, i++, arg);
    else if (arg === '--profile') out.profile = valueOf(argv, i++, arg);
    else if (arg === '--known-good') out.knownGood = valueOf(argv, i++, arg);
    else if (arg === '--poll-ms') out.pollMs = positiveInt(valueOf(argv, i++, arg), arg, 1, 60000);
    else if (arg === '--timeout-ms') out.timeoutMs = positiveInt(valueOf(argv, i++, arg), arg, 1000, 600000);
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
  const checked = brandProfileSchema.safeParse(parsed);
  if (!checked.success) throw new Error('profile file is not a valid brand profile');
  return checked.data;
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

// The same input settleReply (src/poster/jobs.ts) builds for a bearer job: the
// bearer route supplies the profile story as the brand text, and a copy job has
// no comment.
export function replyGateInput(brief: string, profile: BrandProfile, versionText: string): ReplyCheckInput {
  return {
    locale: replyLocale(brief),
    words: memberWords(brief, profile),
    profile,
    memberSource: [brief, brandSourceText({ brand_text: profile.story, brand_profile: profile }), '', profile.name ?? '', profile.industry ?? ''].join('\n'),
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

  const started = Date.now();
  const runs = await Promise.all(FIXED_BRIEFS.map((brief) => runBrief(args.url, token, brief, args.pollMs, args.timeoutMs)));
  const checks = evaluateRuns(runs, knownGood, profile);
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
