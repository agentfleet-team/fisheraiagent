# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/). Releases are `vMAJOR.MINOR.PATCH`
git tags on `main`.

## [Unreleased]

### Added

- Poster brand setup that grows (agentfleet-team/fisheraiagent#160): a member
  adds products, photos with a product link and a description, audience
  segments or colours on any day, and every save makes the next numbered
  brand-profile version; older versions are never edited and stay readable.
  New photos join the saved ones instead of replacing them. Both job
  requests take an optional `brand_profile_version`, and the job view echoes
  it, so every copy and image job records the version it used; a job with an
  empty profile names none and is never blocked. The Settings drawer opens
  with "What we know about your brand": counts and items per field, the
  photo grid with descriptions, the dated version history and at most one
  next-addition hint (a product named in recent briefs that has no photo).
  The history stays in the browser, each image stored once, in the shape the
  server store will use.

- Poster template library, foundation (agentfleet-team/fisheraiagent#136):
  a poster template is one versioned JSON file in `templates/`, shared by
  every tenant and read by both engines; adding one is a data change only.
  A record holds, per format (`ig-4x5`, `story-9x16`, new `square-1x1`),
  the zones as canvas fractions (picture box, logo, text, image), the
  backing panels, per-zone `max_chars` and `min_pt`; the variables it
  reads; the picture instruction (subject, frame share, position, empty
  area); required and optional fields and `copy_shape`. The loader refuses
  a template whose text overlaps the picture box. The picture prompt and
  compose read the template, so text never lands on the product and copy
  that does not fit is cut and listed in the result's `flags`; a variable
  with no data keeps its zone reserved and appears in `gaps`. The old
  formats file keeps only the canvas; its layout became the template
  `full-bleed-bottom-band` (the default; the body paragraph is no longer
  drawn, as the band has no room for it), and `hero-top-band` is new. The
  job request and version record gain `template`; a template or format
  switch draws a new picture instead of cropping the old one, so it needs
  the provider key. `GET /v1/config` lists `templates` and `purposes`; the
  page gains a template picker (filter by purpose and category, one
  thumbnail per template). Round 2: a field the template lists as optional
  (for example `sub`) may be absent or empty in an image job and leaves its
  zone blank with one gap; headline width uses conservative per-letter
  widths so wide Latin letters stay inside the box; the 1.2 logo box no
  longer overlaps the product area.

- Poster picture: no text or marks on objects (agentfleet-team/fisheraiagent#168):
  the picture prompt now names the risk (no letters, numbers, stamps,
  embossing, engraving, labels or brand marks on any object, food and
  packaging included; picture prompt version `photo-2`), and the #159
  check also reports any visible text or mark as a mismatch, so the one
  self-correction asks the model to remove it. Text and logo still come
  from code only.

- Poster brand profile (agentfleet-team/fisheraiagent#157): both job
  contracts gain an optional, strict `brand_profile` — the member's tenant
  data as structured fields (`story`, `products` with `contents`,
  `audience` segments with `cares`/`pain`, up to three `#rrggbb`
  `colours`, `logo` and `photos`, a photo optionally naming the product it
  shows). Every field is optional and no engine reads them yet: the
  service validates shape and size and passes the object through to the
  prompt builders' input, so a `brand_text`-only client is unchanged. On
  an image job the profile's `logo`/`photos` are the job's when the job
  does not name its own; the job's own fields win. The new caps ride
  `/v1/config`. The Settings drawer edits the fields, keeps them in
  `localStorage`, links each photo to a product, and exports or imports
  the whole profile as one JSON file in the contract shape. The stored
  image version record also keeps `picture_prompt_version`, and a
  recompose echoes it back.

- Poster compose readability (agentfleet-team/fisheraiagent#153): the text
  sits on a dark backing drawn from the format's `backing` data, so copy
  reads on any picture (WCAG AA large-text contrast, checked on a bright
  busy picture). A number or Latin word no longer ends a CJK line early,
  closing punctuation stays off the line start, and the format data sets
  the logo box and whether the body paragraph shows (`show_body`).

- Poster copy strategy (agentfleet-team/fisheraiagent#150): each draft and
  revision is written on AIDA and one or two Life Force 8 drivers, and the
  job result gains `strategy` (`framework`, `life_forces`, `rationale`) and
  `prompt_version`. The framework text is one versioned prompt block shared
  by every tenant. The fact check also scans the rationale, so a driver
  never adds a fact. A revision request may carry the previous `strategy`
  (additive); the page shows the strategy in one muted line under the
  version tabs. A golden-brief suite of three fictional brands guards the
  copy against the fake provider.

- Poster tool, stage 2b (agentfleet-team/fisheraiagent#131): a poster
  version can be revised any number of times and the member adopts any
  version as the final PNG. An image job's result gains `picture` (the raw
  model picture, base64), `format` and `layout`, so the page keeps a
  version chain in the browser and sends `previous` — the whole record —
  back on a revision. `previous` alone recomposes (edited copy or a new
  format, zero model calls, no key header needed, picture bytes
  identical); `previous` + `comment` sends the previous picture first on
  the provider's edit route and recomposes on the new picture. Adopting a
  version is browser-side — a `poster-v<N>-<format>.png` download, no
  call. The canvas, logo box, text zone, margins and font sizes moved out
  of code into `formats/poster.json` (`ig-4x5` 1080x1350 and `story-9x16`
  1080x1920; adding a format is a data change), and the picture is
  cover-cropped to the canvas, never regenerated for a format change.
  `GET /v1/config` lists the formats; `comment` without `previous`, a
  `text_mode` switch on a revision and a changed copy on a `model`-mode
  recompose are `invalid_request`.

- Poster tool, stage 2a (agentfleet-team/fisheraiagent#130): from the
  approved copy, `POST /v1/image-jobs` draws the poster and returns the PNG.
  The member uploads the logo and product photos in Settings (held in the
  browser, sent with the job), picks a text mode and downloads the poster.
  `text_mode: "compose"` (default) sends a text-free picture prompt and code
  composites the logo top-left and the copy over the lower part with resvg
  and the bundled OFL Noto Sans TC; `"model"` sends the copy in the prompt
  and the model draws the text. The logo is placed with its alpha and no
  frame. Missing assets never block the job — the result lists the gaps.
  The `approved_hash` (sha256 of the approved Markdown) pins the image job
  to the copy the member approved; anything else is `unapproved_copy`. No
  new server storage: assets and the PNG live only in the job.

- Poster picture pairing and self-check (agentfleet-team/fisheraiagent#159):
  an image job's photo that links to a brand-profile product with a contents
  description reaches the image model with the fixed role line "Reference N
  is <product>. It contains exactly: <items>. Show only these items, in
  these proportions; add nothing else." A new `check` node sends the
  generated picture and those descriptions to a vision call on the member's
  provider (its text model, new `visionmodels.ts` adapter) and reads
  `{product, missing, extra, count_issues}` per product. Code regenerates
  once with the mismatch named when any list is non-empty, then judges the
  corrected picture only to report what remains; a job makes at most one
  correction, and a failed check or correction never blocks. The result and
  the version record gain an optional `check`; the page shows a remaining
  mismatch as one line under the poster. Check log events carry node,
  attempt and a mismatch count only.

### Fixed

- Poster page test (agentfleet-team/fisheraiagent#163): the stage-layout test
  read element positions while the stage glide (FLIP, 320 ms) and the
  section-in animation were still running, so the order check could see the
  poster between `result` and `final`. Every layout measurement now waits
  until `document.getAnimations()` is empty. The web tests write screenshots to
  the git-ignored `test/web/out/`; the eleven tracked `poster-*` and two
  `page-*` screenshots are removed, so `npm run test:web` leaves `git status`
  clean.

### Changed

- Poster pictures look like photographs (agentfleet-team/fisheraiagent#152).
  The picture prompts moved from `src/poster/prompt.ts` to
  `src/poster/imageprompt.ts` and no longer ask for a flat or minimal
  design: they ask for editorial product photography, the light stated as
  direction, quality and surface effect, the product's frame share, and an
  empty text area taken from the format. The logo is never sent to an image
  model in any mode or job kind (code places it). Each product photo is an
  image input, and the prompt names it as the only source of the product's
  shape, colour, portion and arrangement. The provider request asks for the
  format's ratio instead of 2:3: Gemini by ratio, OpenAI by size
  (`1024x1280` or `1152x2048`), xAI by `3:4` or `9:16` (it has no 4:5). A
  picture revision says "change only <comment>" and keeps the subject,
  product, framing and text area. Each image version and the picture node
  log carry `picture_prompt_version`. `formats/poster.json` gains a
  `picture` block (`aspect`, `text_area`) per format.
- Poster page UI zone T1 (agentfleet-team/fisheraiagent#151): the page
  layout follows the workflow stage (`data-stage` on `<main>`). Empty
  centres the input box, Google-home style; copy lifts the input and fills
  the versions and the selected draft below; image and adopted move the
  input below the poster under review, and adopted gives that poster the
  final coral edge. Stage changes glide the surviving sections (FLIP) and
  new sections rise once; `prefers-reduced-motion` skips all motion. The
  shell now paints with the HTML — the brief input is visible before
  `/v1/config` resolves — and every input (text, password, textarea,
  select, file) shares one control style.
- Poster copy engine (agentfleet-team/fisheraiagent#155): the engine acts
  as a marketing master and social-media expert. A copy request may carry
  `purpose` (`conversion` → 4Ps, `social` → BAB, `brand` → AIDA); absent,
  it is assumed. A job result is now `{versions, assumptions, questions,
  prompt_version}`: three strategy-differentiated versions for a fresh
  draft (one for a revision), each version carrying `angle` — a
  plain-language label for the approach — and `feeling`, one phrase for
  the want it leans on. Framework names, Life Force codes and rubric terms
  never reach a member-visible string (the check refuses them); the frame
  and drivers stay in the record and the `job_done` log line. The
  `assumptions` line marks purpose, audience and platform given or
  assumed, and at most three numbered questions ask only about assumed
  fields. A revision comment of numbered answers or literal
  "field: text" replacements is applied verbatim by code — replacements
  alone make no model call — and a legacy `strategy` field on the request
  is accepted and ignored. The page renders each version as a card with
  its label and Copy/Revise/Approve actions. The #150 `strategy` field in
  the result is superseded.

## [0.2.0] - 2026-11-30

### Added

- Poster tool, stage 1a (`dist/poster/server.js`, port 8084, `web-poster/`): an
  invite-only page with one input box. A brief and the member's brand text in,
  one structured copy draft out, through Gemini, OpenAI or xAI with the
  member's own key (agentfleet-team/fisheraiagent#141). The brand text and keys
  stay in the browser; the service stores neither. The draft check refuses
  numbers, links and names that the brief and brand text do not hold.
- Poster tool, stage 1b (agentfleet-team/fisheraiagent#142): a comment on a
  copy version produces the next version. `POST /v1/copy-jobs` accepts
  `previous` + `comment`; the model answers `{"changes": {...}}` naming only
  the fields to change and the service merges the patch onto the previous
  version, so unnamed fields keep their bytes. The page lists every version
  (kept in the browser), the member picks any one and approves it; approval
  makes no model call and the final copy downloads as `.md` or copies to the
  clipboard.
- Digest tool (`dist/digest/server.js`, port 8081): N transcripts and their
  video metadata in, one episode script out for a named profile, over the
  same job API as the transcript tool. First profile `podcast-zh-tw-10min`
  with a length band of 2,400-2,850 characters, up to two repair calls, a
  concrete length target with a per-section budget, and a fit step that cuts
  an overlong draft by whole sentences (agentfleet-team/fisheraiagent#83,
  PR #88; band PRs #95, #105; budget and fit PRs #111, #113). It is deployed at https://digest.agentfleet.team.
- Voice tool (`dist/voice/server.js`, port 8082): episode script sections in,
  one zh-TW MP3 and one time mark per sentence out (Edge TTS), with a duration
  check, over the same job API (agentfleet-team/fisheraiagent#84, PR #94;
  render spike PR #82). It is deployed at https://voice.agentfleet.team.
- Podcast-night router (`apps/podcast-night`, a Cloudflare Worker cron):
  runs the morning-podcast night across the transcript, digest and voice
  tools. It mints narrow GitHub App tokens for its repository access
  (agentfleet-team/fisheraiagent#97, PR #101; tokens PR #115,
  fisherivco/allen-ai-os#1974).
- A tenant may fix an episode's `opening_line` and `closing_line` in its
  `digest` block (each at most 200 characters)
  (agentfleet-team/fisheraiagent#106, PR #109).
- `EpisodeRequest` and `VoiceRequest` take an optional `tenant` slug. A
  named tenant resolves only when the bearer also passes that tenant's
  caller check; an unknown or unauthorized id is `403 tenant_forbidden`.
  A `google-drive` destination may carry `folders.digest` and
  `folders.voice` (agentfleet-team/fisheraiagent#112, PR #114).
- Per-tenant captions policy `captions`: `manual`, `manual-or-auto` or
  `off`; an unknown value fails the config load. `manual-or-auto` accepts an
  auto track with zero Gemini calls (agentfleet-team/fisheraiagent#69,
  PR #93).
- The digest and voice servers save to the tenant's Google Drive folder when a
  `GOOGLE_*` credential is set: `<date>-script.md` (digest) or
  `<date>-episode.mp3` and `<date>-marks.json` (voice), reported in `saved`
  (agentfleet-team/fisheraiagent#99, PR #100).
- `GOOGLE_OAUTH_JSON`: a Google user's OAuth refresh-token credential for a
  consumer My Drive, where a service account has no storage quota
  (fisherivco/allen-ai-os#1507, PR #56).
- The tools directory page generator (`node tools-site/render.mjs`) builds
  the page from the README Tools table (agentfleet-team/fisheraiagent#85,
  PR #91). The page is not published yet.
- Markdown transcripts: a Drive save and a Discord delivery render the
  transcript as Markdown, and the file extension follows the tenant setting
  (fisherivco/allen-ai-os#1529, PR #57).

- `transcribe captions <url-or-id> [--accept manual|manual-or-auto]
  [--receipt <file>]` prints a Transcript from the caption track alone, with
  no Gemini call and no key. Exit 0 found, 3 no acceptable track, 1 read
  failed (`captions_unavailable reason=<r>` on stderr). See README "Captions
  only" (agentfleet-team/fisheraiagent#89, PR #90).
- Caption reader tool (`dist/caption-reader.js`, compose service
  `caption-reader`, profile `caption-reader`): the caption reader behind
  `GET /v1/captions/{videoId}` with a bearer token, a concurrency cap and
  one JSONL receipt per request, for the Mac mini. See README "Caption
  reader (Mac mini)" (agentfleet-team/fisheraiagent#78, PR #86).
- The caption read can run remotely: `CAPTIONS_READER_URL` (https only,
  with `CAPTIONS_READER_TOKEN` as the bearer credential) points the
  service at a caption-reader tool over HTTP — on the hosted instance,
  the reader running on the Mac mini behind its own Cloudflare tunnel —
  with an optional `CAPTIONS_READER_ACCESS_ID` /
  `CAPTIONS_READER_ACCESS_SECRET` Cloudflare Access service-token pair
  and a `CAPTIONS_READER_TIMEOUT_MS` budget (default 4000).
  `CAPTIONS_READ=local` keeps the in-process read for self-hosters; with
  neither set the read is off and the service makes no YouTube call at
  all — the new default, replacing the always-local reader wired in #68.
  A remote read that times out, is unreachable, refuses or answers badly
  falls back to Gemini with the mapped reason; the adapter never throws,
  never retries and never logs a credential. `captions_read` gains
  `origin=remote|local` (agentfleet-team/fisheraiagent#80, PR #87).
- Transcription reads the video's caption tracks before any Gemini call:
  a manual track in the spoken language becomes the timed transcript with
  zero Gemini calls (InnerTube `player` with the ANDROID client, plain
  fetch, no new dependency — the method T0 proved in
  agentfleet-team/fisheraiagent#66). Auto-only videos, videos with no
  usable track and every failed read go to Gemini exactly as before.
  `Transcript` gains `source` (`captions:manual` or `gemini`;
  `captions:auto` arrives with the tenant captions setting), the cache
  format version is bumped once and caption results are never cached. The
  CLI, the HTTP service and the MCP server all wire the reader; each job
  logs `captions_read` and `source_chosen`
  (agentfleet-team/fisheraiagent#68, PR #76).
- The Discord bot gains a tenant listener mode: when `TENANT_CALLER_TOKEN`,
  `TENANT_GUILD_ID` and `TENANT_CHANNEL_IDS` are set, the bot takes its
  enabled channels from configuration — no slash commands, no per-guild key,
  no data file — and forwards a posted YouTube URL to `POST /v1/jobs` once,
  with the caller token as the bearer, the Discord `origin` (guild and
  parent channel) and `deliver_to` (the message's channel or thread). The
  service owns the transcript, the save and the delivery; the listener
  sends no replies and adds no reactions. BYOK mode is unchanged
  (fisherivco/allen-ai-os#1539, PR #60).
- A tenant may hold a Discord delivery credential: the tenants document
  gains an optional `discord_delivery` block naming `token_env`, the
  environment variable that carries a dedicated file-deliverer bot token.
  A `POST /v1/jobs` from a caller whose bearer token passes that tenant's
  caller check may carry `deliver_to` (a Discord channel or thread id);
  the service posts the result into that target — one summary bounded to
  2000 characters with the Drive link when saved and the `.txt`
  transcript attached, or one short line with the fixed error code for a
  failed job — but only when Discord reports the target, or a thread's
  parent, in the tenant's `discord_channel_ids`. The job view gains
  `delivery` (`sent` with the message id, or `failed` with a fixed code);
  the Drive save is unchanged, and the token reaches only
  https://discord.com with redirects never followed and is never logged
  (fisherivco/allen-ai-os#1506, PR #55).
- A tenant may hold its own Gemini key: the tenants document gains an
  optional `gemini_key_env` naming an environment variable that carries the
  key. A `POST /v1/jobs` without `X-Gemini-Key`, from a caller whose bearer
  token passes that tenant's caller check, is transcribed with the tenant
  key. Bring-your-own-key requests are unchanged, a failed caller check
  never falls back to the tenant key, and the key never reaches logs, job
  views or errors (fisherivco/allen-ai-os#1511, PR #54).

### Changed

- The service's `POST /v1/jobs` accepts a body `tenant` field, and the
  podcast-night router sends `tenants[mode]` (agentfleet-team/fisheraiagent#116,
  PR #117).
- The web page is redesigned on the AgentFleet brand (navy ground, ivory
  text, one coral action, timestamp gutter); markup ids and behavior are
  unchanged. CI runs a mechanical design check and fails on findings
  (agentfleet-team/fisheraiagent#62, PRs #63, #64).
- A caption read is off by default and no longer always local; see "Added"
  for `CAPTIONS_READER_URL` and `CAPTIONS_READ=local` (PR #87).
- Digest logs each failed check as `digest_check_failed` with its problem
  list and no transcript text (agentfleet-team/fisheraiagent#104, PR #105).

### Fixed

- A Drive save no longer fails after a successful write: the link is built
  from the validated file id, an update renames the file in the same
  request, and a failed save logs the HTTP status and Google's reason
  identifier (fisherivco/allen-ai-os#1534, PRs #58, #59).

## [0.1.1] - 2026-11-23

### Added

- Every Gemini call beyond a clip's first request now writes one
  allowlisted `gemini_extra_call` log line — `reason` is `strict_retry`,
  `empty_full_window`, `subclip`, `tail_reask`, `media_retry` or
  `continuation` — with `video` and `windowStart` and never transcript or
  prompt text, so a run's input-token cost can be charged to the retry
  rule that spent it (#49).

### Fixed

- Static assets no longer reach browsers a deploy late: the page stamps
  its asset URLs with `?v=<commit>`, and the service sends a year-long
  `max-age` for a versioned URL while HTML and unversioned URLs go out as
  `no-cache, no-store`. Cloudflare's default 4-hour browser TTL — which
  rewrote the old `no-cache` to `max-age=14400` — respects the higher
  `max-age` and leaves `no-store` alone (#50).

## [0.1.0] - 2026-11-23

First release: the build the owner accepted live on 2026-11-23 (`011b768`)
plus the follow-ups merged since. Deployed at https://transcripts.agentfleet.team
as a public page (bring your own Gemini key).

### Added

- Web page key check on Save: the page calls Gemini's `models.get` directly
  from the browser for the model the service runs; the key never reaches the
  service (#42).
- Per-client job limits on the anonymous `/v1` surface: at most 2 in-flight
  jobs and 20 accepted submissions per client per sliding hour, keyed on
  `CF-Connecting-IP` from trusted proxies (#43).
- `GET /v1/config` reports `version` and `commit`, baked in at image build
  time; the web page footer shows them so a bug report can name the exact
  build (#46).

### Changed

- Transcription runs in clipped 120-second windows (`videoMetadata`
  start/end offsets); block times re-anchor per window so timestamp drift
  cannot cross a window boundary (#17).
- An over-limit transcript block no longer fails its whole window: its
  range is re-asked as a short sub-clip, and if that still fails the
  original block is kept and logged (#33, #37).
- The window loop is bounded at 12 hours (YouTube's maximum upload length)
  when no per-tenant cap applies (#34).
- A full-length window whose answer carries no usable blocks no longer ends
  the video — only a completed answer counts as end-of-video evidence (#40).

### Migration notes

- Transcript cache format version is now 4 (bumped whenever prompt or
  parser behavior changes); cache entries written by earlier builds are
  ignored and transcripts are regenerated (#32).
- The AWS task definition no longer pins `WINDOW_SECONDS`; the single
  default lives in `src/config.ts` (#32).
- The Docker image accepts `--build-arg APP_VERSION=<tag>` and
  `--build-arg APP_COMMIT=<sha>`; release images should set both so the
  deployed build reports its identity (#46).

[Unreleased]: https://github.com/agentfleet-team/fisheraiagent/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/agentfleet-team/fisheraiagent/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/agentfleet-team/fisheraiagent/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/agentfleet-team/fisheraiagent/releases/tag/v0.1.0
