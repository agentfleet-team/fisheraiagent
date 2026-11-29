// Offline stand-ins for the three provider APIs. Each fake is a fetch
// function that applies the checks the real API applies to the request:
// route, method, auth header, and a closed set of body fields with their
// types. A request the real API would answer with 400 gets a 400 here, so a
// wrong shape in the adapter fails a test instead of passing through.
import type { Provider } from '../src/poster/contract.js';

export interface FakeCall {
  provider: Provider;
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface FakeProviderOptions {
  provider: Provider;
  apiKey: string;
  // Texts the model returns, one per call; the last one repeats.
  texts: string[];
  // A fixed HTTP status for every call, with an error body.
  failStatus?: number;
  calls: FakeCall[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function onlyKeys(obj: Record<string, unknown>, allowed: string[]): string | undefined {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) return `Unknown name "${k}"`;
  return undefined;
}

function geminiProblem(url: URL, body: unknown, model: string): string | undefined {
  if (url.origin !== 'https://generativelanguage.googleapis.com') return 'wrong host';
  if (url.pathname !== `/v1beta/models/${model}:generateContent`) return 'wrong path';
  if (!isObject(body)) return 'body is not an object';
  const extra = onlyKeys(body, ['contents', 'systemInstruction', 'generationConfig', 'safetySettings', 'tools']);
  if (extra) return extra;
  if (!Array.isArray(body.contents) || body.contents.length === 0) return 'contents is required';
  for (const c of body.contents) {
    if (!isObject(c) || onlyKeys(c, ['role', 'parts'])) return 'bad contents entry';
    if (c.role !== undefined && c.role !== 'user' && c.role !== 'model') return 'bad role';
    if (!Array.isArray(c.parts) || c.parts.length === 0) return 'parts is required';
    for (const p of c.parts) if (!isObject(p) || typeof p.text !== 'string' || onlyKeys(p, ['text'])) return 'bad part';
  }
  if (body.systemInstruction !== undefined) {
    const s = body.systemInstruction;
    if (!isObject(s) || onlyKeys(s, ['role', 'parts']) || !Array.isArray(s.parts)) return 'bad systemInstruction';
    for (const p of s.parts) if (!isObject(p) || typeof p.text !== 'string') return 'bad systemInstruction part';
  }
  if (body.generationConfig !== undefined) {
    const g = body.generationConfig;
    if (!isObject(g)) return 'bad generationConfig';
    const bad = onlyKeys(g, ['responseMimeType', 'temperature', 'maxOutputTokens', 'topP', 'topK', 'seed']);
    if (bad) return bad;
    if (g.responseMimeType !== undefined && !['text/plain', 'application/json'].includes(String(g.responseMimeType))) {
      return 'bad responseMimeType';
    }
  }
  return undefined;
}

function responsesProblem(url: URL, body: unknown, host: string, model: string, provider: Provider): string | undefined {
  if (url.origin !== host) return 'wrong host';
  if (url.pathname !== '/v1/responses') return 'wrong path';
  if (!isObject(body)) return 'body is not an object';
  const allowed =
    provider === 'openai'
      ? ['model', 'input', 'instructions', 'text', 'store', 'temperature', 'max_output_tokens']
      : ['model', 'input', 'store', 'temperature', 'max_output_tokens', 'text'];
  const extra = onlyKeys(body, allowed);
  if (extra) return `Unknown parameter: ${extra}`;
  if (body.model !== model) return 'unknown model';
  if (body.store !== undefined && typeof body.store !== 'boolean') return 'store must be boolean';
  let jsonText = '';
  if (typeof body.input === 'string') jsonText += body.input;
  else if (Array.isArray(body.input)) {
    if (body.input.length === 0) return 'input is empty';
    for (const m of body.input) {
      if (!isObject(m) || typeof m.content !== 'string') return 'bad input item';
      if (!['user', 'system', 'developer', 'assistant'].includes(String(m.role))) return 'bad role';
      if (onlyKeys(m, ['role', 'content', 'type'])) return 'bad input item field';
      jsonText += m.content;
    }
  } else return 'input is required';
  if (provider === 'openai' && body.instructions !== undefined) {
    if (typeof body.instructions !== 'string') return 'instructions must be a string';
    jsonText += body.instructions;
  }
  if (provider === 'xai' && body.instructions !== undefined) return 'Unknown parameter: instructions';
  if (body.text !== undefined) {
    const text = body.text;
    if (!isObject(text) || onlyKeys(text, ['format', 'verbosity'])) return 'bad text';
    const fmt = text.format;
    if (fmt !== undefined) {
      if (!isObject(fmt) || !['text', 'json_object', 'json_schema'].includes(String(fmt.type))) return 'bad text.format';
      // The real API refuses JSON mode when no message mentions JSON.
      if (fmt.type === 'json_object' && !/json/i.test(jsonText)) return "input must contain the word 'json' for json_object";
    }
  }
  return undefined;
}

export function fakeProviderFetch(options: FakeProviderOptions, model: string): typeof fetch {
  let n = 0;
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    options.calls.push({ provider: options.provider, url: url.href, headers, body: bodyText });
    const reply = (status: number, payload: unknown): Response =>
      new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
    if (init?.method !== 'POST') return reply(405, { error: 'method' });
    if (headers['content-type'] !== 'application/json') return reply(415, { error: 'content-type' });
    // Auth: exactly the header the real API reads, with the member's key.
    const authOk =
      options.provider === 'gemini'
        ? headers['x-goog-api-key'] === options.apiKey && headers.authorization === undefined
        : headers.authorization === `Bearer ${options.apiKey}` && headers['x-goog-api-key'] === undefined;
    if (!authOk) {
      return options.provider === 'gemini'
        ? reply(400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } })
        : reply(401, { error: { message: 'Incorrect API key provided' } });
    }
    if (options.failStatus !== undefined) return reply(options.failStatus, { error: { message: 'boom' } });
    let body: unknown;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return reply(400, { error: { message: 'invalid JSON' } });
    }
    const problem =
      options.provider === 'gemini'
        ? geminiProblem(url, body, model)
        : responsesProblem(
            url,
            body,
            options.provider === 'openai' ? 'https://api.openai.com' : 'https://api.x.ai',
            model,
            options.provider,
          );
    if (problem) return reply(400, { error: { message: problem } });
    const text = options.texts[Math.min(n, options.texts.length - 1)] ?? '';
    n += 1;
    if (options.provider === 'gemini') {
      return reply(200, { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] });
    }
    return reply(200, {
      id: 'resp_fake',
      status: 'completed',
      output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }],
    });
  };
}
