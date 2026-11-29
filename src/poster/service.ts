import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { Auth } from '../auth.js';
import { serveWebAsset } from '../web-static.js';
import {
  KEY_HEADERS,
  parseCopyJobRequest,
  PROVIDERS,
  STAGES,
  MAX_BRAND_TEXT_CHARS,
  MAX_BRIEF_CHARS,
  MAX_COMMENT_CHARS,
  type Provider,
} from './contract.js';
import { errorView, type PosterErrorCode } from './errors.js';
import { CopyJobStore } from './jobs.js';
import { consoleSink, logLine, type PosterLogSink } from './log.js';
import type { CopyModel } from './models.js';

export interface PosterServiceOptions {
  auth: Auth;
  // Lowercase e-mail addresses that may use the tool. Read on every request,
  // so an entry removed from the set stops working at once.
  invited: () => ReadonlySet<string>;
  models: Readonly<Record<Provider, string>>;
  modelFactory: (provider: Provider, apiKey: string) => CopyModel;
  commit?: string;
  logSink?: PosterLogSink;
  webRoot?: string;
}

const MAX_BODY_BYTES = 256 * 1024;
const JOB_PATH = /^\/v1\/copy-jobs\/([^/]+)$/;

// The fixed page an uninvited sign-in gets. It holds no request text.
export const NOT_INVITED_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not invited yet · AgentFleet</title></head><body style="font:16px system-ui;margin:3rem auto;max-width:32rem;padding:0 1rem"><h1>Not invited yet</h1><p>This account is not on the invite list for AgentFleet Poster. Ask AgentFleet to add your e-mail address, then sign in again.</p><p><a href="/">Back</a></p></body></html>';

