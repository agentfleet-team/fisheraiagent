# poster (stage 2b)

One input box in, structured copy drafts out; a comment on any version produces the next version, and the member approves one version as the final copy; from the approved copy an image job draws the poster and returns the PNG. A comment on a poster version yields the next version: a text or layout change recomposes with zero model calls, a picture change goes to the image model's edit route; the member picks any version and adopts it as the final PNG. Stage 2b of the poster tool (#141 draft, #142 revise and approve, #130 image, #131 image revisions and adopt; parent fisherivco/allen-ai-os#2066). It serves `poster.agentfleet.team` as its own container from the same image.

The poster tool has no server-side storage. The member's brand text (pasted or loaded from a `.txt` or `.md` file), logo, product photos, API keys, brief and copy versions stay in the browser (`localStorage`) and travel with each job. The job APIs take every input explicitly — a revision sends the previous version and the comment, an image job sends the approved copy and the assets — so a later stage can keep them on the server without changing the contract.

Run it: `npm run build && node dist/poster/server.js`. The API is in `openapi.yaml` next to this file.

## Who may use it

Sign-in is Google OIDC through the same `auth.ts` module the transcript page uses. The sign-in proves an e-mail address; `POSTER_INVITED_EMAILS` (comma, space or newline separated, case-insensitive) says who may use the tool. An uninvited address gets the fixed "Not invited yet" page (HTTP 403) and no session cookie. The list is read on every request, so removing an address stops that member's session at the next API call (`403 not_invited`).

## Copy job API

