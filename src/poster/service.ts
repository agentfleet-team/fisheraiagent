import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { Auth } from '../auth.js';
import type { DiscordApiFactory } from '../discord/deliver.js';
import { callerAuthorized } from '../tenants.js';
import { loadTenantsFile, parseTenantsJson, type Tenant } from './tenants.js';
import { serveWebAsset } from '../web-static.js';
import {
  KEY_HEADERS,
  BRAND_LOCALES,
  INDUSTRY_IDS,
  parseBearerCopyRequest,
  parseBearerImageRequest,
  parseCopyJobRequest,
  parseImageJobRequest,
  PROVIDERS,
  STAGES,
  TEXT_MODES,
  approvedCopyHash,
  sniffMime,
  type BrandProfile,
  type CopyJobRequest,
  type ImageJobRequest,
  MAX_BRAND_TEXT_CHARS,
  MAX_BRIEF_CHARS,
  MAX_COMMENT_CHARS,
  MAX_LOGO_BYTES,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  MAX_PRODUCTS,
  MAX_PRODUCT_CONTENTS,
  MAX_AUDIENCE_SEGMENTS,
  MAX_AUDIENCE_CHARS,
  MAX_COLOURS,
  type Provider,
} from './contract.js';
import { errorView, type PosterErrorCode } from './errors.js';
import { DEFAULT_FORMAT_ID, FORMAT_IDS, FORMATS } from './formats.js';
import { activeTemplates, LEGACY_TEMPLATE_ID, pickerView, PURPOSES, resolveJobLayout, type Template } from './templates.js';
import { ImageJobStore, type ImageDeliveryOpts, type ImageJobView } from './imagejobs.js';
import { createVisionModel, type VisionModel } from './visionmodels.js';
import type { ImageModel } from './imagemodels.js';
import { CopyJobStore } from './jobs.js';
import { consoleSink, logLine, type PosterLogFields, type PosterLogSink } from './log.js';
import { escapedRaw, loadStoredProfile } from './storedprofile.js';
import type { CopyModel } from './models.js';

export interface PosterServiceOptions {
  auth: Auth;
  // Lowercase e-mail addresses that may use the tool. Read on every request,
  // so an entry removed from the set stops working at once.
  invited: () => ReadonlySet<string>;
  models: Readonly<Record<Provider, string>>;
  imageModels: Readonly<Record<Provider, string>>;
  modelFactory: (provider: Provider, apiKey: string) => CopyModel;
  imageModelFactory: (provider: Provider, apiKey: string) => ImageModel;
  // The vision call of the image check node; defaults to the provider's
  // text model (`models`), which reads images.
  visionModelFactory?: (provider: Provider, apiKey: string) => VisionModel;
  commit?: string;
  logSink?: PosterLogSink;
  webRoot?: string;
  tenantsFile?: string;
  tenantsJson?: string;
  discord?: DiscordApiFactory;
  env?: NodeJS.Dict<string>;
  // The clock of both job stores (result expiry); tests inject it.
  now?: () => number;
}

const MAX_BODY_BYTES = 256 * 1024;
// An image job carries the logo and up to MAX_PHOTOS photos as base64: the
// cap is the encoded size of the decoded caps plus the copy payload.
const MAX_IMAGE_BODY_BYTES = 40 * 1024 * 1024;
const JOB_PATH = /^\/v1\/copy-jobs\/([^/]+)$/;
const IMAGE_JOB_PATH = /^\/v1\/image-jobs\/([^/]+)$/;

// The fixed page an uninvited sign-in gets. It holds no request text. Colours
// come only from the site tokens and styles.css; no colour is set here.
export const NOT_INVITED_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark"><title>Not invited yet · AgentFleet</title><link rel="stylesheet" href="/brand/vendor/tokens.css"><link rel="stylesheet" href="/styles.css"></head><body style="font:16px system-ui;margin:3rem auto;max-width:32rem;padding:0 1rem"><h1>Not invited yet</h1><p>This account is not on the invite list for AgentFleet Poster. Ask AgentFleet to add your e-mail address, then sign in again.</p><p><a href="/">Back</a></p></body></html>';

