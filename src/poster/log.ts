// One JSON line per event. The fields are a closed set of ids and fixed
// codes; no function here takes free text, a key, a brief or a brand text.

export type PosterLogEvent =
  | 'service_listening'
  | 'job_submitted'
  | 'job_done'
  | 'job_failed'
  | 'startup_failed'
  | 'node_start'
  | 'node_end'
  | 'node_fail'
  | 'tenant_industry_mapped'
  | 'tenant_profile_dropped';

export type PosterNode = 'validate' | 'draft' | 'revise' | 'check' | 'judge' | 'score' | 'localize' | 'reply' | 'picture' | 'compose';

export interface PosterLogFields {
  job_id?: string;
  provider?: string;
  code?: string;
  port?: number;
  // The class of a parse failure of a model reply (a fixed id only).
  reason?: string;
  node?: PosterNode;
  attempt?: number;
  // The retry number of a call that timed out (a number only, from 1).
  retry?: number;
  // The purpose and the frame + driver list of a finished job. Internal ids
  // only — member text never enters a field.
  purpose?: string;
  frames?: string;
  picture_prompt_version?: string;
  // The check rule whose failure sent the repair call (a fixed id only).
  trigger?: string;
  // The count of listed mismatches a check node found (a number only).
  mismatches?: number;
  // How many failed-row reasons the scorer wrote (a number only); the text is never logged.
  score_reasons?: number;
  // Whole milliseconds a node took (a number only).
  ms?: number;
  // The per-attempt limit that ended a call, in whole milliseconds (a number only).
  limit_ms?: number;
  // Token counts of the node's model call (numbers only).
  prompt_tokens?: number;
  output_tokens?: number;
  thought_tokens?: number;
  // Tenant profile lines (#266). The tenant id and the mapped industry id are
  // closed formats. raw_industry is the stored value already JSON-escaped; it
  // is capped at 120 characters here and never enters code or frames. paths
  // holds field names only, never values.
  tenant?: string;
  industry?: string;
  raw_industry?: string;
  paths?: string;
}

export const MAX_RAW_INDUSTRY_CHARS = 120;

export type PosterLogSink = (line: string) => void;

export const consoleSink: PosterLogSink = (line) => {
  process.stdout.write(`${line}\n`);
};

const TENANT_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const ID_PATTERN = /^[0-9a-f-]{36}$/;

export function logLine(sink: PosterLogSink, event: PosterLogEvent, fields: PosterLogFields = {}): void {
  const safe: Record<string, string | number> = {};
  if (fields.job_id !== undefined && ID_PATTERN.test(fields.job_id)) safe.job_id = fields.job_id;
  if (fields.provider !== undefined && /^(gemini|openai|xai)$/.test(fields.provider)) safe.provider = fields.provider;
  if (fields.code !== undefined && /^[a-z_]{1,40}$/.test(fields.code)) safe.code = fields.code;
  if (fields.reason !== undefined && /^(not_json|wrong_shape|wrong_count)$/.test(fields.reason)) safe.reason = fields.reason;
  if (fields.port !== undefined) safe.port = fields.port;
  if (fields.node !== undefined && /^(validate|draft|revise|check|judge|score|localize|reply|picture|compose)$/.test(fields.node)) safe.node = fields.node;
  if (fields.attempt !== undefined && Number.isInteger(fields.attempt) && fields.attempt >= 0) safe.attempt = fields.attempt;
  if (fields.retry !== undefined && Number.isInteger(fields.retry) && fields.retry >= 1 && fields.retry <= 9) safe.retry = fields.retry;
  if (fields.purpose !== undefined && /^(conversion|social|brand)$/.test(fields.purpose)) safe.purpose = fields.purpose;
  if (fields.frames !== undefined && /^[a-z0-9_|,.:-]{1,160}$/.test(fields.frames)) safe.frames = fields.frames;
  if (fields.trigger !== undefined && /^(unreadable|invented|advisory|unsupported)$/.test(fields.trigger)) safe.trigger = fields.trigger;
  if (fields.mismatches !== undefined && Number.isInteger(fields.mismatches) && fields.mismatches >= 0) safe.mismatches = fields.mismatches;
  if (fields.score_reasons !== undefined && Number.isInteger(fields.score_reasons) && fields.score_reasons >= 0) safe.score_reasons = fields.score_reasons;
  if (fields.ms !== undefined && Number.isInteger(fields.ms) && fields.ms >= 0) safe.ms = fields.ms;
  if (fields.limit_ms !== undefined && Number.isInteger(fields.limit_ms) && fields.limit_ms >= 0) safe.limit_ms = fields.limit_ms;
  if (fields.tenant !== undefined && TENANT_PATTERN.test(fields.tenant)) safe.tenant = fields.tenant;
  if (fields.industry !== undefined && /^[a-z][a-z-]{0,39}$/.test(fields.industry)) safe.industry = fields.industry;
  if (fields.raw_industry !== undefined && !CONTROL_CHARS.test(fields.raw_industry)) {
    safe.raw_industry = Array.from(fields.raw_industry).slice(0, MAX_RAW_INDUSTRY_CHARS).join('');
  }
  if (fields.paths !== undefined && /^[A-Za-z0-9_.,()?-]{1,400}$/.test(fields.paths)) safe.paths = fields.paths;
  const wholeNumber = (n: number | undefined): n is number => n !== undefined && Number.isInteger(n) && n >= 0;
  if (wholeNumber(fields.prompt_tokens)) safe.prompt_tokens = fields.prompt_tokens;
  if (wholeNumber(fields.output_tokens)) safe.output_tokens = fields.output_tokens;
  if (wholeNumber(fields.thought_tokens)) safe.thought_tokens = fields.thought_tokens;
  if (fields.picture_prompt_version !== undefined && /^[a-z0-9.-]{1,40}$/.test(fields.picture_prompt_version)) {
    safe.picture_prompt_version = fields.picture_prompt_version;
  }
  sink(JSON.stringify({ event, ...safe }));
}
