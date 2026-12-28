// The `read_x_post` tool of the stdio MCP server (agentfleet-team/fisheraiagent#337):
// a client of the live route `POST /v1/x/read`. It sends the link with the
// tenant caller bearer and returns the route's result. It reads no X data
// itself: no X token, no AWS client, no cache, no retry. The link check is
// only "not empty, at most 512 characters"; the service owns every other
// link rule.
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { isFixedErrorCode, messageForCode, type ErrorBody, type FixedErrorCode } from './errors.js';
import type { Logger } from './log.js';

export const X_READ_PATH = '/v1/x/read';
export const X_READ_TIMEOUT_MS = 60_000;
export const X_READ_LINK_MAX = 512;

// The ten typed failure labels of the function, as the route passes them on
// (src/x-read.ts FAILURE_STATUSES). Only the label is passed to the caller.
const FUNCTION_LABELS: ReadonlySet<string> = new Set([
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
]);

export interface ReadXPostOptions {
  link: string;
  baseUrl: string | undefined;
  bearer: string | undefined;
  clientName: string;
  fetchImpl: typeof fetch;
  log: Logger;
  timeoutMs?: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// A tool result, plus the fixed code when it is a failure (for the log line).
interface Outcome {
  result: CallToolResult;
  code?: FixedErrorCode;
}

// The error result holds only members of closed lists: a fixed code, its
// table message and, for a function label, the label itself.
function failure(code: FixedErrorCode, label?: string): Outcome {
  const body: ErrorBody & { error: { status?: string } } = {
    error: { code, message: messageForCode(code), ...(label === undefined ? {} : { status: label }) },
  };
  return { result: { content: [{ type: 'text', text: JSON.stringify(body) }], isError: true }, code };
}

function isReadOk(value: Record<string, unknown>, httpStatus: number): boolean {
  return (
    httpStatus === 200 &&
    value.status === 'ok' &&
    isObject(value.post) &&
    typeof value.post.text === 'string'
  );
}

// Replace Conditional with Table: the rows of the reply mapping, first match
// wins. A row returns an outcome, or undefined when it does not match.
type Row = (value: Record<string, unknown>, httpStatus: number) => Outcome | undefined;

const REPLY_ROWS: readonly Row[] = [
  (value, httpStatus) =>
    isReadOk(value, httpStatus)
      ? {
          result: {
            content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
            structuredContent: value,
          },
        }
      : undefined,
  (value) => {
    const error = value.error;
    if (!isObject(error) || typeof error.code !== 'string') return undefined;
    return isFixedErrorCode(error.code) ? failure(error.code) : undefined;
  },
  (value) =>
    typeof value.status === 'string' && FUNCTION_LABELS.has(value.status)
      ? failure('x_read_failed', value.status)
      : undefined,
];

function mapReply(parsed: unknown, httpStatus: number): Outcome {
  if (httpStatus >= 300 && httpStatus < 400) return failure('x_read_failed');
  if (isObject(parsed)) {
    for (const row of REPLY_ROWS) {
      const outcome = row(parsed, httpStatus);
      if (outcome !== undefined) return outcome;
    }
  }
  return failure('x_read_failed');
}

// One call: two refusals before the request, then one POST, one attempt.
// Every outcome is a tool result; nothing here throws.
export async function readXPost(options: ReadXPostOptions): Promise<CallToolResult> {
  const finish = (outcome: Outcome): CallToolResult => {
    if (outcome.code !== undefined) options.log('job_failed', { code: outcome.code });
    return outcome.result;
  };
  const base = (options.baseUrl ?? '').trim().replace(/\/+$/, '');
  const bearer = (options.bearer ?? '').trim();
  if (base === '' || bearer === '') return finish(failure('invalid_config'));
  const link = options.link.trim();
  if (link === '' || link.length > X_READ_LINK_MAX) return finish(failure('invalid_request'));

  let response: Response;
  let text: string;
  try {
    response = await options.fetchImpl(`${base}${X_READ_PATH}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
        'x-client-name': options.clientName,
      },
      body: JSON.stringify({ link }),
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs ?? X_READ_TIMEOUT_MS),
    });
    text = await response.text();
  } catch {
    return finish(failure('api_unreachable'));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  return finish(mapReply(parsed, response.status));
}