export function createPosterService(options: PosterServiceOptions): Server {
  const sink = options.logSink ?? consoleSink;
  const jobs = new CopyJobStore({ modelFactory: options.modelFactory, logSink: sink, ...(options.now === undefined ? {} : { now: options.now }) });
  const imageJobs = new ImageJobStore({
    modelFactory: options.imageModelFactory,
    visionFactory:
      options.visionModelFactory ??
      ((provider, apiKey) => createVisionModel({ provider, apiKey, model: options.models[provider] })),
    logSink: sink,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const webRoot = options.webRoot ?? fileURLToPath(new URL('../../web-poster/', import.meta.url));
  const hasTenants = options.tenantsFile !== undefined || options.tenantsJson !== undefined;
  const tryTenants = (): Tenant[] => {
    if (!hasTenants) return [];
    try {
      return options.tenantsFile !== undefined
        ? loadTenantsFile(options.tenantsFile)
        : parseTenantsJson(options.tenantsJson ?? '', 'TENANTS_JSON');
    } catch {
      return [];
    }
  };
  const bearerToken = (req: IncomingMessage): string | undefined => {
    const header = req.headers.authorization ?? '';
    return header.startsWith('Bearer ') ? header.slice(7).trim() || undefined : undefined;
  };
  const anyKeyHeader = (req: IncomingMessage): boolean =>
    PROVIDERS.some((p) => req.headers[KEY_HEADERS[p]] !== undefined);
  // The tenants document is parsed on every request, so a tenant profile line
  // is written once per process for each tenant and stored value.
  const loggedOnce = new Set<string>();
  const logOnce = (key: string, event: 'tenant_industry_mapped' | 'tenant_profile_dropped', fields: PosterLogFields): void => {
    if (loggedOnce.has(key)) return;
    loggedOnce.add(key);
    logLine(sink, event, fields);
  };
  const tenantPoster = (tenant: Tenant): BrandProfile | undefined => {
    const block = tenant.poster;
    if (block === undefined || 'invalid' in block) return undefined;
    const loaded = loadStoredProfile(block.brand_profile);
    if (!loaded.ok) {
      const paths = loaded.paths.join(',');
      logOnce(`drop:${tenant.id}:${paths}`, 'tenant_profile_dropped', { tenant: tenant.id, paths });
      return undefined;
    }
    if (loaded.industry?.changed === true) {
      logOnce(`map:${tenant.id}:${JSON.stringify(loaded.industry.raw)}`, 'tenant_industry_mapped', {
        tenant: tenant.id,
        industry: loaded.industry.id,
        raw_industry: escapedRaw(loaded.industry.raw),
      });
    }
    return loaded.profile;
  };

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
      body = await readJsonBody(req, MAX_BODY_BYTES);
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
    const apiKey = keyOf(req, request.provider);
    if (apiKey === undefined) {
      failValidate('invalid_request', request.provider);
      sendError(res, 400, 'invalid_request');
      return;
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

  async function submitBearer(req: IncomingMessage, res: ServerResponse, token: string): Promise<void> {
    const failValidate = (code: PosterErrorCode, provider?: Provider): void => {
      logLine(sink, 'node_fail', { node: 'validate', code, ...(provider === undefined ? {} : { provider }) });
    };
    logLine(sink, 'node_start', { node: 'validate' });
    let body: unknown;
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES);
    } catch {
      failValidate('invalid_request');
      sendError(res, 400, 'invalid_request');
      return;
    }
    const bearer = parseBearerCopyRequest(body);
    if (bearer === undefined) {
      failValidate('invalid_request');
      sendError(res, 400, 'invalid_request');
      return;
    }
    if (anyKeyHeader(req)) {
      failValidate('invalid_request');
      sendError(res, 400, 'invalid_request');
      return;
    }
    const tenant = tryTenants().find((t) => callerAuthorized(t, token));
    const profile = tenant === undefined ? undefined : tenantPoster(tenant);
    if (tenant === undefined || profile === undefined) {
      failValidate('tenant_forbidden');
      sendError(res, 403, 'tenant_forbidden');
      return;
    }
    const env = options.env ?? process.env;
    const apiKey = tenant.gemini_key_env === undefined ? '' : (env[tenant.gemini_key_env] ?? '').trim();
    if (apiKey === '') {
      failValidate('missing_key', 'gemini');
      sendError(res, 400, 'missing_key');
      return;
    }
    const request: CopyJobRequest = {
      brief: bearer.brief,
      brand_text: profile.story ?? '',
      provider: 'gemini',
      brand_profile: profile,
      ...(bearer.purpose === undefined ? {} : { purpose: bearer.purpose }),
    };
    logLine(sink, 'node_end', { node: 'validate', provider: 'gemini' });
    const outcome = jobs.submit(`tenant:${tenant.id}`, request, apiKey, {
      tenant,
      ...(bearer.deliver_to === undefined ? {} : { deliverTo: bearer.deliver_to }),
      ...(options.discord === undefined ? {} : { discord: options.discord }),
    });
    if (outcome.kind === 'too_many_jobs') {
      sendError(res, 429, 'too_many_jobs');
      return;
    }
    send(res, 202, { job_id: outcome.jobId });
  }

  // Bearer POST /v1/image-jobs: the tenant bot names a finished copy job; code
  // picks the version, computes the approved hash and takes the brand data
  // from the tenant profile. The model never decides any of it.
  async function submitBearerImage(req: IncomingMessage, res: ServerResponse, token: string): Promise<void> {
    const failValidate = (code: PosterErrorCode, provider?: Provider): void => {
      logLine(sink, 'node_fail', { node: 'validate', code, ...(provider === undefined ? {} : { provider }) });
    };
    const refuse = (status: number, code: PosterErrorCode): void => {
      failValidate(code);
      sendError(res, status, code);
    };
    logLine(sink, 'node_start', { node: 'validate' });
    let body: unknown;
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES);
    } catch {
      refuse(400, 'invalid_request');
      return;
    }
    const bearer = parseBearerImageRequest(body);
    if (bearer === undefined || anyKeyHeader(req)) {
      refuse(400, 'invalid_request');
      return;
    }
    const tenant = tryTenants().find((t) => callerAuthorized(t, token));
    const profile = tenant === undefined ? undefined : tenantPoster(tenant);
    if (tenant === undefined || profile === undefined) {
      refuse(403, 'tenant_forbidden');
      return;
    }
    const env = options.env ?? process.env;
    const apiKey = tenant.gemini_key_env === undefined ? '' : (env[tenant.gemini_key_env] ?? '').trim();
    if (apiKey === '') {
      failValidate('missing_key', 'gemini');
      sendError(res, 400, 'missing_key');
      return;
    }
    const owner = `tenant:${tenant.id}`;
    const found = jobs.forImage(owner, bearer.copy_job_id);
    if (found.kind === 'missing') {
      refuse(404, 'not_found');
      return;
    }
    if (found.kind === 'not_ready') {
      refuse(409, 'copy_not_ready');
      return;
    }
    if (found.kind === 'failed') {
      refuse(409, 'copy_failed');
      return;
    }
    const version = found.versions[(bearer.version ?? 1) - 1];
    if (version === undefined) {
      refuse(400, 'invalid_request');
      return;
    }
    const copy = {
      headline: version.headline,
      sub: version.sub,
      body: version.body,
      selling_points: version.selling_points,
      cta: version.cta,
    };
    const layout = resolveJobLayout({ template: bearer.template, format: bearer.format }, DEFAULT_FORMAT_ID);
    if (templateHasQr(layout.template) && profile.join_link === undefined) {
      refuse(400, 'join_link_required');
      return;
    }
    const parsed = parseImageJobRequest({
      copy,
      approved_hash: approvedCopyHash(copy),
      brand_text: profile.story ?? '',
      provider: 'gemini',
      brand_profile: profile,
      ...(bearer.template === undefined ? {} : { template: bearer.template }),
      ...(bearer.format === undefined ? {} : { format: bearer.format }),
    });
    if (parsed === undefined) {
      refuse(400, 'invalid_request');
      return;
    }
    admitImage(res, owner, parsed, () => apiKey, {
      tenant,
      ...(bearer.deliver_to === undefined ? {} : { deliverTo: bearer.deliver_to }),
      ...(options.discord === undefined ? {} : { discord: options.discord }),
    });
  }

  // The bearer GET view of an image job: the composed PNG, not the raw
  // picture the cookie page keeps for revisions (it doubles the size).
  function bearerImageView(view: ImageJobView): Omit<ImageJobView, 'result'> & { result?: Omit<NonNullable<ImageJobView['result']>, 'picture'> } {
    if (view.result === undefined) {
      const { result: _none, ...rest } = view;
      return rest;
    }
    const { picture: _picture, ...result } = view.result;
    return { ...view, result };
  }

  // Only the chosen provider's key header may be present: a key for another
  // provider is refused (undefined), never forwarded and never ignored.
  // An empty string means the chosen provider's header was missing.
  function keyOf(req: IncomingMessage, provider: Provider): string | undefined {
    let apiKey = '';
    for (const p of PROVIDERS) {
      const raw = req.headers[KEY_HEADERS[p]];
      const value = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? '';
      if (p === provider) apiKey = value;
      else if (raw !== undefined) return undefined;
    }
    return apiKey;
  }

  async function submitImage(req: IncomingMessage, res: ServerResponse, owner: string): Promise<void> {
    const failValidate = (code: PosterErrorCode, provider?: Provider): void => {
      logLine(sink, 'node_fail', { node: 'validate', code, ...(provider === undefined ? {} : { provider }) });
    };
    logLine(sink, 'node_start', { node: 'validate' });
    let body: unknown;
    try {
      body = await readJsonBody(req, MAX_IMAGE_BODY_BYTES);
    } catch {
      failValidate('invalid_request');
      sendError(res, 400, 'invalid_request');
      return;
    }
    const request = parseImageJobRequest(body);
    if (request === undefined) {
      failValidate('invalid_request');
      sendError(res, 400, 'invalid_request');
      return;
    }
    admitImage(res, owner, request, (recompose) => (recompose ? '' : keyOf(req, request.provider)));
  }

  // The validate node of an image job and its submit, shared by the cookie
  // route and the bearer route. `keyFor` gives the provider key for the job:
  // undefined means the key source was refused, '' means it is missing.
  function admitImage(
    res: ServerResponse,
    owner: string,
    request: ImageJobRequest,
    keyFor: (recompose: boolean) => string | undefined,
    delivery?: ImageDeliveryOpts,
  ): void {
    const failValidate = (code: PosterErrorCode, provider?: Provider): void => {
      logLine(sink, 'node_fail', { node: 'validate', code, ...(provider === undefined ? {} : { provider }) });
    };
    // The approved-copy gate: only the copy the member approved may become a
    // poster. The hash pins it to the canonical Markdown bytes.
    if (approvedCopyHash(request.copy) !== request.approved_hash) {
      failValidate('unapproved_copy', request.provider);
      sendError(res, 400, 'unapproved_copy');
      return;
    }
    // The job's own asset fields win over the profile's: when the request
    // does not name a logo or photos, the brand profile's are the job's.
    const effective = {
      ...request,
      logo: request.logo ?? request.brand_profile?.logo,
      photos: request.photos ?? request.brand_profile?.photos,
    };
    // Assets decode and sniff at the boundary: oversized, undecodable or
    // mime-mismatched bytes are refused before a job exists. The previous
    // version's picture is checked like an upload.
    const assets = [
      ...(effective.logo === undefined ? [] : [effective.logo]),
      ...(effective.qr === undefined ? [] : [effective.qr]),
      ...(effective.photos ?? []),
    ];
    for (const asset of assets) {
      const data = Buffer.from(asset.data, 'base64');
      const cap = asset === effective.logo || asset === effective.qr ? MAX_LOGO_BYTES : MAX_PHOTO_BYTES;
      if (data.length === 0 || data.length > cap || sniffMime(data) !== asset.mime_type) {
        failValidate('invalid_request', request.provider);
        sendError(res, 400, 'invalid_request');
        return;
      }
    }
    const layout = resolveJobLayout(request, DEFAULT_FORMAT_ID);
    // The template must cover the format: a format with no zone set in the
    // template (a landscape canvas, say) has no layout to draw.
    if (layout.template.formats[layout.formatId] === undefined) {
      failValidate('invalid_request', request.provider);
      sendError(res, 400, 'invalid_request');
      return;
    }
    if (request.previous !== undefined) {
      const previousData = Buffer.from(request.previous.picture.data, 'base64');
      if (
        previousData.length === 0 ||
        previousData.length > MAX_PHOTO_BYTES ||
        sniffMime(previousData) !== request.previous.picture.mime_type
      ) {
        failValidate('invalid_request', request.provider);
        sendError(res, 400, 'invalid_request');
        return;
      }
      // A revision keeps the version's own text mode: switching it is a new
      // poster, not a revision.
      if (request.text_mode !== undefined && request.text_mode !== request.previous.text_mode) {
        failValidate('invalid_request', request.provider);
        sendError(res, 400, 'invalid_request');
        return;
      }
      // A picture comment edits the previous picture; a template or format
      // switch draws a new one for the new zones. The two do not combine.
      if (request.comment !== undefined && layout.switched) {
        failValidate('invalid_request', request.provider);
        sendError(res, 400, 'invalid_request');
        return;
      }
      // In model mode the text is drawn into the picture itself, so a
      // recompose can only change the layout; a changed copy needs the
      // model and must go through a picture revision.
      if (
        request.comment === undefined &&
        !layout.switched &&
        request.previous.text_mode === 'model' &&
        request.approved_hash !== request.previous.approved_hash
      ) {
        failValidate('invalid_request', request.provider);
        sendError(res, 400, 'invalid_request');
        return;
      }
    }
    // A recompose makes no model call and needs no key. A template or
    // format switch is a new picture, so it needs the key.
    const recompose = request.previous !== undefined && request.comment === undefined && !layout.switched;
    const apiKey = keyFor(recompose);
    if (apiKey === undefined) {
      failValidate('invalid_request', request.provider);
      sendError(res, 400, 'invalid_request');
      return;
    }
    if (!recompose && apiKey === '') {
      failValidate('missing_key', request.provider);
      sendError(res, 400, 'missing_key');
      return;
    }
    logLine(sink, 'node_end', { node: 'validate', provider: request.provider });
    const outcome = imageJobs.submit(owner, effective, apiKey, delivery);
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
        text_modes: TEXT_MODES,
        formats: FORMAT_IDS.map((id) => {
          const f = FORMATS[id];
          return { id, label: f.label, layout: LEGACY_TEMPLATE_ID, width: f.canvas.width, height: f.canvas.height };
        }),
        purposes: PURPOSES,
        templates: activeTemplates().map(pickerView),
        industries: INDUSTRY_IDS,
        locales: BRAND_LOCALES,
        providers: PROVIDERS.map((id) => ({
          id,
          model: options.models[id],
          image_model: options.imageModels[id],
          key_header: KEY_HEADERS[id],
        })),
        limits: {
          max_brief_chars: MAX_BRIEF_CHARS,
          max_brand_text_chars: MAX_BRAND_TEXT_CHARS,
          max_comment_chars: MAX_COMMENT_CHARS,
          max_logo_bytes: MAX_LOGO_BYTES,
          max_photo_bytes: MAX_PHOTO_BYTES,
          max_photos: MAX_PHOTOS,
          max_products: MAX_PRODUCTS,
          max_product_contents: MAX_PRODUCT_CONTENTS,
          max_audience_segments: MAX_AUDIENCE_SEGMENTS,
          max_audience_chars: MAX_AUDIENCE_CHARS,
          max_colours: MAX_COLOURS,
        },
        commit: options.commit ?? 'unknown',
      });
      return;
    }
    const token = bearerToken(req);
    if (token !== undefined && (method === 'POST' && path === '/v1/copy-jobs')) {
      await submitBearer(req, res, token);
      return;
    }
    if (token !== undefined && method === 'POST' && path === '/v1/image-jobs') {
      await submitBearerImage(req, res, token);
      return;
    }
    const imageMatchEarly = IMAGE_JOB_PATH.exec(path);
    if (token !== undefined && method === 'GET' && imageMatchEarly) {
      if (anyKeyHeader(req)) {
        sendError(res, 400, 'invalid_request');
        return;
      }
      const tenant = tryTenants().find((t) => callerAuthorized(t, token));
      if (tenant === undefined || tenantPoster(tenant) === undefined) {
        sendError(res, 403, 'tenant_forbidden');
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(imageMatchEarly[1] ?? '');
      } catch {
        sendError(res, 404, 'not_found');
        return;
      }
      const view = imageJobs.get(`tenant:${tenant.id}`, id);
      if (view) send(res, 200, bearerImageView(view));
      else sendError(res, 404, 'not_found');
      return;
    }
    const jobMatchEarly = JOB_PATH.exec(path);
    if (token !== undefined && method === 'GET' && jobMatchEarly) {
      if (anyKeyHeader(req)) {
        sendError(res, 400, 'invalid_request');
        return;
      }
      const tenant = tryTenants().find((t) => callerAuthorized(t, token));
      if (tenant === undefined || tenantPoster(tenant) === undefined) {
        sendError(res, 403, 'tenant_forbidden');
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(jobMatchEarly[1] ?? '');
      } catch {
        sendError(res, 404, 'not_found');
        return;
      }
      const view = jobs.get(`tenant:${tenant.id}`, id);
      if (view) send(res, 200, view);
      else sendError(res, 404, 'not_found');
      return;
    }
    const owner = member(req, res);
    if (owner === undefined) return;
    if (method === 'POST' && path === '/v1/copy-jobs') {
      await submit(req, res, owner);
      return;
    }
    if (method === 'POST' && path === '/v1/image-jobs') {
      await submitImage(req, res, owner);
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
    const imageMatch = IMAGE_JOB_PATH.exec(path);
    if (method === 'GET' && imageMatch) {
      let id: string;
      try {
        id = decodeURIComponent(imageMatch[1] ?? '');
      } catch {
        sendError(res, 404, 'not_found');
        return;
      }
      const view = imageJobs.get(owner, id);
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

function templateHasQr(template: Template): boolean {
  return Object.values(template.formats).some((f) => f.zones.some((z) => z.kind === 'qr'));
}

function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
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
