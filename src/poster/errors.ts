// Error codes of the poster tool. An HTTP error body or a failed job carries
// a fixed code and the fixed message below, never caught or upstream text.

export type PosterErrorCode =
  | 'invalid_request'
  | 'missing_key'
  | 'key_rejected'
  | 'quota_exceeded'
  | 'upstream_timeout'
  | 'upstream_rejected'
  | 'model_not_found'
  | 'bad_model_output'
  | 'invented_fact'
  | 'unapproved_copy'
  | 'compose_failed'
  | 'qr_unreadable'
  | 'too_many_jobs'
  | 'copy_not_ready'
  | 'copy_failed'
  | 'join_link_required'
  | 'unauthorized'
  | 'not_invited'
  | 'tenant_forbidden'
  | 'not_found'
  | 'internal_error';

const MESSAGES: Readonly<Record<PosterErrorCode, string>> = Object.freeze({
  invalid_request: 'request is not a valid copy job',
  missing_key: 'the API key header for the chosen provider is required',
  key_rejected: 'the provider rejected the API key',
  quota_exceeded: 'the provider reports the API key is out of quota',
  upstream_timeout: 'the provider request timed out',
  upstream_rejected: 'the provider rejected the request',
  model_not_found: 'the configured model was not found at the provider',
  bad_model_output: 'the model returned a draft the service could not read',
  invented_fact: 'the draft contained facts that are in neither the brief nor the brand text',
  unapproved_copy: 'the copy is not the approved version',
  compose_failed: 'the poster could not be composed',
  qr_unreadable: 'the join link is too long or not readable as a QR code; use a shorter link and try again',
  too_many_jobs: 'too many copy jobs are running for this member',
  copy_not_ready: 'the copy job has not finished yet',
  copy_failed: 'the copy job failed, so there is no copy to draw',
  join_link_required: 'this template draws a join QR code and the tenant profile has no join link',
  unauthorized: 'sign in is required',
  not_invited: 'this account is not invited yet',
  tenant_forbidden: 'the named tenant is unknown or this bearer token does not authorize it',
  not_found: 'unknown route or job_id',
  internal_error: 'unexpected server error',
});

export interface PosterErrorView {
  code: PosterErrorCode;
  message: string;
}

export function errorView(code: PosterErrorCode): PosterErrorView {
  return { code, message: MESSAGES[code] };
}

export class PosterError extends Error {
  readonly code: PosterErrorCode;
  constructor(code: PosterErrorCode) {
    super(code);
    this.name = 'PosterError';
    this.code = code;
  }
}

// A model reply that could not be read, with the class of the parse failure
// (a fixed id, never model text).
export type ReplyFault = 'not_json' | 'wrong_shape' | 'wrong_count';

export class UnreadableReplyError extends PosterError {
  readonly fault: ReplyFault;
  constructor(fault: ReplyFault) {
    super('bad_model_output');
    this.fault = fault;
  }
}

export function faultOf(err: unknown): ReplyFault | undefined {
  return err instanceof UnreadableReplyError ? err.fault : undefined;
}

export function posterCodeOf(err: unknown): PosterErrorCode {
  return err instanceof PosterError ? err.code : 'internal_error';
}
