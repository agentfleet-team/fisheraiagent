# poster (stage 2b)

One input box in, structured copy drafts out; a comment on any version produces the next version, and the member approves one version as the final copy; from the approved copy an image job draws the poster and returns the PNG. A comment on a poster version yields the next version: a text or layout change recomposes with zero model calls, a picture change goes to the image model's edit route; the member picks any version and adopts it as the final PNG. Stage 2b of the poster tool (#141 draft, #142 revise and approve, #130 image, #131 image revisions and adopt; parent fisherivco/allen-ai-os#2066). It serves `poster.agentfleet.team` as its own container from the same image.

The poster tool has no server-side storage. The member's brand text (pasted or loaded from a `.txt` or `.md` file), logo, product photos, API keys, brief and copy versions stay in the browser (`localStorage`) and travel with each job. The job APIs take every input explicitly — a revision sends the previous version and the comment, an image job sends the approved copy and the assets — so a later stage can keep them on the server without changing the contract.

Run it: `npm run build && node dist/poster/server.js`. The API is in `openapi.yaml` next to this file.

## Who may use it

Sign-in is Google OIDC through the same `auth.ts` module the transcript page uses. The sign-in proves an e-mail address; `POSTER_INVITED_EMAILS` (comma, space or newline separated, case-insensitive) says who may use the tool. An uninvited address gets the fixed "Not invited yet" page (HTTP 403) and no session cookie. The list is read on every request, so removing an address stops that member's session at the next API call (`403 not_invited`).

## Copy job API

- `POST /v1/copy-jobs` with `{"brief", "brand_text", "provider"}` returns `202 {"job_id"}`. `provider` is `gemini`, `openai` or `xai`. Unknown fields are refused.
- A revision is the same request plus `"previous"` (the version to revise, a full draft object) and `"comment"` (what to change). The two are a pair; either one alone is `400 invalid_request`. The result is the next version.
- The key travels in the header of the chosen provider: `x-gemini-key`, `x-openai-key` or `x-xai-key`. The service refuses a request that carries the header of any other provider (`400 invalid_request`), so a key never reaches another provider's API.
- `GET /v1/copy-jobs/<id>` returns `status` (`queued|running|done|failed`), `stage` (`empty`, or `copy` when a draft exists), `provider`, and `result` or `error`. A job is visible only to the member who submitted it.
- `GET /v1/config` lists the stages, each provider with its model id and key header, and the input limits.
- The draft is `{headline, sub, body, selling_points[3..6], cta}`. A job `result` adds `strategy` and `prompt_version` beside those five fields (see Copy strategy). Only the five copy fields go on to an image job and into the approval hash.

## Copy strategy

Each draft is built on AIDA: Attention is the headline, Interest the sub, Desire the body and selling points, Action the CTA. It names one or two Life Force 8 drivers (Drew Eric Whitman, *Cashvertising*: 1 survival and enjoyment of life, 2 food and drink, 3 freedom from fear and pain, 4 romance, 5 comfortable living, 6 being superior or winning, 7 care for loved ones, 8 social approval) that the brief and the brand text support. The result carries `strategy` = `{framework: "AIDA", life_forces: [n, ...], rationale}` and the page shows it in one muted line under the version tabs.

- The framework text is one data block, `COPY_STRATEGY_LINES` in `copyprompt.ts`, shared by every tenant. A brand supplies the brief and the brand text only; there is no per-tenant prompt.
- `prompt_version` (`COPY_PROMPT_VERSION`) is recorded in each result. Any edit to the block needs a new id; `test/poster-copy.test.ts` pins the block hash to the id, so a later change can be compared and rolled back.
- A driver sets the angle and never adds a fact. The fact check also scans the `rationale`, so a life-force claim cannot carry a number, link or name the sources lack.
- A revision keeps the strategy: the request carries the previous `strategy`, and the model adds a `strategy` key only when the comment asks to change it. A version made before this field has no strategy; its first revision must get one from the model.
- Regression: three golden briefs with fictional generic brands (`test/fixtures/poster/golden/`) run against the fake provider; each draft must pass the schema, name one or two drivers and end in an action CTA.

