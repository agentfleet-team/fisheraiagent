import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';

export const X_READ_FUNCTION_DEFAULT = 'collectors-x-read';
export const X_READ_HOURLY_LIMIT = 20;
export const X_READ_INVOKE_TIMEOUT_MS = 65_000;

const FUNCTION_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CALLER_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const POST_ID_RE = /^[0-9]{1,19}$/;
const USER_ID_RE = /^[0-9]+$/;
const USERNAME_RE = /^[A-Za-z0-9_]{1,50}$/;
const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|([+-])(\d{2}):(\d{2}))$/;
const STATUS_LINK_RE = /^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(?:[A-Za-z0-9_]{1,50}|i\/web)\/status\/[0-9]{1,19}(?:[?#]\S*)?$/;
const MEDIA_KEY_RE = /media|image|video|attachment/i;
const METRIC_KEYS = [
  'repost_count',
  'like_count',
  'reply_count',
  'quote_count',
  'bookmark_count',
  'impression_count',
];
const FAILURE_STATUSES = [
  'bad_link',
  'not_found',
  'protected',
  'rate_limited',
  'token_refused',
  'network',
  'x_error',
  'daily_limit',
  'read_in_progress',
  'internal_error',
];

export type XReadFailureStatus =
  | 'bad_link'
  | 'not_found'
  | 'protected'
  | 'rate_limited'
  | 'token_refused'
  | 'network'
  | 'x_error'
  | 'daily_limit'
  | 'read_in_progress'
  | 'internal_error';
export const X_READ_FAILURE_HTTP_STATUS: Record<XReadFailureStatus, number> = {
  bad_link: 400,
  not_found: 404,
  protected: 403,
  rate_limited: 429,
  token_refused: 502,
  network: 502,
  x_error: 502,
  daily_limit: 429,
  read_in_progress: 409,
  internal_error: 502,
};

export interface XReadCall {
  link: string;
  caller: string;
}

export interface XReadClient {
  read(call: XReadCall): Promise<unknown>;
}

export interface XReadMetrics {
  repost_count: number | null;
  like_count: number | null;
  reply_count: number | null;
  quote_count: number | null;
  bookmark_count: number | null;
  impression_count: number | null;
}

export type XReadExtent =
  | { extent: 'full'; extent_reason: null }
  | { extent: 'partial'; extent_reason: 'article_body_absent' };

export type XReadPost = XReadExtent & {
  id: string;
  url: string;
  author: { id: string; handle: string | null; name: string | null };
  created_at: string;
  title: string | null;
  text: string;
  body_source: string;
  metrics: XReadMetrics;
  links: string[];
};

export interface XReadSuccess {
  status: 'ok';
  route: string;
  cached: boolean;
  cost_usd: number;
  day_reads: number;
  day_limit: number;
  post: XReadPost;
}

export interface XReadFailure {
  status: XReadFailureStatus;
  detail: string;
}

export type XReadResult = XReadSuccess | XReadFailure;

const failureNames = new Set<string>(FAILURE_STATUSES);

export function validXReadFunctionName(value: string): boolean {
  return FUNCTION_NAME_RE.test(value);
}

export function isXReadLink(value: string): boolean {
  const text = value.trim();
  return POST_ID_RE.test(text) || STATUS_LINK_RE.test(text);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => key in value);
}

function nullableString(value: unknown): boolean {
  return value === null || (typeof value === 'string' && value.trim() !== '');
}

function nonNegativeIntegerOrNull(value: unknown): boolean {
  if (value === null) return true;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1e12;
}

// The text-only service boundary removes structural media before validating
// the function contract. String fields stay untouched: a link may mention an
// image or video without itself being media data.
export function stripXReadMedia(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => stripXReadMedia(entry));
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !MEDIA_KEY_RE.test(key))
      .map(([key, entry]) => [key, stripXReadMedia(entry)]),
  );
}

