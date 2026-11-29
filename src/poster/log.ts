// One JSON line per event. The fields are a closed set of ids and fixed
// codes; no function here takes free text, a key, a brief or a brand text.

export type PosterLogEvent = 'service_listening' | 'job_submitted' | 'job_done' | 'job_failed' | 'startup_failed';

export interface PosterLogFields {
  job_id?: string;
  provider?: string;
  code?: string;
  port?: number;
}

export type PosterLogSink = (line: string) => void;

export const consoleSink: PosterLogSink = (line) => {
  process.stdout.write(`${line}\n`);
};

const ID_PATTERN = /^[0-9a-f-]{36}$/;

export function logLine(sink: PosterLogSink, event: PosterLogEvent, fields: PosterLogFields = {}): void {
  const safe: Record<string, string | number> = {};
  if (fields.job_id !== undefined && ID_PATTERN.test(fields.job_id)) safe.job_id = fields.job_id;
  if (fields.provider !== undefined && /^(gemini|openai|xai)$/.test(fields.provider)) safe.provider = fields.provider;
  if (fields.code !== undefined && /^[a-z_]{1,40}$/.test(fields.code)) safe.code = fields.code;
  if (fields.port !== undefined) safe.port = fields.port;
  sink(JSON.stringify({ event, ...safe }));
}