## Revisions

A revision is a scoped patch: the model answers `{"changes": {<field>: <new text>, ...}}` naming only the fields the comment asks to change, and the service merges those fields onto the previous version. Every field the patch does not name keeps its previous bytes, so a headline-only comment leaves the rest of the version byte-identical. The fact sources of a revision add the comment and the previous draft to the brief and the brand text: the comment is a member-given fact source, and the previous draft's facts already passed their own check.

The page lists every version; the member picks any version and approves it. Approval is browser-side: it makes no model call and no API call, and the finalized copy is the approved version serialized as Markdown — the same bytes for Copy and for the `.md` download.

## Image jobs

- `POST /v1/image-jobs` with `{"copy", "approved_hash", "brand_text", "provider", "text_mode"?, "format"?, "brief"?, "logo"?, "photos"?, "brand_profile"?, "previous"?, "comment"?}` returns `202 {"job_id"}`.
- `approved_hash` is the sha256 hex of the canonical Markdown of the approved version — the same bytes the `.md` download writes. A `copy` that does not hash to it is `400 unapproved_copy`: the only approval the service can check while approval stays browser-side.
- Assets travel in the body as `{mime_type, data}` base64: one logo (decoded ≤ 1 MB) and up to 6 photos (decoded ≤ 4 MB each), png/jpeg/webp. The validate node decodes each asset and checks the magic bytes against the declared mime; oversized or mismatched bytes are `400 invalid_request` before a job exists. A missing logo or photos never blocks the job — the job result lists the gaps.
- `format` is an id in `formats/poster.json` (default `ig-4x5`). The canvas, logo box, text zone, margins and font sizes live in that one data file; adding a format is a data change only. The picture is cover-cropped to the canvas by code, never regenerated for a format change. `GET /v1/config` lists the formats for the page's picker.
- `text_mode` defaults to `compose`: the model draws a photographic picture only (`src/poster/imageprompt.ts`: the format's ratio and empty text area, the member's product photos as named image inputs, no text in the picture), and code composites the logo top-left and the copy over the lower part. The logo never goes to an image model. `model` sends the copy in the image prompt instead; the compose step then only places the logo.
- `GET /v1/image-jobs/<id>` returns `status`, `stage` (`image` when done), `provider`, and `result` — `{mime_type: "image/png", png` (base64), `picture` (the raw model picture, base64, for the version chain), `format`, `layout`, `width`, `height`, `gaps`} — or `error`. Two jobs per member may run at once; finished results live one hour, only in memory.
- The logo and photos upload in Settings and are held in the browser only.

## Brand profile (#157)

- `brand_profile` is an optional structured object on both job requests — the member's tenant data as fields: `story` (the same text `brand_text` carries), `products` (each `{name, contents[]}`), `audience` segments (`{name, cares?, pain?}`), `colours` (up to 3 `#rrggbb` codes), `logo` and `photos` (a photo may name the product it shows). All fields optional, every object strict; the size caps sit next to the schema in `contract.ts` and ride `/v1/config`.
- On an image job the job's own `logo`/`photos` win; when the job does not name them, the profile's are the job's. `brand_profile` never replaces `brand_text` — a brand-text-only client sends the same bytes it always did.
- In this ticket no engine reads the new fields: the service validates the shape and passes them through to the prompt builders' input. The page's Settings drawer edits them, keeps them in `localStorage` like the other tenant data, and exports or imports the whole profile as one JSON file (the same shape the contract carries).

## Poster revisions and adopt (stage 2b)