function validInstant(value: string): boolean {
  const match = INSTANT_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = match[8] === undefined ? 0 : Number(match[8]);
  const offsetMinute = match[9] === undefined ? 0 : Number(match[9]);
  if (year < 2006 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function validPost(value: unknown): value is XReadPost {
  if (!isObject(value) || !exactKeys(value, ['id', 'url', 'author', 'created_at', 'title', 'text', 'body_source', 'extent', 'extent_reason', 'metrics', 'links'])) return false;
  if (typeof value.id !== 'string' || !POST_ID_RE.test(value.id)) return false;
  if (typeof value.url !== 'string' || !isXReadLink(value.url)) return false;
  if (!isObject(value.author) || !exactKeys(value.author, ['id', 'handle', 'name'])) return false;
  if (typeof value.author.id !== 'string' || !USER_ID_RE.test(value.author.id)) return false;
  if (value.author.handle !== null && (typeof value.author.handle !== 'string' || !USERNAME_RE.test(value.author.handle))) return false;
  if (!nullableString(value.author.name)) return false;
  if (typeof value.created_at !== 'string' || !validInstant(value.created_at)) return false;
  if (!nullableString(value.title) || typeof value.text !== 'string' || value.text.trim() === '') return false;
  if (typeof value.body_source !== 'string' || !['article', 'note', 'text'].includes(value.body_source)) return false;
  if (!(value.extent === 'full' && value.extent_reason === null) &&
      !(value.extent === 'partial' && value.extent_reason === 'article_body_absent')) return false;
  if (!isObject(value.metrics) || !exactKeys(value.metrics, METRIC_KEYS)) return false;
  if (!Object.values(value.metrics).every(nonNegativeIntegerOrNull)) return false;
  return Array.isArray(value.links) && value.links.every((link) => typeof link === 'string');
}

function isXReadFailureStatus(value: unknown): value is XReadFailureStatus {
  return typeof value === 'string' && failureNames.has(value);
}

// Producer read_service.py failure() and reader.py _transport_code/_invalid
// emit only these fixed texts and bounded field/status tokens.
function safeFailureDetail(status: XReadFailureStatus, detail: string): string {
  if (detail === status) return detail;
  if (status === 'daily_limit' && /^[0-9]+ of [0-9]+ reads used today$/.test(detail)) return detail;
  if (status === 'read_in_progress' && detail === 'read in progress') return detail;
  if (status === 'internal_error' && detail === 'state unavailable') return detail;
  if (status === 'token_refused' && detail === 'token unreadable') return detail;
  if (status === 'x_error') {
    if (/^http_[1-5][0-9]{2}$/.test(detail) || ['api_error', 'response_invalid'].includes(detail)) return detail;
    if (/^response_invalid: (?:errors|includes|includes\.users|entities|entities\.urls|public_metrics|post|id|author_id|article|note_tweet|body|data)$/.test(detail)) return detail;
    if (/^response_invalid: created_at:(?:not_text|bad_format|no_offset|out_of_domain)$/.test(detail)) return detail;
    if (/^response_invalid: public_metrics\.(?:repost_count|like_count|reply_count|quote_count|bookmark_count|impression_count):(?:not_integer|out_of_domain)$/.test(detail)) return detail;
  }
  return 'X read failed';
}

export function parseXReadResult(value: unknown): XReadResult | undefined {
  if (!isObject(value)) return undefined;
  if (value.status === 'ok') {
    if (!exactKeys(value, ['status', 'route', 'cached', 'cost_usd', 'day_reads', 'day_limit', 'post'])) return undefined;
    const route = value.route;
    const cached = value.cached;
    const cost = value.cost_usd;
    const dayReads = value.day_reads;
    const dayLimit = value.day_limit;
    if (typeof route !== 'string' || route.trim() === '') return undefined;
    if (typeof cached !== 'boolean') return undefined;
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) return undefined;
    if (typeof dayReads !== 'number' || !Number.isInteger(dayReads) || dayReads < 0) return undefined;
    if (typeof dayLimit !== 'number' || !Number.isInteger(dayLimit) || dayLimit < 1) return undefined;
    if (!validPost(value.post)) return undefined;
    return { status: 'ok', route, cached, cost_usd: cost, day_reads: dayReads, day_limit: dayLimit, post: value.post };
  }
  if (isXReadFailureStatus(value.status)) {
    if (!exactKeys(value, ['status', 'detail'])) return undefined;
    if (typeof value.detail !== 'string' || value.detail.trim() === '') return undefined;
    return { status: value.status, detail: safeFailureDetail(value.status, value.detail) };
  }
  return undefined;
}

function validCall(call: XReadCall): boolean {
  return isObject(call) && exactKeys(call, ['link', 'caller']) &&
    typeof call.link === 'string' && isXReadLink(call.link) &&
    typeof call.caller === 'string' && CALLER_RE.test(call.caller);
}

export function createXReadClient(functionName: string, timeoutMs = X_READ_INVOKE_TIMEOUT_MS): XReadClient {
  if (!validXReadFunctionName(functionName)) throw new Error('invalid x-read function name');
  const lambda = new LambdaClient({ maxAttempts: 1 });
  return {
    async read(call: XReadCall): Promise<unknown> {
      if (!validCall(call)) throw new Error('invalid x-read invocation');
      const output = await lambda.send(
        new InvokeCommand({
          FunctionName: functionName,
          InvocationType: 'RequestResponse',
          Payload: new TextEncoder().encode(JSON.stringify({ link: call.link, caller: call.caller })),
        }),
        { abortSignal: AbortSignal.timeout(timeoutMs) },
      );
      if (output.FunctionError !== undefined || output.Payload === undefined) {
        throw new Error('x-read invocation failed');
      }
      return JSON.parse(new TextDecoder().decode(output.Payload));
    },
  };
}
