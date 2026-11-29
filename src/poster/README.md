# poster (stage 1)

One input box in, structured copy drafts out; a comment on any version produces the next version, and the member approves one version as the final copy. First usable stage of the poster tool (#141 draft, #142 revise and approve; parent fisherivco/allen-ai-os#2066). It serves `poster.agentfleet.team` as its own container from the same image.

Stage 1 has no server-side storage. The member's brand text (pasted or loaded from a `.txt` or `.md` file), API keys, brief and copy versions stay in the browser (`localStorage`) and travel with each copy job. The job API takes every input explicitly — a revision sends the previous version and the comment — so a later stage can keep them on the server without changing the contract.

Run it: `npm run build && node dist/poster/server.js`. The API is in `openapi.yaml` next to this file.

## Who may use it

Sign-in is Google OIDC through the same `auth.ts` module the transcript page uses. The sign-in proves an e-mail address; `POSTER_INVITED_EMAILS` (comma, space or newline separated, case-insensitive) says who may use the tool. An uninvited address gets the fixed "Not invited yet" page (HTTP 403) and no session cookie. The list is read on every request, so removing an address stops that member's session at the next API call (`403 not_invited`).

## Copy job API

- `POST /v1/copy-jobs` with `{"brief", "brand_text", "provider"}` returns `202 {"job_id"}`. `provider` is `gemini`, `openai` or `xai`. Unknown fields are refused.
- A revision is the same request plus `"previous"` (the version to revise, a full draft object) and `"comment"` (what to change). The two are a pair; either one alone is `400 invalid_request`. The result is the next version.
- The key travels in the header of the chosen provider: `x-gemini-key`, `x-openai-key` or `x-xai-key`. The service refuses a request that carries the header of any other provider (`400 invalid_request`), so a key never reaches another provider's API.
- `GET /v1/copy-jobs/<id>` returns `status` (`queued|running|done|failed`), `stage` (`empty`, or `copy` when a draft exists), `provider`, and `result` or `error`. A job is visible only to the member who submitted it.
- `GET /v1/config` lists the stages, each provider with its model id and key header, and the input limits.
- The draft is `{headline, sub, body, selling_points[3..6], cta}`.

## Revisions

A revision is a scoped patch: the model answers `{"changes": {<field>: <new text>, ...}}` naming only the fields the comment asks to change, and the service merges those fields onto the previous version. Every field the patch does not name keeps its previous bytes, so a headline-only comment leaves the rest of the version byte-identical. The fact sources of a revision add the comment and the previous draft to the brief and the brand text: the comment is a member-given fact source, and the previous draft's facts already passed their own check.

The page lists every version; the member picks any version and approves it. Approval is browser-side: it makes no model call and no API call, and the finalized copy is the approved version serialized as Markdown — the same bytes for Copy and for the `.md` download.

## Nodes

| node | what it does | failure |
|---|---|---|
| validate | parses the body strictly; no model call before it passes | `400 invalid_request`, `400 missing_key` |
| draft | one model call through the provider port for a new draft | the upstream class as a fixed code (`key_rejected`, `quota_exceeded`, `upstream_timeout`, `upstream_rejected`, `model_not_found`) |
| revise | one model call for a revision; the prompt holds the previous version and the comment | same fixed codes as draft |
| check | a draft: parses the JSON draft and finds numbers, links, e-mail addresses and capitalized Latin names the sources do not hold; a revision: parses the `changes` patch, merges it onto the previous version, then the same fact scan | one repair call names the problems; then `bad_model_output` or `invented_fact` |

The check is a floor under the prompt rule "use only facts from the sources". It does not catch an invented plain-word claim. It expects sentence case: a title-cased Latin headline with words absent from the sources is flagged and repaired.

Each node writes one allowlisted log line: `node_start`, then `node_end`, or `node_fail` with the fixed `code` that ends the job. Fields are `node`, `provider`, `attempt` (a repair call is the next attempt) and `job_id` when one exists — validate runs before the job does, so its lines carry none. A failed check that names problems for a repair ends `node_end`; only the check that fails the job ends `node_fail`. No event carries free text, a key, a brief, a comment or brand text.

## Provider port

`models.ts` holds one function per provider behind `CopyModel`. A failure throws a `PosterError` with a fixed code; upstream text never leaves the module. Model ids are configuration (`POSTER_GEMINI_MODEL`, `POSTER_OPENAI_MODEL`, `POSTER_XAI_MODEL`).

| provider | call | official reference |
|---|---|---|
| Gemini | `POST /v1beta/models/{model}:generateContent`, header `x-goog-api-key`, body `systemInstruction`, `contents`, `generationConfig.responseMimeType` | https://ai.google.dev/api/generate-content |
| OpenAI | `POST /v1/responses` (Responses API), `Authorization: Bearer`, body `model`, `instructions`, `input`, `text.format` = `json_object`, `store` = false. JSON mode needs the word JSON in the input; the system prompt has it. | https://platform.openai.com/docs/api-reference/responses/create |
| xAI (Grok) | `POST https://api.x.ai/v1/responses` (OpenAI-compatible Responses API), `Authorization: Bearer`, body `model`, `input` (system and user messages), `store` = false. xAI marks Chat Completions deprecated, so the adapter uses Responses. | https://docs.x.ai/developers/model-capabilities/text/generate-text |

Tests run each adapter against its own fake (`test/fakes-poster.ts`). Each fake answers 400 to the shapes the real API refuses: Chat Completions bodies, unknown fields, a wrong role or content type, `instructions` on xAI, JSON mode without the word JSON on OpenAI, `model` in the Gemini body, a wrong host or path, and the wrong auth header.

## Environment

| Variable | Required | Default | What it does |
|---|---|---|---|
| `PORT` | no | `8084` | Listen port. |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI`, `SESSION_SECRET` | yes | none | Google sign-in. Startup fails without them. The redirect URI is `https://poster.agentfleet.team/auth/callback`. |
| `OIDC_ISSUER` | no | `https://accounts.google.com` | Sign-in provider. |
| `POSTER_INVITED_EMAILS` | no | empty | Invited e-mail addresses. Empty means nobody can sign in. |
| `POSTER_GEMINI_MODEL`, `POSTER_OPENAI_MODEL`, `POSTER_XAI_MODEL` | no | see `config.ts` | Model id per provider. |
| `APP_COMMIT` | no | `unknown` | Build id for asset URLs. |

## Deploy definition

For the dotfiles owner step (the orchestrator runs it after merge; this repository does not deploy):

- Container: the image's `dist/poster/server.js` on port 8084, health check `GET /healthz`.
- Ingress row: `poster.agentfleet.team` to `http://localhost:8084` on the shared tunnel `agentfleet-tools`, with its DNS record.
- Secrets in the task: `OIDC_CLIENT_SECRET`, `SESSION_SECRET`. Plain settings: `OIDC_CLIENT_ID`, `OIDC_REDIRECT_URI`, `POSTER_INVITED_EMAILS`.
- Google console: the OAuth client needs `https://poster.agentfleet.team/auth/callback` as an authorized redirect URI.
- No volume. The tool keeps no files.