- The page holds a version chain like the copy versions: each record is `{picture, copy, approved_hash, format, layout, text_mode, comment, parent}` plus `picture_prompt_version` when the result carried it (which picture prompt drew the picture; a recompose echoes it back). A revision sends `previous` — the whole record — in the job body.
- `previous` alone recomposes: the member edited the copy fields or picked another format, and the compose node re-renders the same picture bytes. Zero model calls, so the request needs no key header. The picture comes back byte-identical (`result.picture` equals what was sent).
- `previous` + `comment` is a picture revision: the comment and the previous picture (first reference) go to the provider's edit route — `images/edits` for OpenAI and xAI, the `interactions` image input for Gemini — and the compose node re-renders on the new picture with the same copy, logo and layout.
- `comment` without `previous` is `invalid_request`. A revision keeps its version's `text_mode`; a different value is `invalid_request`. In `model` mode the text is baked into the picture, so a recompose may only change the format — a changed copy is `invalid_request` there.
- Adopt is browser-side: the member marks one version and the page downloads `poster-v<N>-<format>.png`. No model call, no API call.

## The compose node

`compose.ts` builds one SVG — the picture filling the canvas, the logo in the top-left box with `preserveAspectRatio="xMidYMid meet"` (alpha kept, no frame or border: the outline seen in X1 was inside the fixture logo itself) — and renders it to PNG with `@resvg/resvg-js`, whose prebuilt binary runs on the Linux ARM64 container. Text is set in the bundled OFL Noto Sans TC static instances in `fonts/` (loaded by path, not fontconfig; resvg does not apply a variable font's weight axis, so `fonts/` holds instanced Regular and Bold). A bottom-anchored block scales down as a unit when the copy would overflow the text zone. Any render or decode failure is the fixed `compose_failed` code.

## Nodes

| node | what it does | failure |
|---|---|---|
| validate | parses the body strictly; no model call before it passes | `400 invalid_request`, `400 missing_key` |
| draft | one model call through the provider port for a new draft | the upstream class as a fixed code (`key_rejected`, `quota_exceeded`, `upstream_timeout`, `upstream_rejected`, `model_not_found`) |
| revise | one model call for a revision; the prompt holds the previous version and the comment | same fixed codes as draft |
| check | a draft: parses the JSON draft and finds numbers, links, e-mail addresses and capitalized Latin names the sources do not hold; a revision: parses the `changes` patch, merges it onto the previous version, then the same fact scan | one repair call names the problems; then `bad_model_output` or `invented_fact` |
| picture | one image call through the image provider port; also the `unapproved_copy` and asset sniff checks of an image job's validate | the upstream class as a fixed code |
| compose | renders the picture, logo and (in `compose` mode) the copy to the poster PNG | `compose_failed` |

The check is a floor under the prompt rule "use only facts from the sources". It does not catch an invented plain-word claim. It expects sentence case: a title-cased Latin headline with words absent from the sources is flagged and repaired.

Each node writes one allowlisted log line: `node_start`, then `node_end`, or `node_fail` with the fixed `code` that ends the job. Fields are `node`, `provider`, `attempt` (a repair call is the next attempt) and `job_id` when one exists — validate runs before the job does, so its lines carry none. A failed check that names problems for a repair ends `node_end`; only the check that fails the job ends `node_fail`. No event carries free text, a key, a brief, a comment or brand text.

## Provider port

`models.ts` holds one function per provider behind `CopyModel`. A failure throws a `PosterError` with a fixed code; upstream text never leaves the module. Model ids are configuration (`POSTER_GEMINI_MODEL`, `POSTER_OPENAI_MODEL`, `POSTER_XAI_MODEL`).

| provider | call | official reference |
|---|---|---|
| Gemini | `POST /v1beta/models/{model}:generateContent`, header `x-goog-api-key`, body `systemInstruction`, `contents`, `generationConfig.responseMimeType` | https://ai.google.dev/api/generate-content |
| OpenAI | `POST /v1/responses` (Responses API), `Authorization: Bearer`, body `model`, `instructions`, `input`, `text.format` = `json_object`, `store` = false. JSON mode needs the word JSON in the input; the system prompt has it. | https://platform.openai.com/docs/api-reference/responses/create |
| xAI (Grok) | `POST https://api.x.ai/v1/responses` (OpenAI-compatible Responses API), `Authorization: Bearer`, body `model`, `input` (system and user messages), `store` = false. xAI marks Chat Completions deprecated, so the adapter uses Responses. | https://docs.x.ai/developers/model-capabilities/text/generate-text |

Image provider port (`imagemodels.ts`, `ImageModel`; model ids are `POSTER_GEMINI_IMAGE_MODEL`, `POSTER_OPENAI_IMAGE_MODEL`, `POSTER_XAI_IMAGE_MODEL`):

| provider | call | notes |
|---|---|---|
| Gemini | `POST /v1beta/interactions`, header `x-goog-api-key` + `Api-Revision: 2026-05-20`, body `model`, `input` (text + reference images), `response_format` | Output `mime_type` is `image/jpeg` only — the live endpoint answers `image/png` requests with 400, and the fake does too. The image arrives in a `model_output` step's `image` content. |
| OpenAI | `POST /v1/images/generations`, or `/v1/images/edits` when references exist | `Authorization: Bearer`; references go as `images:[{image_url: data-url}]`; `data[0].b64_json` out. |
| xAI | `POST /v1/images/generations`, or `/v1/images/edits` when references exist | `Authorization: Bearer`; `response_format: "b64_json"`; a `data[0].url` answer is fetched as a fallback. |

Tests run each adapter against its own fake (`test/fakes-poster.ts`). Each fake answers 400 to the shapes the real API refuses: Chat Completions bodies, unknown fields, a wrong role or content type, `instructions` on xAI, JSON mode without the word JSON on OpenAI, `model` in the Gemini body, a wrong host or path, and the wrong auth header. The image fakes apply the same strictness: an `image/png` output request on Gemini, `images` on a generations call, a missing `Api-Revision`, bad sizes/qualities/resolutions, and non-data-URL references are refused.

## Environment

| Variable | Required | Default | What it does |
|---|---|---|---|
| `PORT` | no | `8084` | Listen port. |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI`, `SESSION_SECRET` | yes | none | Google sign-in. Startup fails without them. The redirect URI is `https://poster.agentfleet.team/auth/callback`. |
| `OIDC_ISSUER` | no | `https://accounts.google.com` | Sign-in provider. |
| `POSTER_INVITED_EMAILS` | no | empty | Invited e-mail addresses. Empty means nobody can sign in. |
| `POSTER_GEMINI_MODEL`, `POSTER_OPENAI_MODEL`, `POSTER_XAI_MODEL` | no | see `config.ts` | Model id per provider. |
| `POSTER_GEMINI_IMAGE_MODEL`, `POSTER_OPENAI_IMAGE_MODEL`, `POSTER_XAI_IMAGE_MODEL` | no | see `config.ts` | Image model id per provider. |
| `APP_COMMIT` | no | `unknown` | Build id for asset URLs. |

## Deploy definition

For the dotfiles owner step (the orchestrator runs it after merge; this repository does not deploy):

- Container: the image's `dist/poster/server.js` on port 8084, health check `GET /healthz`.
- Ingress row: `poster.agentfleet.team` to `http://localhost:8084` on the shared tunnel `agentfleet-tools`, with its DNS record.
- Secrets in the task: `OIDC_CLIENT_SECRET`, `SESSION_SECRET`. Plain settings: `OIDC_CLIENT_ID`, `OIDC_REDIRECT_URI`, `POSTER_INVITED_EMAILS`.
- Google console: the OAuth client needs `https://poster.agentfleet.team/auth/callback` as an authorized redirect URI.
- No volume. The tool keeps no files.