export function createPosterService(options: PosterServiceOptions): Server {
  const sink = options.logSink ?? consoleSink;
  const jobs = new CopyJobStore({ modelFactory: options.modelFactory, logSink: sink });
  const webRoot = options.webRoot ?? fileURLToPath(new URL('../../web-poster/', import.meta.url));

  const send = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const sendError = (res: ServerResponse, status: number, code: PosterErrorCode): void => {
    send(res, status, { error: errorView(code) });
  };

  const cookieOf = (req: IncomingMessage): string | undefined => {
    const raw = req.headers.cookie;
    return Array.isArray(raw) ? raw.join('; ') : raw;
  };
  const sessionEmail = (req: IncomingMessage): string | undefined =>
    options.auth.sessionEmail(cookieOf(req))?.toLowerCase();

  // The signed-in, invited member's e-mail, or the error response already sent.
  const member = (req: IncomingMessage, res: ServerResponse): string | undefined => {
    const email = sessionEmail(req);
    if (email === undefined) {
      sendError(res, 401, 'unauthorized');
      return undefined;
    }
    if (!options.invited().has(email)) {
      sendError(res, 403, 'not_invited');
      return undefined;
    }
    return email;
  };

  async function handleAuth(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const method = req.method ?? 'GET';
    if (method === 'GET' && path === '/auth/login') {
      const { url, cookie } = await options.auth.loginUrl();
      res.writeHead(302, { location: url, 'set-cookie': cookie });
      res.end();
      return;
    }
    if (method === 'GET' && path === '/auth/callback') {
      const query = new URL(req.url ?? '/', 'http://service.local').searchParams;
      const email = await options.auth.completeLogin(
        { code: query.get('code') ?? undefined, state: query.get('state') ?? undefined },
        cookieOf(req),
      );
      if (email === undefined) {
        sendError(res, 400, 'invalid_request');
        return;
      }
      if (!options.invited().has(email.toLowerCase())) {
        // No session cookie for an uninvited address.
        res.writeHead(403, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'set-cookie': options.auth.loginClearCookie(),
        });
        res.end(NOT_INVITED_HTML);
        return;
      }
      res.writeHead(302, {
        location: '/',
        'set-cookie': [options.auth.sessionCookie(email.toLowerCase()), options.auth.loginClearCookie()],
      });
      res.end();
      return;
    }
    if (path === '/auth/logout' && (method === 'GET' || method === 'POST')) {
      res.writeHead(302, { location: '/', 'set-cookie': options.auth.clearCookie() });
      res.end();
      return;
    }
    if (method === 'GET' && path === '/auth/me') {
      const email = sessionEmail(req);
      const body: { enabled: true; signed_in: boolean; invited: boolean; email?: string } = {
        enabled: true,
        signed_in: email !== undefined,
        invited: email !== undefined && options.invited().has(email),
      };
      if (email !== undefined) body.email = email;
      send(res, 200, body);
      return;
    }
    sendError(res, 404, 'not_found');
  }

  async function submit(req: IncomingMessage, res: ServerResponse, owner: string): Promise<void> {
    // The validate node: no job_id exists yet, so its lines carry none.
    const failValidate = (code: PosterErrorCode, provider?: Provider): void => {
      logLine(sink, 'node_fail', { node: 'validate', code, ...(provider === undefined ? {} : { provider }) });
    };
    logLine(sink, 'node_start', { node: 'validate' });
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch {
      failValidate('invalid_request');
      sendError(res, 400, 'invalid_request');
      return;
    }
    const request = parseCopyJobRequest(body);
    if (request === undefined) {
      failValidate('invalid_request');
      sendError(res, 400, 'invalid_request');
      return;
    }
    // Only the chosen provider's key header may be present: a key for
    // another provider is refused, never forwarded and never ignored.
    let apiKey = '';
    for (const provider of PROVIDERS) {
      const raw = req.headers[KEY_HEADERS[provider]];
      const value = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? '';
      if (provider === request.provider) apiKey = value;
      else if (raw !== undefined) {
        failValidate('invalid_request', request.provider);
        sendError(res, 400, 'invalid_request');
        return;
      }
    }
    if (apiKey === '') {
      failValidate('missing_key', request.provider);
      sendError(res, 400, 'missing_key');
      return;
    }
    logLine(sink, 'node_end', { node: 'validate', provider: request.provider });
    const outcome = jobs.submit(owner, request, apiKey);
    if (outcome.kind === 'too_many_jobs') {
      sendError(res, 429, 'too_many_jobs');
      return;
    }
    send(res, 202, { job_id: outcome.jobId });
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const reqUrl = new URL(req.url ?? '/', 'http://service.local');
    const path = reqUrl.pathname;

    if (method === 'GET' && path === '/healthz') {
      send(res, 200, { status: 'ok' });
      return;
    }
    if (path.startsWith('/auth/')) {
      await handleAuth(req, res, path);
      return;
    }
    if (!path.startsWith('/v1/')) {
      if (
        await serveWebAsset(method, path, res, {
          root: webRoot,
          assetVersion: options.commit ?? 'unknown',
          versioned: reqUrl.searchParams.has('v'),
        })
      )
        return;
      sendError(res, 404, 'not_found');
      return;
    }
    if (method === 'GET' && path === '/v1/config') {
      send(res, 200, {
        stages: STAGES,
        providers: PROVIDERS.map((id) => ({ id, model: options.models[id], key_header: KEY_HEADERS[id] })),
        limits: { max_brief_chars: MAX_BRIEF_CHARS, max_brand_text_chars: MAX_BRAND_TEXT_CHARS, max_comment_chars: MAX_COMMENT_CHARS },
        commit: options.commit ?? 'unknown',
      });
      return;
    }
    const owner = member(req, res);
    if (owner === undefined) return;
    if (method === 'POST' && path === '/v1/copy-jobs') {
      await submit(req, res, owner);
      return;
    }
    const match = JOB_PATH.exec(path);
    if (method === 'GET' && match) {
      let id: string;
      try {
        id = decodeURIComponent(match[1] ?? '');
      } catch {
        sendError(res, 404, 'not_found');
        return;
      }
      const view = jobs.get(owner, id);
      if (view) send(res, 200, view);
      else sendError(res, 404, 'not_found');
      return;
    }
    sendError(res, 404, 'not_found');
  }

  return createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) sendError(res, 500, 'internal_error');
      else res.end();
    });
  });
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('request body is not valid JSON'));
      }
    });
    req.on('error', reject);
  });
}