- `POST /v1/copy-jobs` with `{"brief", "brand_text", "provider", "purpose"?}` returns `202 {"job_id"}`. `provider` is `gemini`, `openai` or `xai`. `purpose` is `conversion`, `social` or `brand`; absent, the engine assumes it and marks it. Unknown fields are refused.
- A revision is the same request plus `"previous"` (the version to revise, a full draft object), `"comment"` (what to change), and the version's own `"angle"`, `"feeling"`, the current `"assumptions"` and the pending `"questions"` — the service stores nothing, so the state travels with the request. A legacy `"strategy"` field is accepted and ignored. The result holds the next version.
- The key travels in the header of the chosen provider: `x-gemini-key`, `x-openai-key` or `x-xai-key`. The service refuses a request that carries the header of any other provider (`400 invalid_request`), so a key never reaches another provider's API.
- `GET /v1/copy-jobs/<id>` returns `status` (`queued|running|done|failed`), `stage` (`empty`, or `copy` when a draft exists), `provider`, and `result` or `error`. A job is visible only to the member who submitted it.
- `GET /v1/config` lists the stages, each provider with its model id and key header, and the input limits.
- A job `result` is `{versions, assumptions, questions, prompt_version}` (#155): three strategy-differentiated versions for a fresh draft, one for a revision. A version is `{headline, sub, body, selling_points[3..6], cta, angle, feeling?}` — the five copy fields plus a plain-language angle label ("store visit with friends") and a feeling phrase. Only the five copy fields go on to an image job and into the approval hash.

## Purposes, frames and versions

The engine acts as a marketing master and social-media expert (#155). The member's purpose picks the writing frame — `conversion` → 4Ps (Picture, Promise, Prove, Push), `social` → BAB (Before, After, Bridge), `brand` → AIDA (Attention, Interest, Desire, Action) — and the frame, the CTA verbs and the length bands come from the expert guide files (`guides/expert/`, read by `guide/expert.ts`). Each version leans on one or two Life Force 8 drivers (Drew Eric Whitman, *Cashvertising*) the brief and the brand text support.

- The member never sees a framework name, a Life Force code or a rubric term: the check refuses a member-visible string that holds one. The member sees `angle` and `feeling` in plain words; the frame and the drivers stay in the record and the `job_done` log line (`purpose`, `frames`) only.
- The `assumptions` line names purpose, audience and platform, each marked `given` (the member said it) or not. The `questions` list — at most three, in canonical field order — asks only about fields still assumed; the member answers by number or free text in the comment box.
- The guide text is one data block, `COPY_GUIDE_LINES` in `copyprompt.ts`, shared by every tenant. It is built from four versioned data modules in `guide/`: `lf8.ts` (Life Force 8 with use and avoid lines, selection rules, nine learned wants marked LOW), `frames.ts` (twenty frames with definition, use and guardrail), `blindspots.ts` (professional blind spots; the copy rules reach the prompt, image and setup rules wait for their zones) and `sources.ts` (the generic sources ledger with a confidence label per source; every data row cites one). A fifth module, `guide/expert.ts`, reads six script-copied sections of `guides/expert/` (2.4 purpose playbooks, 2.5 brief fields, 2.9 guide data rows, 2.10 generation rules, 2.14 consultant duties, 2.15 selling-point object) as data: it checks each body against its sha256 in `index.json`, puts the bodies in the prompt unchanged, and reads the hook menu, the frame of each purpose, the variant formulas, the field rules, the CJK length bands, the CTA prefixes and verbs out of them. No guide text is written in code. A brand supplies the brief and the brand text (and the audience lines of its profile) only; there is no per-tenant prompt.
- The model reply also carries a `brief` object (proposition, offer, period, proof; each marked given or assumed), and per version a `hook`, a `formula` and up to three selling points as `{feature, benefit, source: REQUEST|BRAND, quote}`. The check refuses a quote that is not a verbatim fragment of the brief (REQUEST) or of the brand text with the profile audience lines (BRAND), a feature that is not a fragment of its quote, a proof, offer or period that is not copied from the sources, a proposition of more than one sentence or with a second offer, a body of more than two sentences, a CTA verb or CTA text in the body (the CJK verbs from the guide rows, the Latin verbs from `guide/latin.ts`), a hook or formula off the menu, three versions that do not take three formulas and three hooks, a quote that differs from its source in case, spacing or width (a quote matches byte for byte), and, for a CJK brief, a headline, sub or CTA outside its band. The member-visible selling point is `feature: benefit`. The brand profile products (name and contents) and audience lines are BRAND source text for the prompt and the quote check. A Latin brief keeps the character guides of `guide/latin.ts` in the prompt beside the CJK bands. Consultant duty 2: the reply may carry `open_questions` (`{field: offer|price|period, text}`); they join `questions` on the page (at most three together, assumed fields first), and a numbered answer reaches the revision as direction. The hook and formula codes are in the leak list. A revision is held to these rules only for the fields the model wrote. The hook, the formula and the brief stay internal (the `frames` log field carries the hook and formula).
- `prompt_version` (`COPY_PROMPT_VERSION`) is recorded in each result. Any edit to the block needs a new id; `test/poster-copy.test.ts` pins the block hash to the id, so a later change can be compared and rolled back.
- A driver sets the angle and never adds a fact. The fact check scans the angle and feeling labels too, so a label cannot carry a number, link or name the sources lack.
- A revision keeps the version's angle and feeling unless the model's patch replaces them; a version stored before #155 carries none and gets the fallback label.
- Regression: three golden briefs with fictional generic brands (`test/fixtures/poster/golden/`), one per purpose, run against the fake provider; each draft must pass the schema, use the purpose's frame, name one or two drivers and end in an action CTA.

## Revisions

A revision is a scoped patch: the model answers `{"changes": {<field>: <new text>, ...}}` naming only the fields the comment asks to change, and the service merges those fields onto the previous version. Every field the patch does not name keeps its previous bytes, so a headline-only comment leaves the rest of the version byte-identical. The fact sources of a revision add the comment and the previous draft to the brief and the brand text: the comment is a member-given fact source, and the previous draft's facts already passed their own check.

Two comment forms get code answers before any model call (`comment.ts`): numbered answers ("1. It's for Instagram") mark their assumption field given, and literal replacements ("headline: A calmer line", selling points pipe-separated) are applied verbatim — the member's text wins. A comment of only literal replacements makes no model call at all; a direction comment goes to the model with the applied answers and replacements in scope.

The page lists every version as a card with its angle label, the assumptions line and the pending questions; the member picks any version and approves it. Approval is browser-side: it makes no model call and no API call, and the finalized copy is the approved version serialized as Markdown — the same bytes for Copy and for the `.md` download.

## Image jobs

- `POST /v1/image-jobs` with `{"copy", "approved_hash", "brand_text", "provider", "text_mode"?, "format"?, "brief"?, "logo"?, "photos"?, "brand_profile"?, "brand_profile_version"?, "previous"?, "comment"?}` returns `202 {"job_id"}`.
- `approved_hash` is the sha256 hex of the canonical Markdown of the approved version — the same bytes the `.md` download writes. A `copy` that does not hash to it is `400 unapproved_copy`: the only approval the service can check while approval stays browser-side.
- Assets travel in the body as `{mime_type, data}` base64: one logo (decoded ≤ 1 MB) and up to 6 photos (decoded ≤ 4 MB each), png/jpeg/webp. The validate node decodes each asset and checks the magic bytes against the declared mime; oversized or mismatched bytes are `400 invalid_request` before a job exists. A missing logo or photos never blocks the job — the job result lists the gaps.
- `format` is an id in `formats/poster.json` (default `ig-4x5`; also `story-9x16` and `square-1x1`). That file holds only the canvas size, label and picture ratio of each format.
- `template` is an id in `templates/` (default `full-bleed-bottom-band`; a revision inherits the previous version's). A template is one JSON file shared by all tenants: per format the zones (`picture`, `logo`, `text`, `image`) as canvas fractions, the backing panels, per-zone `max_chars`, `size_pt` and `min_pt`; the `variables` it reads; the `picture` instruction (subject, frame share, position, empty area); `required_fields`, `optional_fields` and `copy_shape`. Adding a template is a data change only: `src/poster/templates.ts` validates it at load (text never overlaps the picture box, every text zone sits inside the empty area and on a backing). The picture prompt takes subject, frame share, position and empty area from it, and compose draws zones, backing and fitted text from it. Copy that does not fit is cut and listed in `result.flags`; a variable with no data keeps its zone reserved and is listed in `result.gaps`. A template or format other than the previous version's draws a new picture (so it needs the provider key); the same template and format recompose with no model call. `GET /v1/config` lists the active templates and the purposes for the page's picker. See [`templates/README.md`](../../templates/README.md).
- `text_mode` defaults to `compose`: the model draws a photographic picture only (`src/poster/imageprompt.ts`: the format's ratio and empty text area, the member's product photos as named image inputs, no text in the picture), and code composites the logo top-left and the copy over the lower part. The logo never goes to an image model. `model` sends the copy in the image prompt instead; the compose step then only places the logo.
- `GET /v1/image-jobs/<id>` returns `status`, `stage` (`image` when done), `provider`, and `result` — `{mime_type: "image/png", png` (base64), `picture` (the raw model picture, base64, for the version chain), `format`, `layout`, `template`, `template_version`, `width`, `height`, `gaps`, `flags`, and `check` when a photo was paired with a contents description} — or `error`. Two jobs per member may run at once; finished results live one hour, only in memory.
- The logo and photos upload in Settings and are held in the browser only.

## Brand profile (#157)

- `brand_profile` is an optional structured object on both job requests — the member's tenant data as fields: `story` (the same text `brand_text` carries), `products` (each `{name, contents[]}`), `audience` segments (`{name, cares?, pain?}`), `colours` (up to 3 `#rrggbb` codes), `logo` and `photos` (a photo may name the product it shows). All fields optional, every object strict; the size caps sit next to the schema in `contract.ts` and ride `/v1/config`.
- On an image job the job's own `logo`/`photos` win; when the job does not name them, the profile's are the job's. `brand_profile` never replaces `brand_text` — a brand-text-only client sends the same bytes it always did.
- In this ticket no engine reads the new fields: the service validates the shape and passes them through to the prompt builders' input. The page's Settings drawer edits them, keeps them in `localStorage` like the other tenant data, and exports or imports the whole profile as one JSON file (the same shape the contract carries).

## Brand profile versions (#160)

- `brand_profile_version` is an optional positive integer on both job requests (a copy revision included): the saved profile version the job carried. The job view echoes it as `brand_profile_version`; a job that names none has none. A photo in `brand_profile.photos` may also carry a `description` (up to 300 characters).
- The member adds products, photos, audience segments or colours on any day. Each save in the Settings drawer, each import and each job that finds unsaved changes makes version N+1; earlier versions are never edited. The history lives in the browser (`web-poster/brand-versions.js`, `localStorage`): `{schema, next_asset, assets, versions[{version, saved_at, profile}]}`, with each image stored once and referenced by id. This is the shape the server store takes later (#124, #126). The page's "What we know about your brand" view reads it: counts and items per field, the photo grid with descriptions, the dated version history, and at most one next-addition hint chosen by code (a product named in the last ten briefs that has no photo).
- An empty profile makes no version and blocks no job.

## Setup guide (#177)

- The Settings drawer opens with a "Setup guide": a checklist of what makes posters good, progress ("2 of 7 done") and one next step with its plain reason and how-to lines. A member with nothing saved also sees a short welcome under the input that names three things to add first. Nothing is required before the first poster.
- The checklist is one shared data file, `web-poster/setup-checklist.js`, with a version id (`setup-checklist-v1`). The code that reads the saved brand profile and picks the next step is `web-poster/setup-guide.js` (`SetupGuide.evaluate`). The next step is first a product the last ten briefs name that has no photo (the #160 hint); otherwise the missing item that affects most of the last ten jobs (copy items count copy jobs, picture items count picture jobs); ties go to the checklist order.
- Asset port rows (allen-state `research/agentfleet-poster-20261130/asset-port-map.md`), by identifier in `web-poster/setup-checklist.js`:
  - SU-01 brand voice keys: item `story`, `keys: ['value_proposition', 'voice', 'style']`, shown as three plain prompts (what you promise, how you sound, how it looks). The keys are guidance in the story text; a profile field for them and a copy-prompt input are a separate ticket.
  - SU-02 starter asset spec: items `logo`, `photos`, and the `later` list (`style-photos`, `contact-code`, `side-items`).
  - SU-03 fact-from-photo method: item `descriptions`, first how-to line.
  - IM-14 reference-photo spec: item `photos`, how-to lines (size, one product, light, angle, no marks). The warm-light and wood-table choices of one tenant are not defaults.
  - IM-15 photo fact file: items `descriptions` (one description per photo) and `products` (one contents list per product).

## Poster revisions and adopt (stage 2b)

- The page holds a version chain like the copy versions: each record is `{picture, copy, approved_hash, format, layout, text_mode, comment, parent}` plus `picture_prompt_version` and `check` when the result carried them (which picture prompt drew the picture, and the post-generation check; a recompose echoes both back). A revision sends `previous` — the whole record — in the job body.
- `previous` alone recomposes: the member edited the copy fields or picked another format, and the compose node re-renders the same picture bytes. Zero model calls, so the request needs no key header. The picture comes back byte-identical (`result.picture` equals what was sent).
- `previous` + `comment` is a picture revision: the comment and the previous picture (first reference) go to the provider's edit route — `images/edits` for OpenAI and xAI, the `interactions` image input for Gemini — and the compose node re-renders on the new picture with the same copy, logo and layout.
- `comment` without `previous` is `invalid_request`. A revision keeps its version's `text_mode`; a different value is `invalid_request`. In `model` mode the text is baked into the picture, so a recompose may only change the format — a changed copy is `invalid_request` there.
- Adopt is browser-side: the member marks one version and the page downloads `poster-v<N>-<format>.png`. No model call, no API call.

## The compose node

`compose.ts` builds one SVG — the picture filling the canvas, the logo in the top-left box with `preserveAspectRatio="xMidYMid meet"` (alpha kept, no frame or border: the outline seen in X1 was inside the fixture logo itself) — and renders it to PNG with `@resvg/resvg-js`, whose prebuilt binary runs on the Linux ARM64 container. Text is set in the bundled OFL Noto Sans TC static instances in `fonts/` (loaded by path, not fontconfig; resvg does not apply a variable font's weight axis, so `fonts/` holds instanced Regular and Bold). The text sits on a dark backing drawn by code from the format's `backing` data (a fade of `feather` canvas heights, then a flat layer at `opacity` of at least 0.6, which keeps the light text at WCAG AA large-text contrast on a white picture); the model is not trusted to leave the area empty. Lines wrap between CJK characters and at spaces, and a number or Latin word stays with the CJK character after it. The logo box (`logo.side`, 5-25% of the canvas width, about 12-15% by default) and the body paragraph (`show_body`) come from the format data. A bottom-anchored block scales down as a unit when the copy would overflow the text zone. Any render or decode failure is the fixed `compose_failed` code.

## Nodes

| node | what it does | failure |
|---|---|---|
| validate | parses the body strictly; no model call before it passes | `400 invalid_request`, `400 missing_key` |
| draft | one model call through the provider port for a new draft | the upstream class as a fixed code (`key_rejected`, `quota_exceeded`, `upstream_timeout`, `upstream_rejected`, `model_not_found`) |
| revise | applies numbered answers and literal replacements by code; one model call for a direction comment — zero when the comment is replacements only | same fixed codes as draft |
| check | a draft: parses the `{assumptions, questions, versions[3]}` output, normalizes the line, refuses framework and rubric terms in member-visible strings, and finds numbers, links, e-mail addresses and capitalized Latin names the sources do not hold; a revision: parses the `changes` patch, merges it onto the previous version, then the same checks | one repair call names the problems; then `bad_model_output` or `invented_fact`. The S20 judge (below) is the exception: its mismatch is a hint and the candidate ships after the repair call |
| picture | one image call through the image provider port; also the `unapproved_copy` and asset sniff checks of an image job's validate | the upstream class as a fixed code |
| check | an image job whose photos link to products with a contents description: one vision call (the member's provider, its text model) sends the picture and the descriptions and reads `{products:[{product, missing[], extra[], count_issues[]}]}`; code, not the model, decides: any non-empty list regenerates once with the mismatch named, then the corrected picture is judged once more only to report what remains | a failed or unreadable check ships the picture as `unchecked` (never blocks) |
| compose | renders the picture, logo and (in `compose` mode) the copy to the poster PNG | `compose_failed` |

S20 judge (CP-01): the check node makes one more model call, the `judge` node, with its own prompt. It reads only the three headlines (a revision that declares drivers: the new headline) and the eight desires, and returns `{judgments:[{index,desire}]}`, desire 0 meaning none. Code compares each judged desire with the first number of the writer's `life_forces`; a mismatch is a hint for the one repair call, and the candidate ships if the repair still mismatches (the check log line carries a `mismatches` count). An unreadable judge reply fails the job with `bad_model_output`. The leak list (`vocabulary.ts`) is built from the guide data (the hook codes as `<hook> hook`, the hyphenated hook codes as written, the formula codes): every library row's `id`, its split words (`MessyMiddle` reads as `messy middle`) and its `hidden` terms, the three purpose frames, the rubric row ids, the Life Force names and the rubric words. It applies to the copy, the angle and feeling labels, the questions and the audience and platform assumptions; a term the member wrote stays.

The check is a floor under the prompt rule "use only facts from the sources". It does not catch an invented plain-word claim. It expects sentence case: a title-cased Latin headline with words absent from the sources is flagged and repaired.

Picture and contents pairing (#159, intent rule 32): a photo that links to a `brand_profile.products` name (the page sets the link per photo) goes to the image model with the role line `Reference N is <product>. It contains exactly: <items>. Show only these items, in these proportions; add nothing else.` A photo without a link, or whose product has no contents, keeps the generic role line and is not checked. The check runs only when the picture node ran (a recompose has no new picture and echoes the recorded `check`). The one self-correction sends the first picture back as the first input image with a comment such as "on <product> the previous picture added X and left out Y; fix only that"; a job makes at most two picture calls and two check calls. `result.check` is `{status: clean|mismatch|unchecked, corrected, findings[]}`; the page shows a remaining mismatch as one line under the poster ("May not match: extra lemon slice") and never blocks delivery. The check node logs `node_start` and `node_end` with a `mismatches` count and `attempt` (0, then 1 after the correction); no image bytes, description, product name or key reaches a log line.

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
