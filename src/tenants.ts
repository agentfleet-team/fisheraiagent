import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isCaptionsPolicy, type CaptionsPolicy } from './captions.js';
import { TranscriptError } from './errors.js';
import {
  parseDriveFolderId,
  parseTenantId,
  type DriveFolderId,
  type TenantId,
} from './ids.js';
import { parseWebdavBaseUrl, parseWebdavFolder, type WebdavBaseUrl } from './webdav.js';

// Where a job came from. Discord origins carry the guild and the configured
// channel (never a thread id); web origins carry an identity string. The
// origin is a claim, not proof: the service trusts a discord claim only when
// the caller presents the credential the resolved tenant names, and a web
// identity is trusted only when it comes from a verified sign-in session —
// the session's email is the authenticated caller for the tenant whose
// web_emails allowlists it. A web identity a request merely asserts never
// reaches resolveTenant.
export type JobOrigin =
  | { kind: 'discord'; guild_id: string; channel_id: string }
  | { kind: 'web'; identity: string };

export type FileExtension = '.txt' | '.md' | '.srt';

// Per-tool folder overrides on a google-drive destination: `digest` names
// the folder tool 2 saves to and `voice` the folder tool 3 saves to. A key
// that is absent falls back to the destination's own folder_id, so a tenant
// without `folders` saves exactly where it did before.
export interface TenantDriveFolders {
  digest?: DriveFolderId;
  voice?: DriveFolderId;
}

// The longest file-name prefix a google-drive destination may set. A prefix
// is prepended to every file name the destination writes
// ("trial-2026-11-28-script.md"), so several tenants can share one folder
// without colliding on a date's names; lookup by name uses the same prefixed
// name, so the no-overwrite rule still holds.
export const MAX_FILE_PREFIX_CHARS = 64;
const FILE_PREFIX_BAD = /[/\\\x00-\x1f]/;

export type TenantDestination =
  | { type: 'none' }
  | {
      type: 'google-drive';
      folder_id: DriveFolderId;
      folders?: TenantDriveFolders;
      file_prefix?: string;
      extension?: FileExtension;
    }
  | {
      type: 'webdav';
      base_url: WebdavBaseUrl;
      path: string;
      username: string;
      password_env: string;
      extension?: FileExtension;
    };

// The credential a caller must present before the service trusts its
// origin claim for this tenant: either the hex SHA-256 of the caller's
// bearer token, or the name of an environment variable that holds the
// token itself. Exactly one of the two fields is set.
export interface TenantCaller {
  token_sha256?: string;
  token_env?: string;
}

// The credential the service posts a job's result into Discord with: a
// dedicated minimal file-deliverer bot token, named by the environment
// variable that holds it — like password_env and gemini_key_env, the file
// names the variable and the value never appears in it.
export interface TenantDiscordDelivery {
  token_env: string;
}

// Per-tenant limits. `max_video_seconds` rejects a job for a video longer
// than the limit (the fixed video_too_long message) as early as the length
// is known: from local metadata or the transcript cache before any Gemini
// call, or from the first model response's DURATION line before further
// calls. `jobs_per_hour` caps accepted submissions in a sliding hour (the
// fixed rate_limited message).
export interface TenantLimits {
  max_video_seconds?: number;
  jobs_per_hour?: number;
}

// The longest fixed framing line a tenant may set, in characters.
export const MAX_DIGEST_LINE_CHARS = 200;

// Fixed spoken framing for a tenant's digest episodes (the digest tool reads
// the same tenants document). `opening_line` replaces the model's own
// greeting — it starts the opening section verbatim — and `closing_line`
// replaces the model's sign-off — it ends the closing section verbatim. Both
// count toward the episode length band; either may be set alone.
export interface TenantDigest {
  opening_line?: string;
  closing_line?: string;
}

// The three routes that take a tenant bearer. A tenant's optional `routes`
// names the ones its caller token opens.
export type TenantRoute = 'messages' | 'x_read' | 'jobs';
export const TENANT_ROUTES: readonly TenantRoute[] = ['messages', 'x_read', 'jobs'];

function isTenantRoute(value: unknown): value is TenantRoute {
  return TENANT_ROUTES.some((name) => name === value);
}

