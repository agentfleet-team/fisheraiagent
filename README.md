# fisheraiagent

Open-source AI agent tools by [AgentFleet](https://agentfleet.team/). Self-host them for free, or use them through AgentFleet.

> Status: the YouTube transcript CLI, HTTP job API, web page, Discord bot, optional web sign-in with per-tenant limits, the digest and voice tools, the podcast-night router, and a self-host AWS example work. The hosted AgentFleet service runs the transcript tool, the Discord bot, the digest tool and the voice tool.

## Tools

The directory page is generated from this table (`node tools-site/render.mjs`, folder `tools-site/`). It is not published yet: `tools.agentfleet.team` does not serve it today. Each row needs an https link in the Link column.

| Tool | What it does | Status | Link |
|---|---|---|---|
| YouTube transcript | One YouTube URL in, the full timed transcript out. A manual caption track in the spoken language becomes the transcript with zero Gemini calls; every other video goes to Gemini. Use it from a web page, a Discord bot, or the command line. | CLI + HTTP API + Discord bot + web page ready | [transcripts.agentfleet.team](https://transcripts.agentfleet.team/) |
| Digest | N transcripts and their video metadata in, one episode script out for a named profile (first: `podcast-zh-tw-10min`). Same job API as the transcript tool; code and API in `src/digest/`. A tenant may fix the episode's `opening_line` and `closing_line` in the tenants document. | deployed at [digest.agentfleet.team](https://digest.agentfleet.team/) (bearer token required) | [Digest code](https://github.com/agentfleet-team/fisheraiagent/tree/main/src/digest) |
| Voice | Episode script sections in, one zh-TW MP3 and one time mark per sentence out (Edge TTS), with a duration check. Same job API as the transcript tool; code and API in `src/voice/`. | deployed at [voice.agentfleet.team](https://voice.agentfleet.team/) (bearer token required) | [Voice code](https://github.com/agentfleet-team/fisheraiagent/tree/main/src/voice) |

Router app: [podcast-night](apps/podcast-night/README.md) runs the morning-podcast night across the transcript, digest, and voice tools.

Planning: private (allen-ai-os `docs/agentfleet-poster`).

## Product home

Technical source code, operational templates, and architecture decision records for the morning-podcast tools live in this repository:

| Part | Location | Notes |
|---|---|---|
| Router (`podcast-night`) | [`apps/podcast-night/`](apps/podcast-night/) | Cloudflare Worker cron router across the three tools ([README](apps/podcast-night/README.md)). |
| Transcript tool | [`src/`](src/) | CLI, HTTP job service, Discord bot, MCP server, [`web/`](web/) page, and [`openapi.yaml`](openapi.yaml). |
| Digest tool | [`src/digest/`](src/digest/) | Script generation job API ([README](src/digest/README.md)). |
| Voice tool | [`src/voice/`](src/voice/) | Text-to-speech MP3 and time-mark job API ([README](src/voice/README.md)). |
| Poster tool | [`wwplus/agentfleet`](https://github.com/wwplus/agentfleet) `poster/` (private) | The poster code, page, format and template data, and its tests left this repository (fisherivco/allen-ai-os#2573). Owner step `agentfleet-poster-image` builds the poster image from that repository. |
| Mac caption reader | [`src/caption-reader.ts`](src/caption-reader.ts) | Standalone HTTP caption reader ([`src/caption-reader-service.ts`](src/caption-reader-service.ts)) and remote adapter ([`src/captions-remote.ts`](src/captions-remote.ts)). |
| Architecture decisions (ADRs) | [`docs/adr/`](docs/adr/) | Public technical ADRs, starting with [ADR 0001](docs/adr/0001-captions-first-transcript-source.md). |
| Private technical RFCs and ADRs | allen-ai-os `docs/morning-podcast/rfc/` (RFC-001..004); allen-ai-os `docs/adr/0012-morning-podcast-night-loop.md` and `docs/adr/0013-mac-inbound-channels.md` | Text pointers only. The allen-ai-os repository is private. |
| Tools directory | [`tools-site/`](tools-site/) | Static generator for the tools directory page. |
| AWS deployment | [`deploy/aws/`](deploy/aws/) | ECS Fargate deployment recipe ([README](deploy/aws/README.md)). |

Product planning documents stay in private repositories. The private records are in allen-ai-os `docs/morning-podcast/`, and the product requirement document is PRD fisherivco/allen-ai-os#1878. The resume pointer for product discussions is the cch topic `morning-podcast`.

## Self-host quick start (HTTP service)

One service, many callers: every client sends its own Gemini API key per request (`X-Gemini-Key` header) — or, when its tenant holds one, just its caller credential — and jobs run in the background.

```bash
docker compose up -d          # serves on http://localhost:8080
npm run smoke                 # prints 200 for /healthz and 400 missing_key for a keyless POST
```

Open http://localhost:8080 in a browser for the web page: one box, one button, the transcript below. Open Settings (top right) to add your Gemini API key — it is kept only in your browser's localStorage and is sent to the service, as `X-Gemini-Key`, only when you submit a URL. On Save the page also checks the key once against Gemini directly (`models.get` for the model this service runs, read from `GET /v1/config`; the key travels in the `x-goog-api-key` header to Google, never to this service) and reports whether the key was accepted, rejected, out of quota, or could not be checked.

Submit a job, then poll it:

```bash
curl -X POST http://localhost:8080/v1/jobs \
  -H 'content-type: application/json' \
  -H 'X-Gemini-Key: <your Gemini API key>' \
  -d '{"url": "https://youtu.be/hWe-j78vNpc"}'
# -> 202 {"job_id": "..."}

curl http://localhost:8080/v1/jobs/<job_id>
# -> {"job_id": "...", "status": "queued|running|done|failed",
#     "result"?: {<the same transcript JSON the CLI prints>},
#     "error"?: {"code": "...", "message": "..."}}
```

Gemini results may include optional `gaps: [{start, end}]` in video seconds. A range
without text of at least one quarter of a window is marked in the page, copied
text, downloads, saved files and Discord files. The marker says that no speech
was found or the model gave no answer; it does not claim the range was silent.
After the strict re-ask, each empty full-length window is tried as four clips,
up to ten windows per video. Results with gaps are not cached, so another run
can recover the missing text. Caption results keep their existing format.
Both MCP transcript answers preserve the optional field.

Service environment variables:

| Variable | Required | Default | What it does |
|---|---|---|---|
| `PORT` | no | `8080` | Port the service listens on (also the host port under `docker compose`). |
| `SERVICE_TOKEN` | no | — | When set, every `/v1` request needs `Authorization: Bearer <token>` (401 otherwise). `/healthz` stays open. |
| `GEMINI_MODEL` | no | `gemini-3.8-flash` | Gemini model used for transcription. |
| `MAX_BLOCK_SECONDS` | no | `8` | Maximum length of one transcript block, in seconds. |
| `WINDOW_SECONDS` | no | `120` | Length of one clipped transcription window, in seconds. Each window is a separate Gemini call with start and end offsets, so timestamps re-anchor per window. |
| `MAX_VIDEO_SECONDS` | no | `43200` | Length cap for a video whose tenant sets no `max_video_seconds`, in seconds; a tenant's own limit overrides it. A video known or discovered to be longer fails with `video_too_long`. The default is YouTube's documented 12-hour upload maximum. |
| `CACHE_DIR` | no | `./transcript-cache` | Where transcripts are cached. Under `docker compose` this is the host directory bind-mounted to `/data/cache` in the container. |
| `TENANTS_FILE` | no | — | Path to a JSON file of per-tenant save destinations (below). When unset, jobs still return transcripts; nothing is written to any destination. |
| `TENANTS_JSON` | no | — | The same tenants document inline (from a secrets manager, without a mounted file). `TENANTS_FILE` wins when both are set. |
| `X_READ_FUNCTION` | no | `collectors-x-read` | AWS Lambda function invoked by `POST /v1/x/read`. The service uses the AWS region and credentials already present in its runtime environment; no function name or credential appears in a response or log. |
| `GOOGLE_APPLICATION_CREDENTIALS` | no | — | Path to a Google service-account key JSON, needed only when a tenant uses a `google-drive` destination. |
| `GOOGLE_CREDENTIALS_JSON` | no | — | The same key JSON inline (from a secrets manager). `GOOGLE_APPLICATION_CREDENTIALS` wins when both are set. |
| `GOOGLE_OAUTH_JSON` | no | — | `{"client_id", "client_secret", "refresh_token"}` of a Google user's OAuth grant with the `drive` scope, inline. Files are created as that user, in that user's My Drive. Use it for a consumer gmail.com Drive: a service account has no storage quota and cannot create files there. Ignored when either service-account variable is set. A consent screen left in "Testing" status expires the refresh token after 7 days; set it to "In production". |
| *Digest and voice tools* | no | — | `node dist/digest/server.js` and `node dist/voice/server.js` read the same three `GOOGLE_*` variables above. With one set, a job for a tenant with a `google-drive` destination saves `<date>-script.md` (digest) or `<date>-episode.mp3` and `<date>-marks.json` (voice) to that folder and reports the file ids in `saved`. A file of the same name is reused, never rewritten. With none set, nothing is saved and `saved` is absent. |
| `OIDC_CLIENT_ID` | no | — | OAuth client id for web sign-in (below). |
| `OIDC_CLIENT_SECRET` | no | — | OAuth client secret for web sign-in. |
| `OIDC_REDIRECT_URI` | no | — | This service's callback URL, `https://<host>/auth/callback`. |
| `OIDC_ISSUER` | no | `https://accounts.google.com` | The OpenID provider's issuer. |
| `SESSION_SECRET` | no | — | Any long random string; signs the session cookie. |
| `MAX_CONCURRENT_JOBS_PER_CLIENT` | no | `2` | In-flight jobs one client may hold at once (see "Per-client job limits"). |
| `MAX_JOBS_PER_HOUR_PER_CLIENT` | no | `20` | Accepted job submissions one client may make in a sliding hour. |
| `TRUSTED_PROXY_IPS` | no | `127.0.0.1,::1` | Peers allowed to supply the client IP via `CF-Connecting-IP` — the Cloudflare Tunnel connector's address, as a comma-separated list of IPs or IPv4 CIDRs. `none` disables header trust entirely. |
| `CAPTIONS_READER_URL` | no | — | `https://` base URL of a remote caption-reader tool — the service calls `GET <url>/v1/captions/<videoId>` before any Gemini call (see "Caption read"). Needs `CAPTIONS_READER_TOKEN`; anything but a valid https URL fails startup. |
| `CAPTIONS_READER_TOKEN` | with `CAPTIONS_READER_URL` | — | Bearer token sent on every reader request; never logged. |
| `CAPTIONS_READER_ACCESS_ID` | no | — | Cloudflare Access service-token id, sent as `CF-Access-Client-Id` when the reader's tunnel edge is guarded. Must be set together with `CAPTIONS_READER_ACCESS_SECRET`. |
| `CAPTIONS_READER_ACCESS_SECRET` | no | — | The secret half of the Access service-token pair, sent as `CF-Access-Client-Secret`; never logged. |
| `CAPTIONS_READER_TIMEOUT_MS` | no | `4000` | Total budget for one remote caption read, in milliseconds; past it the job falls back to Gemini. |
| `CAPTIONS_READ` | no | — | `local` runs the caption read in-process instead (see "Caption read"). Ignored when `CAPTIONS_READER_URL` is set; any other value fails startup. |
| `APP_VERSION` | no | `0.0.0-dev` | Build identity reported by `GET /v1/config` and shown in the page footer. The Docker build bakes it in via `--build-arg APP_VERSION` (see "Release checklist"). |
| `APP_COMMIT` | no | `unknown` | Commit the running image was built from, reported next to `APP_VERSION`; baked in via `--build-arg APP_COMMIT`. |

### Per-client job limits (anonymous surface)

When `SERVICE_TOKEN` is unset — the public page — `POST /v1/jobs` limits each client to `MAX_CONCURRENT_JOBS_PER_CLIENT` jobs in flight and `MAX_JOBS_PER_HOUR_PER_CLIENT` accepted submissions in a sliding hour; over either cap the reply is `429` `rate_limited`, which the page shows as a "too many jobs" message. `/healthz` and job polling are never limited.

A client is its source IP: `CF-Connecting-IP` when the request's own peer is listed in `TRUSTED_PROXY_IPS`, its socket address otherwise. Behind a Cloudflare Tunnel the connector (cloudflared) overwrites `CF-Connecting-IP` with the real client IP, so point `TRUSTED_PROXY_IPS` at the connector — the loopback default fits a connector running in the same task or host. A request that did not come through the tunnel can forge the header, so its value is trusted only from those peers; any other caller is counted on the address it connects from. Limits are in-process: a restart resets the counters. When `SERVICE_TOKEN` is set, authenticated callers are trusted infrastructure (the Discord bot, an MCP client) and are not limited.

### Caption read (optional, off by default)

Before any Gemini call the service can read the video's caption tracks: a manual track in the spoken language becomes the transcript with zero Gemini calls, and everything else goes to Gemini exactly as today. Where the read runs is a deployment choice:

- **Remote** — `CAPTIONS_READER_URL` set: the service calls a caption-reader tool over HTTPS with a short timeout. A read that times out, is unreachable, answers a non-200 or returns an unusable body falls back to Gemini, logged once as `captions_read origin=remote kind=unavailable reason=<timeout|unreachable|http|parse>` — the reader can never break a job.
- **Local** — `CAPTIONS_READ=local`: the read runs inside the service. YouTube may refuse datacenter IPs, so this fits self-hosting on a residential connection.
- **Off** — neither set (the default): no caption read and no YouTube call at all.

Each tenant gates the read for its own jobs with the `captions` field (see "Per-tenant destinations"): `"manual"` (the default) is the behavior above, `"manual-or-auto"` also accepts the spoken-language speech-recognition track, and `"off"` skips the read for that tenant's jobs — logged `captions_skipped policy=off`.

### X post text read

`POST /v1/x/read` reads the text of one X post through the AWS Lambda function named by `X_READ_FUNCTION` (default `collectors-x-read`). Send the tenant caller credential as `Authorization: Bearer <token>` and one JSON object whose `link` is an x.com or twitter.com status link or a bare numeric post id:

```bash
curl -X POST http://localhost:8080/v1/x/read \
  -H 'content-type: application/json' \
  -H 'Authorization: Bearer <tenant caller token>' \
  -d '{"link": "https://x.com/acct/status/1003"}'
```

When exactly one configured tenant accepts the bearer credential, that tenant is used and no tenant field is needed. When several tenants share the same credential, add `"tenant": "<tenant id>"`; the id is still only a claim and the bearer token must pass that tenant's caller check. A missing, wrong, unknown or ambiguous credential gets `401 unauthorized` before any function call. A link of another host gets `400 invalid_request` before any function call. Each tenant may make 20 accepted reads in a sliding hour; over that cap the reply is `429 rate_limited` before any function call.

A successful `200` holds the function's typed result: `status`, `route`, `cached`, `cost_usd`, `day_reads`, `day_limit` and `post`. The post holds `id`, `url`, `author`, `created_at`, `title`, `text`, `body_source`, `extent`, `extent_reason`, `metrics` and `links`. Hold the text, author, time, metrics and links needed by the caller; do not expect image, video, media or attachment data — this route is text-only and removes structural media fields at the service boundary.

A function failure keeps the function's typed body (`status` plus `detail`): `bad_link`, `not_found`, `protected`, `rate_limited`, `token_refused`, `network`, `x_error`, `daily_limit`, `read_in_progress` or `internal_error`. A failed invocation, timeout, malformed payload or out-of-contract result instead returns `502` with the fixed `x_read_failed` error; the service makes no retry after any failed call. Neither error shape carries a stack trace, AWS request text or secret text.

### Remote MCP for X posts and transcripts

The service also answers MCP at `POST /mcp` (Streamable HTTP, stateless: no session id, one JSON answer per POST, no CORS headers). A seat adds one connector with the service address plus `/mcp` and the header `Authorization: Bearer <tenant caller token>`. The token is a tenant caller token allowed for `x_read` or `jobs` (see `routes` under "Per-tenant destinations"). It must identify exactly one tenant across these scopes. No token, an unknown token, an ambiguous token or a token without either scope gets `401 unauthorized` with `WWW-Authenticate: Bearer` before the body is read. `GET` and `DELETE` get `405`. A body over 16 KiB or not JSON gets `400 invalid_request`.

For the `x_read` scope the endpoint exposes `read_x_post(link)`. It runs the same steps as the HTTP route and returns the route's JSON object as text: the same 20 reads per tenant and sliding hour (one counter for the route and the tool), the same text-only result, the same fixed codes. A failure is a tool error whose text is the route's error body. The tool refuses a link that is not an x.com or twitter.com status link or a post id, and a link over 512 characters, with `invalid_request` and no read. The caller is always the tenant of the token; an argument named `tenant` or `caller` is ignored. The HTTP route has no link length limit and is unchanged. The local stdio program `fisheraiagent-mcp` is unchanged: it stays a client of `POST /v1/x/read`.

For the `jobs` scope the endpoint also exposes two transcript tools. `tools/list` includes only the tools of the token's scopes; a tenant with no `routes` has all scopes.

1. `submit_transcript({url})` accepts a YouTube URL or video id and returns `{"job_id":"..."}` immediately. It uses the tenant's `gemini_key_env`, the same job store, transcript cache, video length limit and hourly allowance as `POST /v1/jobs`. The per-client limits also apply when `SERVICE_TOKEN` is unset. A missing tenant key gives `missing_key`; an exhausted allowance gives `rate_limited` before any job starts. There is no tenant, key, origin or delivery argument.
2. `get_transcript({job_id, position?})` returns `job_id` and `status` (`queued`, `running`, `done` or `failed`). The position defaults to zero. A failed job carries the existing fixed `error` object and is a tool error. A done job carries `position`, `transcript_json` and `next_position`. Concatenate the `transcript_json` strings in position order, then parse the joined JSON to obtain the full transcript with its timed blocks. Pass `next_position` for each next part until it is `null`. Each part has at most 3,000 UTF-16 units, including a split inside one large block; the escaped MCP response stays below 64 KiB. A position must be a nonnegative safe integer within the transcript; a nonzero position on an unfinished job is `invalid_request`.

Only the tenant that submitted an MCP job can read it through this tool. Another tenant's id, an unknown id and a job submitted through HTTP all give the same `not_found` error. The HTTP polling route keeps its existing behavior. Jobs and their tenant bindings live in memory; after a restart, submit again. Cache reuse avoids model work only when the cache folder survives, which has not been proved for the hosted deployment. The local stdio `get_transcript(url, max_block_seconds?)` is unchanged and has a different input shape.

### Web sign-in (optional, off by default)

When `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI` and
`SESSION_SECRET` are all set, the page gains a **Sign in** link
(`/auth/login`) running the OpenID Connect authorization code flow with
PKCE against `OIDC_ISSUER` (Google by default). `/auth/login` also sets a
short-lived `af_login` cookie — HttpOnly, Secure, SameSite=Lax, HMAC-signed —
binding the pending login's state and PKCE verifier to the browser that
started it; the callback is rejected without it. A completed sign-in leaves
an `af_session` cookie — HttpOnly, Secure, SameSite=Lax, HMAC-signed — that
carries only the verified email. Setting only some of the four variables
fails startup; setting none keeps today's anonymous page, so self-hosters
are unaffected.

A signed-in user's email resolves to a tenant through that tenant's
`web_emails` allowlist — the session is the caller credential, so the job
saves to that tenant's destination and the page shows the link. An email on
no allowlist still gets its transcript plus a fixed "nothing was saved"
note. A signed-in job always lands in the session's own tenant: any tenant
the request itself claims is ignored.

### Per-tenant destinations (Google Drive or NAS)

Each Discord server/channel — and each allowlisted web sign-in — can pick where its transcripts are saved. Adding a tenant is an edit to the tenants file — no code change, no restart (the file is read fresh on every job).

```json
{
  "tenants": [
    {
      "id": "family",
      "discord_guild_id": "111111111111111111",
      "caller": { "token_env": "SERVICE_TOKEN" },
      "gemini_key_env": "FAMILY_GEMINI_KEY",
      "destination": { "type": "google-drive", "folder_id": "0BabcYourFolderId", "extension": ".md" }
    },
    {
      "id": "team-channel",
      "discord_guild_id": "111111111111111111",
      "discord_channel_ids": ["222222222222222222"],
      "caller": { "token_sha256": "<hex sha256 of the caller's bearer token>" },
      "discord_delivery": { "token_env": "FILE_DELIVERER_TOKEN" },
      "captions": "manual-or-auto",
      "destination": { "type": "google-drive", "folder_id": "0CdefAnotherFolderId" }
    },
    {
      "id": "web-users",
      "web_emails": ["alice@example.com", "bob@example.com"],
      "destination": { "type": "google-drive", "folder_id": "0DghiThirdFolderId" },
      "limits": { "max_video_seconds": 3600, "jobs_per_hour": 10 }
    },
    {
      "id": "office-nas",
      "discord_guild_id": "111111111111111111",
      "caller": { "token_env": "SERVICE_TOKEN" },
      "destination": {
        "type": "webdav",
        "base_url": "https://nas.example.ts.net",
        "path": "/transcripts",
        "username": "transcripts",
        "password_env": "NAS_WEBDAV_PASSWORD",
        "extension": ".md"
      }
    }
  ]
}
```

- **Matching.** A job carries its `origin` (the Discord bot sends the guild and configured channel automatically; a signed-in web user's origin is the session's verified email). A tenant `id` is a lowercase slug (`a-z`, `0-9`, `-`, `_`). A tenant with `discord_channel_ids` claims only those channels; a tenant with just `discord_guild_id` claims every channel no channel entry took; a tenant with `web_emails` claims exactly those signed-in emails. First match wins; no match means nothing is saved.
- **Caller credential.** An origin in the request body is a claim, not proof: the service writes only when the caller's bearer token is the credential the resolved tenant names — `token_env` (an environment variable holding the token, for example the Discord bot's `SERVICE_TOKEN`) or `token_sha256` (the token's lowercase hex SHA-256). A claim that resolves to a tenant but fails the check saves nothing and reports the fixed `save_unauthorized` error; a tenant without `caller` cannot be claimed. For web users the verified sign-in session is the credential: a request's own `web` origin never resolves, and a session email matches a tenant only through `web_emails`.
- **Routes.** `routes` is an optional list that says which bearer routes the tenant's caller token opens: `"messages"` (`POST /v1/messages`, the text delivery route), `"x_read"` (`POST /v1/x/read`, the X read route) and `"jobs"` (`POST /v1/jobs`, the job route). Use one or more of the three names, each at most once. The default, with no `routes`, is all three. A tenant with `routes` is a tenant only for the routes it names: on any other route its token counts as the token of no tenant, and the reply (status, fixed code and body) is the one an unknown token gets on that route, with no call to the model, Discord or the X function. For example `"routes": ["x_read"]` gives a caller that can read X posts and nothing else. A `routes` value that is not a list, is empty, holds an unknown name or repeats a name fails the tenants-document load with `invalid_config`. Web sign-in matching (`web_emails`) does not use `routes`.
- **Tenant-held Gemini key.** `gemini_key_env` names an environment variable that holds the tenant's own Gemini key (like `password_env`, the file names the variable — never the key). A `POST /v1/jobs` without `X-Gemini-Key`, from a caller whose bearer token passes that tenant's caller check, is transcribed with the tenant key; requests that send `X-Gemini-Key` are unchanged, and a failed caller check never falls back to the tenant key — it still gets `missing_key` or `save_unauthorized`. Web sign-in callers stay bring-your-own-key: a tenant resolved through `web_emails` never spends its `gemini_key_env`. The key is read per request, held only in memory for that job, and is never logged, stored or returned.
- **Discord delivery.** `discord_delivery.token_env` names an environment variable holding a dedicated file-deliverer bot token — the file names the variable, never the token, and a caller's bot never holds it. A verified caller of such a tenant may add `"deliver_to": "<channel or thread id>"` to `POST /v1/jobs`; after the job the service posts into that target with the deliverer bot: one summary bounded to Discord's 2000-character limit (source URL, language, covered length, the first transcript lines, the Drive link when saved) with the transcript attached in the tenant's destination extension (`.txt` by default), or one short line carrying the fixed error code for a failed job. The target counts only when Discord reports it — or a thread's parent channel — among the tenant's `discord_channel_ids` (in the tenant's guild when `discord_guild_id` is set); anything else is refused and nothing is posted. An unauthenticated `deliver_to`, or one on a tenant without `discord_delivery`, is ignored. The job view's `delivery` reports `sent` with the message id or `failed` with a fixed code (`delivery_refused`, `delivery_failed`, `invalid_config`) — the transcript and the Drive save are unaffected either way. The deliverer speaks only https to `discord.com` and never follows a redirect, so the token can travel nowhere else; it is never logged.
- **Limits.** `limits.jobs_per_hour` caps accepted submissions in a sliding hour (a `429` `rate_limited` reply); `limits.max_video_seconds` rejects longer videos with `video_too_long` — before any Gemini call when the length is already known locally (the transcript cache), otherwise on the first model response, which declares the duration.
- **Captions.** `captions` picks how a job uses the caption read (when the service runs one — see "Caption read"): `"manual"` (the default, same as no field) takes only a human track in the spoken language; `"manual-or-auto"` also accepts the spoken-language speech-recognition track — its `source` is `captions:auto`, and T0 measured that track's text against the same video's human track at bag-of-words F1 0.96–0.97 on the two speech videos probed (0.65 on a music video, where ASR restates lyrics loosely); `"off"` skips the read so the job always uses Gemini. Any other value fails the tenants-document load.
- **Destinations.** `"type": "google-drive"` writes into that `folder_id`; `"type": "webdav"` writes into `path` on a WebDAV server (a NAS); `"type": "none"` saves nothing. `extension` is `.txt` (default), `.md` or `.srt`.
- **Google Drive setup.** Create a service account in Google Cloud, download its key JSON, and set `GOOGLE_APPLICATION_CREDENTIALS` to the file's path. Then share each `folder_id` with the service account's `client_email` (right-click folder → Share → paste the email → Editor). The service account can only reach folders you share with it. Under `docker compose`, bind-mount both files into the container and point the variables at the in-container paths (e.g. `- ./tenants.json:/data/tenants.json:ro` with `TENANTS_FILE=/data/tenants.json`).
- **NAS (WebDAV) setup.** Enable the NAS's HTTPS WebDAV service (Synology: WebDAV Server package; Nextcloud: its WebDAV endpoint) and create a user for this service. `base_url` must be `https://` — plain HTTP is refused at config load. The file holds only `password_env`: the name of an environment variable that carries the password (e.g. `NAS_WEBDAV_PASSWORD`), never the password itself; set that variable where the api process runs (under `docker compose`, add it to the api service's `environment:`).
- **Reaching a home or office NAS from a hosted instance.** Put both machines on a mesh VPN such as [Tailscale](https://tailscale.com/): install Tailscale where the api container runs and on (or beside) the NAS, then use the NAS's tailnet HTTPS name as `base_url` — for example `https://nas.tail1234.ts.net` with Tailscale HTTPS certificates enabled. Never expose the NAS to the public internet: no port forwarding, no public IP listener. If the api runs on the same LAN as the NAS, use its LAN HTTPS address instead.
- **The file.** Name: `<english-slug>_<videoId>_<YYYYMMDD>.<ext>` — a lowercase slug of the video title, the video id and the capture date. Contents: a header with title, channel, source URL and capture date, then the timestamped transcript. On Drive the video id is also stored in `appProperties`; on WebDAV it is the `<videoId>` inside the file name. Either way, saving the same video again — another day, a renamed title — updates the existing file instead of making a duplicate, and two different videos can never overwrite each other even when their names collide.
- **Consumer Google account (gmail.com).** A service account has no storage quota, so it cannot create files in a personal My Drive even when the folder is shared with it as Editor ([Drive API errors](https://developers.google.com/workspace/drive/api/guides/handle-errors)). The service-account setup above fits a Workspace shared drive. For a personal Drive, set `GOOGLE_OAUTH_JSON` to an OAuth client and refresh token of the Drive owner (scope `drive` to write into an existing folder; `drive.file` only reaches files the app created). The folder needs no sharing; the token acts as its owner.
- **Failures.** If the write fails (for example the folder is not shared with the service account, or the NAS rejects the login), the job still completes and returns the transcript, and the Discord reply or web result shows the save failure. The Discord bot replies with the file link (`Saved to Drive:`) or the saved path (`Saved to NAS:`) when the write succeeds.

The callers keep working exactly as before: the Discord reply gains a saved-file line, and the job result the web page reads gains a `saved.url` or `saved.path` field when a verified caller's job saves (plus a `save_error` on failure). See [openapi.yaml](openapi.yaml) for the `origin` and `saved` contract.

Notes:

- **Callers bring their own key, or their tenant holds one.** The service holds no Gemini key of its own except what a tenant's `gemini_key_env` names; each request's `X-Gemini-Key` lives in memory only for that job and is never logged, stored or returned.
- **Jobs are in-process.** The job store is memory only — a service restart loses every job (`GET /v1/jobs/{id}` then returns 404). The transcript cache on disk survives.
- The API is described in [openapi.yaml](openapi.yaml).
- To run it on AWS (ECS Fargate behind an HTTPS load balancer, secrets in Secrets Manager, logs in CloudWatch), see [deploy/aws/](deploy/aws/README.md).

## Self-host the Discord bot

A plain Discord bot (no LLM inside it) as its own process. A user posts a YouTube URL in an enabled channel or thread, the bot forwards only the URL to the HTTP API above, and the transcript comes back in the same channel or thread: a short reply (video, language, length) with the transcript as `.txt` and `.srt` attachments. Each Discord server brings its own Gemini key.

### 1. Create the Discord application

1. In the [Discord Developer Portal](https://discord.com/developers/applications) create an application, then open **Bot** → **Add Bot** and copy the bot token (`DISCORD_TOKEN`).
2. On the same **Bot** page, under **Privileged Gateway Intents**, turn on **Message Content Intent**. (The bot also uses the standard Guilds and Guild Messages intents.)
3. Invite the bot: **OAuth2 → URL Generator**, scopes `bot` + `applications.commands`, bot permissions **View Channel**, **Send Messages**, **Send Messages in Threads**, **Attach Files**, **Add Reactions**, **Read Message History**. Open the generated URL and pick your server. The effective channel and thread permission overwrites where the bot is enabled must allow these too: it needs **Attach Files** to upload the transcripts and **Read Message History** plus **Add Reactions** for the progress reaction.

### 2. Run it

The `bot` compose service runs next to `api` and reaches it at `http://api:8080`:

```bash
export DISCORD_TOKEN=<bot token>
export BOT_ENCRYPTION_KEY=<any secret string>   # encrypts guild keys at rest
export SERVICE_TOKEN=<same token as the api service, if you set one>
docker compose up -d
```

Bot environment variables:

| Variable | Required | Default | What it does |
|---|---|---|---|
| `DISCORD_TOKEN` | yes | — | Bot token from the Developer Portal. |
| `BOT_ENCRYPTION_KEY` | BYOK mode | — | Secret that encrypts every guild's Gemini key at rest (AES-256-GCM). Losing it makes stored keys unreadable. Not needed in tenant mode. |
| `API_BASE_URL` | no | `http://localhost:8080` | Where the bot reaches the HTTP API. Under compose it is `http://api:8080`. |
| `SERVICE_TOKEN` | no | — | Must match the API's `SERVICE_TOKEN` when the API requires one (BYOK mode; tenant mode sends `TENANT_CALLER_TOKEN` instead). |
| `BOT_DATA_FILE` | no | `./bot-data/bot-data.json` | Local JSON file holding per-guild settings (encrypted keys, enabled channels). Under compose it lives in the `bot-data` volume. Not used in tenant mode. |
| `BOT_POLL_INTERVAL_MS` | no | `2000` | How often the bot polls a job (BYOK mode; tenant mode never polls). |
| `BOT_JOB_TIMEOUT_MS` | no | `1800000` | How long the bot waits for a transcript before giving up (BYOK mode). |
| `TENANT_CALLER_TOKEN` | tenant mode | — | Bearer token the bot submits jobs with — the same credential the tenant's `caller` entry names on the service. Setting it (with the two variables below) puts the bot in tenant listener mode. |
| `TENANT_GUILD_ID` | tenant mode | — | The Discord server (snowflake id) the listener answers in. |
| `TENANT_CHANNEL_IDS` | tenant mode | — | Comma-separated channel ids the listener answers in; a thread under a listed channel is covered. |

### Tenant listener mode

When `TENANT_CALLER_TOKEN`, `TENANT_GUILD_ID` and `TENANT_CHANNEL_IDS` are set, the bot is a plain listener for one configured tenant instead of a per-server BYOK bot: no slash commands, no per-guild key and no data file. A message with a YouTube URL in a configured channel — or a thread under one — is forwarded to `POST /v1/jobs` once, with the caller token as the bearer, the Discord `origin` (guild and parent channel) and `deliver_to` set to the message's own channel or thread. The service does everything after — transcription with the tenant key, the save, and posting the result into `deliver_to`; the listener sends no replies and adds no reactions. Slash-command setup below applies to BYOK mode only.

### 3. Set up a server

Slash commands (all replies are ephemeral, only members with **Manage Server** may run them):

| Command | What it does |
|---|---|
| `/transcript set-key key:<key>` | Save this server's Gemini API key (encrypted at rest). |
| `/transcript remove-key` | Delete this server's key. |
| `/transcript enable` | Enable the bot in the channel where you run it (covers its threads). |
| `/transcript disable` | Disable it there. |

Then post a YouTube URL in an enabled channel or thread: the bot adds an hourglass reaction, then replies in the same channel and thread with the transcript attachments. Messages elsewhere, or without a YouTube link, are ignored.

Notes:

- **Guild keys are encrypted at rest** and decrypted only in memory for the duration of one job; they are never logged. The bot sends only the video URL to the service — message text never leaves Discord.
- The API returns no video title, so the reply links the video id to its watch page and reports the covered length.

## Use from any agent (MCP)

Any MCP-capable runtime — Claude Code, Codex, Kiro, Devin, OpenAB bots, and others — can get a transcript with one tool call. The repo ships a stdio MCP server exposing two tools. The first, `get_transcript(url, max_block_seconds?)`, returns the same transcript JSON the CLI prints, or a fixed error code (`{"error": {"code": "...", "message": "..."}}`). Gemini stays the transcription engine behind it; your own Gemini API key is sent per call and is never logged, stored or returned. `max_block_seconds` applies only when the server runs in-process (no `FISHERAIAGENT_URL`).

Build once, then point your agent runtime at the server (`npx fisheraiagent-mcp` when the package is installed; otherwise `node dist/mcp.js`):

```bash
npm ci && npm run build    # the server is dist/mcp.js
node dist/mcp.js           # speaks MCP over stdio
```

Server environment variables:

| Variable | Required | What it does |
|---|---|---|
| `GEMINI_API_KEY` | per call | The caller's Gemini key; a call without it returns `missing_key`. |
| `FISHERAIAGENT_URL` | no | When set, remote mode: the tool submits and polls jobs on that fisheraiagent HTTP service (sending the key as `X-Gemini-Key`) instead of transcribing in-process. |
| `FISHERAIAGENT_TOKEN` | no | Bearer token for a service started with `SERVICE_TOKEN`; for `read_x_post` it is required and is the tenant caller bearer. |
| `GEMINI_MODEL` | no | In-process mode only: Gemini model (default `gemini-3.8-flash`). |
| `MAX_BLOCK_SECONDS` | no | In-process mode only: default max block length; a call's `max_block_seconds` overrides it. |
| `MAX_VIDEO_SECONDS` | no | In-process mode only: video length cap in seconds (default `43200`, YouTube's documented 12-hour upload maximum); a longer video fails with `video_too_long`. Remote mode uses the service's cap. |
| `CACHE_DIR` | no | In-process mode only: transcript cache directory. |

Claude Code:

```bash
claude mcp add fisheraiagent --env GEMINI_API_KEY=<your Gemini API key> -- node /absolute/path/to/dist/mcp.js
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.fisheraiagent]
command = "node"
args = ["/absolute/path/to/dist/mcp.js"]
env = { GEMINI_API_KEY = "<your Gemini API key>" }
```

Any MCP client that takes a JSON server block:

```json
{
  "mcpServers": {
    "fisheraiagent": {
      "command": "node",
      "args": ["/absolute/path/to/dist/mcp.js"],
      "env": { "GEMINI_API_KEY": "<your Gemini API key>" }
    }
  }
}
```

To run the tool against a self-hosted service instead of in-process, add `FISHERAIAGENT_URL` (and `FISHERAIAGENT_TOKEN` when the service sets `SERVICE_TOKEN`) to the `env` block. Under docker compose, the `mcp` service is pre-wired to the `api` service in remote mode — point the client at:

```bash
docker compose run --rm -T mcp
```

### Tool `read_x_post`

`read_x_post(link)` reads the text of one X post. `link` is an x.com or twitter.com status link or a numeric post id; the tool checks only that it is not empty and has at most 512 characters, and the service (`POST /v1/x/read`, see "X post text read") checks the rest. The tool works only in remote mode and needs two environment values: `FISHERAIAGENT_URL` (the service address) and `FISHERAIAGENT_TOKEN` (here the tenant caller bearer; it goes out only in the `Authorization` header of the one request). It makes one attempt with a 60 second limit, no retry and no cache. Text only: no images or videos.

The result is the service's JSON object unchanged (`status`, `route`, `cached`, `cost_usd`, `day_reads`, `day_limit`, `post`). A failure is an error result `{"error": {"code", "message"}}` with one of these fixed codes:

| Code | When |
|---|---|
| `invalid_config` | `FISHERAIAGENT_URL` or `FISHERAIAGENT_TOKEN` is not set; no request is made. |
| `invalid_request` | The link is empty or longer than 512 characters (no request), or the service rejected the request. |
| `unauthorized`, `rate_limited` and the other fixed codes of the service | The service answered with that code. |
| `x_read_failed` plus `status` | The function failed in a typed way. `status` is one of `bad_link`, `not_found`, `protected`, `rate_limited`, `token_refused`, `network`, `x_error`, `daily_limit`, `read_in_progress`, `internal_error`; the service's `detail` text is not passed on. |
| `api_unreachable` | No reply: network error or the time limit. |
| `x_read_failed` | Any other reply: not JSON, another shape, an edge refusal page. |

## Self-host quick start (CLI)

One YouTube URL in, the full timed transcript out as JSON. You bring your own Gemini API key; the video URL goes to Gemini as video input — but only when the video has no manual caption track in the spoken language, which is read directly at zero Gemini cost. Nothing is downloaded or stored but the transcript cache you choose.

```bash
export GEMINI_API_KEY=<your Gemini API key>
docker compose run --rm transcribe https://youtu.be/hWe-j78vNpc
```

The transcript prints to stdout as JSON:

```json
{"video_id": "hWe-j78vNpc", "source_url": "https://www.youtube.com/watch?v=hWe-j78vNpc", "language": "en", "blocks": [{"start": 0, "end": 7.48, "text": "..."}], "source": "gemini"}
```

`source` says how the transcript was made: `captions:manual` (a human caption track in the spoken language, no Gemini calls), `captions:auto` (the speech-recognition track, when the job's tenant sets `captions: "manual-or-auto"`) or `gemini`.

Environment variables:

| Variable | Required | Default | What it does |
|---|---|---|---|
| `GEMINI_API_KEY` | yes | — | Your Gemini API key. |
| `GEMINI_MODEL` | no | `gemini-3.8-flash` | Gemini model used for transcription. |
| `MAX_BLOCK_SECONDS` | no | `8` | Maximum length of one transcript block, in seconds. |
| `WINDOW_SECONDS` | no | `120` | Length of one clipped transcription window, in seconds. Each window is a separate Gemini call with start and end offsets, so timestamps re-anchor per window. |
| `MAX_VIDEO_SECONDS` | no | `43200` | Video length cap, in seconds; a video known or discovered to be longer fails with `video_too_long`. Also the hard bound on transcription windows when nothing else limits the video. The default is YouTube's documented 12-hour upload maximum. |
| `CACHE_DIR` | no | `./transcript-cache` | Where transcripts are cached. Under `docker compose` this is the host directory bind-mounted to `/data/cache` in the container. |

### Captions only (`transcribe captions`)

`transcribe captions <url-or-id> [--accept manual|manual-or-auto] [--receipt <file>]` prints the same transcript JSON built from the video's caption track alone. It never calls Gemini and needs no key (agentfleet-team/fisheraiagent#89). `--accept` defaults to `manual`; `manual-or-auto` also takes the spoken-language speech-recognition track (`source` is `captions:auto`).

| Exit | Meaning |
|---|---|
| `0` | A track was accepted; the transcript JSON is on stdout (`source` is `captions:manual` or `captions:auto`). |
| `3` | No acceptable track: none, or only an auto track under the default `manual`. Nothing on stdout. |
| `1` | The read failed (including a bot wall). One stderr line: `captions_unavailable reason=<blocked\|timeout\|empty\|parse\|http\|unreachable>`. |
| `2` | Usage error. |

`--receipt <file>` writes one JSON object (`video_id`, `kind`, `reason`, `language`, `cue_count`, `blocks_sha256`, `ms`, `method`, `fetched_at` in UTC); a rerun overwrites it. `MAX_BLOCK_SECONDS` applies as for the other commands.

```bash
npm start -- captions dQw4w9WgXcQ --receipt receipt.json
```

Without Docker, on Node 22 or newer:

```bash
npm ci
GEMINI_API_KEY=<your Gemini API key> npm start -- https://youtu.be/hWe-j78vNpc
```

Error codes (stderr, non-zero exit): `invalid_url`, `video_unavailable`, `missing_key`, `key_rejected`, `quota_exceeded`, `upstream_timeout`, `upstream_rejected`, `upstream_media_error`, `model_not_found`, `bad_model_output`.

Develop: `npm test` runs the offline unit tests (no key, no network). `npm run test:web` runs the browser test (`npx playwright-core install chromium` once first). `npm run test:locks` fails when a listed lock test is missing, skipped, or failing, or when `test/locks/registry.json` loses an entry without a `RETIRED.md` line that cites an owner ruling (see [test/locks/README.md](test/locks/README.md)). Every new ticket adds its lock entries in the same pull request, including newly delivered behaviour. A ticket that changes an already accepted behaviour updates those entries in the same pull request. `.github/workflows/ci.yml` runs the unit, web, and lock jobs on every push. A pull request that changes shipped code (`src/`, `web/`, `apps/`, `Dockerfile`, `openapi.yaml`) must add a changelog fragment, a new file `changes/unreleased/<pr-number>.md` (see [changes/README.md](changes/README.md)), unless it carries the `no-changelog` label; the `changelog` CI job enforces it. Fragments, not CHANGELOG.md, keep parallel PRs from conflicting.

## How the YouTube transcript tool works

```text
 Web page (one box)     Discord bot (paste a URL)     CLI / any AI agent
          \                     |                         /
           +--------> one service (self-host or hosted) <-+
                         |
                         | your own Gemini API key (BYOK)
                         v
               Gemini reads the public YouTube URL
                         |
                         v
     transcript back to where you asked  +  saved where you chose
     (same page / same Discord thread)      (Google Drive, NAS, or nowhere)
```

- **Bring your own key.** Each user or Discord server sets their own Gemini API key — or its tenant holds one (`gemini_key_env`) for its verified callers. On the web, the key stays in your browser.
- **Your destination, your config.** Each user or Discord channel chooses where transcripts are saved. Adding a user is configuration, not code.
- **One program.** The same container runs on your own machine (`docker compose up`) or on our hosted instance.

## Caption reader (Mac mini)

A small tool that reads a video's caption tracks and returns them over HTTP, so the cloud service can get captions from a residential IP without a Gemini call (agentfleet-team/fisheraiagent#65, #78). It reuses the caption reader module unchanged and has no tenant, Gemini or Drive code. The cloud calls it through a Cloudflare tunnel; the tunnel, Access and the real token are set up outside this repo.

```text
GET /v1/captions/{videoId}    Authorization: Bearer <CAPTION_READER_TOKEN>
  200  the caption read: {"kind":"manual"|"auto"|"none"|"unavailable", ...}
       (a YouTube-side failure is 200 with kind "unavailable" and a reason)
  400  {"error":"invalid_video_id"}
  401  {"error":"unauthorized"}
  429  {"error":"busy"}          (concurrency cap reached)
GET /healthz                  200 ok
```

| Env | Meaning |
|---|---|
| `CAPTION_READER_TOKEN` | Required. Startup exits non-zero without it. Compared as sha256 digests in constant time; never logged. |
| `CAPTION_READER_MAX_CONCURRENT` | Concurrent reads allowed (default 4). Over the cap returns 429. |
| `CAPTION_READER_RECEIPT_DIR` | Where receipts go (default `./receipts`; `/data/receipts` in compose). |
| `PORT` | Listen port (default 8090). |

Every `/v1/captions` request appends one JSON line to `receipts-YYYY-MM-DD.jsonl`: `ts`, `video_id`, `status`, `kind`, `reason`, `language`, `cue_count`, `cues_sha256`, `ms`, `caller` (first 8 hex characters of the token's sha256, `null` when the token was missing or wrong).

Run it: `npm run build && CAPTION_READER_TOKEN=<token> node dist/caption-reader.js`, or `docker compose --profile caption-reader up -d caption-reader` (same image, entrypoint `node dist/caption-reader.js`, port 8090, receipts in the `CAPTION_READER_RECEIPT_HOST_DIR` volume).

## Limits (from Google)

Gemini reads public or unlisted YouTube videos only, one video per request. See [Gemini video understanding](https://ai.google.dev/gemini-api/docs/video-understanding).

## Release checklist

Releases are semantic-version git tags on `main` (`vMAJOR.MINOR.PATCH`); user-visible changes and migration notes live in [CHANGELOG.md](CHANGELOG.md). Every image records its identity (`APP_VERSION`, `APP_COMMIT`) so the deployed build reports itself at `GET /v1/config` and in the page footer. A sha build reports `git describe --long`, for example `v0.2.0-3-g<sha>`, and the readback of `ownerrun fisheraiagent-aws` prints `version=` and `commits_since_tag=`.

The hosted AgentFleet service deploys through two owner steps, run by the owner on the host in this order. `fisheraiagent-aws` builds and pushes the image; `faiservice` rolls it out. `<sha>` is a full commit sha on `main`.

1. Open a changelog PR: run `node scripts/release-changelog.mjs --version X.Y.Z --dry-run` to preview, then without `--dry-run` to fold the `changes/unreleased/` fragments into `## [X.Y.Z] - YYYY-MM-DD` and delete them. Check that every user-visible commit since the last tag has a line, and merge it to `main`.
2. On `main`: `npm ci && npm run build && npm test && npm run test:web && npm run typecheck` all green.
3. Live check of the sha: `ownerrun fisheraiagent-aws <sha>`, then `ownerrun faiservice <sha>`. Run the live acceptance gate (the 9-run D2 oracle) against the service.
4. Tag the accepted commit: `git tag -a vX.Y.Z -m "vX.Y.Z" <sha>` and `git push origin vX.Y.Z`.
5. Release: `ownerrun fisheraiagent-aws vX.Y.Z`, then `ownerrun faiservice vX.Y.Z`. The commit already has a sha image, so the step rebuilds the same commit with `APP_VERSION=vX.Y.Z` and pushes only the version tag.
6. Readback: `GET /v1/config` on the site reports `"version": "vX.Y.Z"`, and the page footer shows it.
7. Rollback: run `ownerrun faiservice <previous vX.Y.Z>`.

A self-hoster builds the image with the version and commit baked in, and deploys it by their own means ([deploy/aws](deploy/aws/README.md) is one example):

```bash
docker build \
  --build-arg APP_VERSION=vX.Y.Z --build-arg APP_COMMIT=<full sha> \
  -t <ecr-repo>:vX.Y.Z -t <ecr-repo>:<full sha> .
```

Without `--build-arg APP_VERSION` the image reports `0.0.0-dev`.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

---

**中文簡介**：AgentFleet 開源的 AI agent 工具。第一個工具：貼上 YouTube 網址，拿回完整逐字稿（有沒有字幕都可以）；可從網頁、Discord bot 或指令列使用，每位使用者用自己的 Gemini key、自己決定存放位置。可免費自架，也可使用 AgentFleet 代管服務。