export interface Tenant {
  id: TenantId;
  discord_guild_id?: string;
  discord_channel_ids?: string[];
  web_emails?: string[];
  caller?: TenantCaller;
  // The bearer routes this tenant's caller token opens: "messages" (the text
  // delivery route), "x_read" (the X read route) and "jobs" (the job route).
  // Absent means all three. On a route it does not name, the token counts as
  // a token of no tenant.
  routes?: TenantRoute[];
  // The name of an environment variable holding this tenant's own Gemini
  // key. A request without X-Gemini-Key spends it only when its bearer
  // token passes this tenant's caller check — like the webdav password,
  // the file names the variable and the value never appears in it.
  gemini_key_env?: string;
  // Optional service-side Discord delivery: a job whose verified caller
  // names `deliver_to` gets its result posted into that channel or thread
  // with this bot token — but only when Discord reports the target (or a
  // thread's parent) among this tenant's discord_channel_ids.
  discord_delivery?: TenantDiscordDelivery;
  destination?: TenantDestination;
  limits?: TenantLimits;
  digest?: TenantDigest;
  // How this tenant's jobs treat the caption read (when the service runs
  // one): "manual", the default, takes only a human track in the spoken
  // language; "manual-or-auto" also accepts the speech-recognition track
  // (source captions:auto, zero Gemini calls); "off" skips the read so the
  // job always uses Gemini. Validated at load like every other field — an
  // unknown value fails the document.
  captions?: CaptionsPolicy;
}

// File data is unknown until checked; this narrows fields by name so no
// unchecked `as` stands between the tenants file and the code.
function field(value: object, key: string): unknown {
  return key in value ? Reflect.get(value, key) : undefined;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isFileExtension(value: unknown): value is FileExtension {
  return value === '.txt' || value === '.md' || value === '.srt';
}

function stringList(value: unknown, label: string, path: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new TranscriptError('invalid_config', `${path}: ${label} must be a list of non-empty strings`);
  }
  const out: string[] = [];
  for (const v of value) {
    if (!isNonEmptyString(v)) {
      throw new TranscriptError('invalid_config', `${path}: ${label} must be a list of non-empty strings`);
    }
    out.push(v);
  }
  return out;
}

function parseDestination(value: unknown, path: string): TenantDestination | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) {
    throw new TranscriptError('invalid_config', `${path}: destination must be an object`);
  }
  const type = field(value, 'type');
  if (type === 'none') return { type: 'none' };
  if (type !== 'google-drive' && type !== 'webdav') {
    throw new TranscriptError(
      'invalid_config',
      `${path}: destination.type must be "google-drive", "webdav" or "none"`,
    );
  }
  const rawExtension = field(value, 'extension');
  if (rawExtension !== undefined && !isFileExtension(rawExtension)) {
    throw new TranscriptError(
      'invalid_config',
      `${path}: destination.extension must be .txt, .md or .srt`,
    );
  }
  const extension = isFileExtension(rawExtension) ? rawExtension : undefined;
  if (type === 'webdav') {
    // TLS only: a webdav base URL must be https, with no credential, query
    // or fragment embedded. The password is never in the file — the config
    // names an environment variable and the value is read from it at save
    // time.
    const base_url = parseWebdavBaseUrl(field(value, 'base_url'));
    if (!base_url) {
      throw new TranscriptError(
        'invalid_config',
        `${path}: a webdav destination needs an https:// base_url`,
      );
    }
    const segments = parseWebdavFolder(field(value, 'path'));
    if (!segments) {
      throw new TranscriptError(
        'invalid_config',
        `${path}: a webdav destination needs a folder path under the WebDAV root`,
      );
    }
    const rawUser = field(value, 'username');
    if (!isNonEmptyString(rawUser)) {
      throw new TranscriptError('invalid_config', `${path}: a webdav destination needs a username`);
    }
    const rawPasswordEnv = field(value, 'password_env');
    if (!isNonEmptyString(rawPasswordEnv)) {
      throw new TranscriptError(
        'invalid_config',
        `${path}: a webdav destination needs a password_env env var name`,
      );
    }
    const destination: TenantDestination = {
      type: 'webdav',
      base_url,
      path: `/${segments.join('/')}`,
      username: rawUser.trim(),
      password_env: rawPasswordEnv.trim(),
    };
    if (extension !== undefined) destination.extension = extension;
    return destination;
  }
  const rawFolderId = field(value, 'folder_id');
  if (!isNonEmptyString(rawFolderId)) {
    throw new TranscriptError('invalid_config', `${path}: a google-drive destination needs a folder_id`);
  }
  const folder_id = parseDriveFolderId(rawFolderId.trim());
  if (!folder_id) {
    throw new TranscriptError('invalid_config', `${path}: folder_id is not a Drive folder id`);
  }
  const destination: TenantDestination = { type: 'google-drive', folder_id };
  const folders = parseDriveFolders(field(value, 'folders'), path);
  if (folders !== undefined) destination.folders = folders;
  const rawPrefix = field(value, 'file_prefix');
  if (rawPrefix !== undefined) {
    if (
      !isNonEmptyString(rawPrefix) ||
      [...rawPrefix].length > MAX_FILE_PREFIX_CHARS ||
      FILE_PREFIX_BAD.test(rawPrefix)
    ) {
      throw new TranscriptError(
        'invalid_config',
        `${path}: destination.file_prefix must be a non-empty string of at most ${MAX_FILE_PREFIX_CHARS} characters, without path separators`,
      );
    }
    destination.file_prefix = rawPrefix;
  }
  if (extension !== undefined) destination.extension = extension;
  return destination;
}

function parseDriveFolders(value: unknown, path: string): TenantDriveFolders | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) {
    throw new TranscriptError('invalid_config', `${path}: destination.folders must be an object`);
  }
  const folders: TenantDriveFolders = {};
  const keys: (keyof TenantDriveFolders)[] = ['digest', 'voice'];
  for (const key of keys) {
    const raw = field(value, key);
    if (raw === undefined) continue;
    if (!isNonEmptyString(raw)) {
      throw new TranscriptError(
        'invalid_config',
        `${path}: destination.folders.${key} must be a non-empty folder id`,
      );
    }
    const id = parseDriveFolderId(raw.trim());
    if (!id) {
      throw new TranscriptError('invalid_config', `${path}: destination.folders.${key} is not a Drive folder id`);
    }
    folders[key] = id;
  }
  return folders;
}

function parseCaller(value: unknown, path: string): TenantCaller | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) {
    throw new TranscriptError('invalid_config', `${path}: caller must be an object`);
  }
  const caller: TenantCaller = {};
  const sha = field(value, 'token_sha256');
  if (sha !== undefined) {
    if (typeof sha !== 'string' || !/^[0-9a-f]{64}$/.test(sha)) {
      throw new TranscriptError(
        'invalid_config',
        `${path}: caller.token_sha256 must be the lowercase hex SHA-256 of the caller's bearer token`,
      );
    }
    caller.token_sha256 = sha;
  }
  const env = field(value, 'token_env');
  if (env !== undefined) {
    if (!isNonEmptyString(env)) {
      throw new TranscriptError('invalid_config', `${path}: caller.token_env must be a non-empty env var name`);
    }
    caller.token_env = env.trim();
  }
  if (caller.token_sha256 === undefined && caller.token_env === undefined) {
    throw new TranscriptError('invalid_config', `${path}: caller needs token_sha256 or token_env`);
  }
  return caller;
}

function parseRoutes(value: unknown, path: string): TenantRoute[] | undefined {
  if (value === undefined) return undefined;
  const bad = (): never => {
    throw new TranscriptError(
      'invalid_config',
      `${path}: routes must be a non-empty list of "messages", "x_read" or "jobs", each at most once`,
    );
  };
  if (!Array.isArray(value) || value.length === 0) return bad();
  const routes: TenantRoute[] = [];
  for (const name of value) {
    if (!isTenantRoute(name) || routes.includes(name)) return bad();
    routes.push(name);
  }
  return routes;
}

function parseDiscordDelivery(value: unknown, path: string): TenantDiscordDelivery | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) {
    throw new TranscriptError('invalid_config', `${path}: discord_delivery must be an object`);
  }
  const env = field(value, 'token_env');
  if (!isNonEmptyString(env)) {
    throw new TranscriptError(
      'invalid_config',
      `${path}: discord_delivery needs a token_env env var name`,
    );
  }
  return { token_env: env.trim() };
}

function parseLimits(value: unknown, path: string): TenantLimits | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) {
    throw new TranscriptError('invalid_config', `${path}: limits must be an object`);
  }
  const limits: TenantLimits = {};
  const seconds = field(value, 'max_video_seconds');
  if (seconds !== undefined) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
      throw new TranscriptError('invalid_config', `${path}: limits.max_video_seconds must be a positive number`);
    }
    limits.max_video_seconds = seconds;
  }
  const perHour = field(value, 'jobs_per_hour');
  if (perHour !== undefined) {
    if (typeof perHour !== 'number' || !Number.isInteger(perHour) || perHour <= 0) {
      throw new TranscriptError('invalid_config', `${path}: limits.jobs_per_hour must be a positive integer`);
    }
    limits.jobs_per_hour = perHour;
  }
  return limits;
}

function digestLine(value: unknown, path: string, key: string): string | undefined {
  if (value === undefined) return undefined;
  if (!isNonEmptyString(value) || [...value].length > MAX_DIGEST_LINE_CHARS) {
    throw new TranscriptError(
      'invalid_config',
      `${path}: digest.${key} must be a non-empty string of at most ${MAX_DIGEST_LINE_CHARS} characters`,
    );
  }
  return value;
}

function parseDigest(value: unknown, path: string): TenantDigest | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) {
    throw new TranscriptError('invalid_config', `${path}: digest must be an object`);
  }
  const digest: TenantDigest = {};
  const opening = digestLine(field(value, 'opening_line'), path, 'opening_line');
  if (opening !== undefined) digest.opening_line = opening;
  const closing = digestLine(field(value, 'closing_line'), path, 'closing_line');
  if (closing !== undefined) digest.closing_line = closing;
  return digest;
}

// The tenants file is JSON read fresh on every job submit, so adding a tenant
// is an edit to one file — never a code change or a restart:
// {
//   "tenants": [
//     {
//       "id": "family",
//       "discord_guild_id": "111",
//       "discord_channel_ids": ["222", "333"],
//       "caller": { "token_env": "BOT_SERVICE_TOKEN" },
//       "gemini_key_env": "FAMILY_GEMINI_KEY",
//       "discord_delivery": { "token_env": "FILE_DELIVERER_TOKEN" },
//       "destination": { "type": "google-drive", "folder_id": "0AbC...", "extension": ".md" }
//     },
//     {
//       "id": "nas-room",
//       "discord_guild_id": "111",
//       "caller": { "token_env": "BOT_SERVICE_TOKEN" },
//       "destination": {
//         "type": "webdav",
//         "base_url": "https://nas.example.ts.net",
//         "path": "/transcripts",
//         "username": "transcripts",
//         "password_env": "NAS_WEBDAV_PASSWORD"
//       }
//     }
//   ]
// }
export type TenantParser<T extends Tenant> = (tenant: Tenant, entry: object) => T;

export function loadTenantsFile(path: string): Tenant[];
export function loadTenantsFile<T extends Tenant>(path: string, parseTenant: TenantParser<T>): T[];
export function loadTenantsFile(path: string, parseTenant?: TenantParser<Tenant>): Tenant[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new TranscriptError(
      'invalid_config',
      `cannot read tenants file ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return parseTenantsDocument(parsed, path, parseTenant);
}

// A tenants document may also come inline from an environment variable
// (TENANTS_JSON) — the same JSON, delivered by a secrets manager without a
// mounted file.
export function parseTenantsJson(text: string, source: string): Tenant[];
export function parseTenantsJson<T extends Tenant>(text: string, source: string, parseTenant: TenantParser<T>): T[];
export function parseTenantsJson(text: string, source: string, parseTenant?: TenantParser<Tenant>): Tenant[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new TranscriptError('invalid_config', `${source}: not valid JSON`);
  }
  return parseTenantsDocument(parsed, source, parseTenant);
}

function parseTenantsDocument(parsed: unknown, path: string, parseTenant?: TenantParser<Tenant>): Tenant[] {
  const list = typeof parsed === 'object' && parsed !== null ? field(parsed, 'tenants') : undefined;
  if (!Array.isArray(list)) {
    throw new TranscriptError('invalid_config', `${path}: expected a JSON object with a "tenants" array`);
  }
  return list.map((entry, i) => {
    const path = `tenants[${i}]`;
    if (typeof entry !== 'object' || entry === null) {
      throw new TranscriptError('invalid_config', `${path}: each tenant must be an object`);
    }
    const rawId = field(entry, 'id');
    const id = isNonEmptyString(rawId) ? parseTenantId(rawId.trim()) : undefined;
    if (!id) {
      throw new TranscriptError(
        'invalid_config',
        `${path}: each tenant needs an "id" slug (lowercase letters, digits, - or _)`,
      );
    }
    const tenant: Tenant = { id };
    const guildId = field(entry, 'discord_guild_id');
    if (guildId !== undefined) {
      if (!isNonEmptyString(guildId)) {
        throw new TranscriptError('invalid_config', `${path}: discord_guild_id must be a non-empty string`);
      }
      tenant.discord_guild_id = guildId.trim();
    }
    tenant.discord_channel_ids = stringList(field(entry, 'discord_channel_ids'), 'discord_channel_ids', path);
    const emails = stringList(field(entry, 'web_emails'), 'web_emails', path);
    if (emails !== undefined) tenant.web_emails = emails.map((e) => e.toLowerCase());
    tenant.caller = parseCaller(field(entry, 'caller'), path);
    const routes = parseRoutes(field(entry, 'routes'), path);
    if (routes !== undefined) tenant.routes = routes;
    const keyEnv = field(entry, 'gemini_key_env');
    if (keyEnv !== undefined) {
      if (!isNonEmptyString(keyEnv)) {
        throw new TranscriptError('invalid_config', `${path}: gemini_key_env must be a non-empty env var name`);
      }
      tenant.gemini_key_env = keyEnv.trim();
    }
    tenant.discord_delivery = parseDiscordDelivery(field(entry, 'discord_delivery'), path);
    tenant.destination = parseDestination(field(entry, 'destination'), path);
    tenant.limits = parseLimits(field(entry, 'limits'), path);
    tenant.digest = parseDigest(field(entry, 'digest'), path);
    const captions = field(entry, 'captions');
    if (captions !== undefined) {
      if (!isCaptionsPolicy(captions)) {
        throw new TranscriptError(
          'invalid_config',
          `${path}: captions must be "manual", "manual-or-auto" or "off"`,
        );
      }
      tenant.captions = captions;
    }
    return parseTenant === undefined ? tenant : parseTenant(tenant, entry);
  });
}

// Whether the bearer token a caller presented is the credential the tenant
// entry names. A tenant without a caller credential cannot be claimed.
export function callerAuthorized(tenant: Tenant, presentedToken: string | undefined): boolean {
  const caller = tenant.caller;
  if (!caller || presentedToken === undefined) return false;
  if (caller.token_sha256 !== undefined) {
    const digest = createHash('sha256').update(presentedToken).digest('hex');
    return timingSafeEqual(Buffer.from(digest), Buffer.from(caller.token_sha256));
  }
  if (caller.token_env !== undefined) {
    const expected = (process.env[caller.token_env] ?? '').trim();
    return (
      expected !== '' &&
      expected.length === presentedToken.length &&
      timingSafeEqual(Buffer.from(expected), Buffer.from(presentedToken))
    );
  }
  return false;
}

// The one rule every bearer route shares: the presented token is the
// tenant's credential AND the tenant's `routes` (when it has any) names this
// route. A tenant that does not name the route is, for that route, a tenant
// the token does not belong to. The credential is compared first so the work
// done does not depend on the route list.
export function callerAuthorizedFor(
  tenant: Tenant,
  route: TenantRoute,
  presentedToken: string | undefined,
): boolean {
  const credential = callerAuthorized(tenant, presentedToken);
  return credential && (tenant.routes === undefined || tenant.routes.includes(route));
}

export function tenantExtension(tenant: Tenant): FileExtension {
  const dest = tenant.destination;
  return dest !== undefined && dest.type !== 'none' ? (dest.extension ?? '.txt') : '.txt';
}

// The file-name prefix a google-drive destination prepends, or '' when it
// names none (file names are then exactly what they always were).
export function destinationFilePrefix(destination: TenantDestination): string {
  return destination.type === 'google-drive' ? (destination.file_prefix ?? '') : '';
}

// A channel-scoped entry (guild + channel list) claims only the listed
// channels; a guild-wide entry (guild only) claims every channel that no
// channel-scoped entry took. A web origin resolves only through the
// allowlisted `web_emails` of a tenant — and only the service may build
// such an origin, from a verified sign-in session; a request's own "web"
// claim never reaches this function. First matching entry wins.
export function resolveTenant(tenants: Tenant[], origin: JobOrigin): Tenant | undefined {
  if (origin.kind === 'web') {
    const email = origin.identity.toLowerCase();
    return tenants.find((t) => (t.web_emails ?? []).some((e) => e.toLowerCase() === email));
  }
  const scoped = tenants.find(
    (t) => t.discord_guild_id === origin.guild_id && t.discord_channel_ids?.includes(origin.channel_id),
  );
  if (scoped) return scoped;
  return tenants.find(
    (t) => t.discord_guild_id === origin.guild_id && (t.discord_channel_ids ?? []).length === 0,
  );
}

const HOUR_MS = 60 * 60 * 1000;

// Sliding-window count of accepted submissions per tenant, for the
// jobs_per_hour limit. In-memory only: a restart resets the window, which
// errs toward letting a few extra jobs through rather than blocking work.
export class TenantRateLimiter {
  private readonly hits = new Map<TenantId, number[]>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  // Records one submission and reports whether it is within the limit.
  allow(tenant: TenantId, jobsPerHour: number): boolean {
    const cutoff = this.now() - HOUR_MS;
    const recent = (this.hits.get(tenant) ?? []).filter((t) => t > cutoff);
    if (recent.length >= jobsPerHour) {
      this.hits.set(tenant, recent);
      return false;
    }
    recent.push(this.now());
    this.hits.set(tenant, recent);
    return true;
  }
}
