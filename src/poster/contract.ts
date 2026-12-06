import { createHash } from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_FORMAT_ID, isFormatId } from './formats.js';
import { isJoinLink } from './qr.js';
import { INDUSTRY_ROWS } from './industries.js';
import { isActiveTemplateId, resolveJobLayout } from './templates.js';

// The copy job contract. Every input is explicit: a later stage can keep the
// brief and the brand text on the server without changing this shape.

export type Provider = 'gemini' | 'openai' | 'xai';
export const PROVIDERS: readonly Provider[] = ['gemini', 'openai', 'xai'];

// One header per provider. A request carries the header of its own provider
// only; a key never crosses to another provider.
export const KEY_HEADERS: Readonly<Record<Provider, string>> = {
  gemini: 'x-gemini-key',
  openai: 'x-openai-key',
  xai: 'x-xai-key',
};

// Stage of the page (intent rule 6). Stage 2 adds 'image' once a poster
// exists and 'adopted' once the member marks a poster version as final.
export type Stage = 'empty' | 'copy' | 'approved' | 'image' | 'adopted';
export const STAGES: readonly Stage[] = ['empty', 'copy', 'approved', 'image', 'adopted'];

export const MAX_BRIEF_CHARS = 4000;
export const MAX_BRAND_TEXT_CHARS = 50_000;
export const MAX_COMMENT_CHARS = 1000;

// Uploaded assets travel in the job body as base64 (stage 2 has no server
// storage; sizes are decoded-byte caps).
export const MAX_LOGO_BYTES = 1_000_000;
export const MAX_PHOTO_BYTES = 4_000_000;
export const MAX_PHOTOS = 6;
export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp';
export const IMAGE_MIMES: readonly ImageMime[] = ['image/png', 'image/jpeg', 'image/webp'];

export const assetSchema = z
  .strictObject({
    mime_type: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    // Base64 of the image bytes; the decoded-size cap is checked at validate.
    data: z
      .string()
      .min(1)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'asset data must be base64'),
  });
export type ImageAsset = z.infer<typeof assetSchema>;

// The structured brand profile (intent rules 29-31, #157): the member's
// tenant data as named fields, sent with every job as one additive object.
// Every field is optional; a member fills what it has. The story is the
// same text brand_text carries; logo and photos are the same uploads, each
// photo optionally linked to a product by name. No engine reads these
// fields yet — the copy and image zones each take them in a later ticket.
export const MAX_PRODUCTS = 20;
export const MAX_PRODUCT_CONTENTS = 20;
export const MAX_NAME_CHARS = 120;
export const MAX_CONTENT_CHARS = 200;
export const MAX_AUDIENCE_SEGMENTS = 10;
export const MAX_AUDIENCE_CHARS = 300;
export const MAX_COLOURS = 3;
export const MAX_PHOTO_DESCRIPTION_CHARS = 300;
// The brand-profile version a job used (#160): the member's saved profile
// history is numbered 1, 2, 3 ...; a job that carries a profile names the
// version it carried. Absent when the member has no saved profile.
export const brandProfileVersionSchema = z.number().int().min(1).max(1_000_000);

export const brandProductSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(MAX_NAME_CHARS),
    // What is in or on the product, one line each.
    contents: z.array(z.string().trim().min(1).max(MAX_CONTENT_CHARS)).max(MAX_PRODUCT_CONTENTS),
    // The three-tier visual hierarchy for this product (IM-12): the hero is
    // the front-most item; the values are tenant data in the member's words.
    hierarchy: z
      .strictObject({
        hero: z.string().trim().min(1).max(MAX_NAME_CHARS).optional(),
        secondary: z.array(z.string().trim().min(1).max(MAX_NAME_CHARS)).max(8).optional(),
        accent: z.array(z.string().trim().min(1).max(MAX_NAME_CHARS)).max(8).optional(),
      })
      .optional(),
  });
export type BrandProduct = z.infer<typeof brandProductSchema>;

export const audienceSegmentSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(MAX_NAME_CHARS),
    // What they care about, and their pain or fear (owner 08 #26).
    cares: z.string().trim().min(1).max(MAX_AUDIENCE_CHARS).optional(),
    pain: z.string().trim().min(1).max(MAX_AUDIENCE_CHARS).optional(),
  });
export type AudienceSegment = z.infer<typeof audienceSegmentSchema>;

// One main colour per poster plus tints and one accent (owner 09-10 #59):
// up to three brand colours as #rrggbb codes.
const colourSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a #rrggbb colour code');

export const brandPhotoSchema = assetSchema
  .extend({
    // Which product this photo shows — a products[] name. Not enforced
    // against products[]: a dangling link is member data, never a blocker.
    product: z.string().trim().min(1).max(MAX_NAME_CHARS).optional(),
    // What the photo shows, in the member's words (#160).
    description: z.string().trim().min(1).max(MAX_PHOTO_DESCRIPTION_CHARS).optional(),
    // The reference role (IM-05): 'product' governs shape, colour and
    // arrangement; 'style' may influence lighting, framing, texture and mood
    // but never product identity. Default 'product'.
    role: z.enum(['product', 'style']).optional(),
  })
export type BrandPhoto = z.infer<typeof brandPhotoSchema>;

// The brand's place in the customer's mind (intent rule 49, port map 2.34,
// CP-23). Every field is optional and any may stay not-given; an empty block
// never blocks a job. The member writes each field in their own words; the
// service never invents a rank, a word or a proof item.
export const MAX_POSITION_CHARS = 200;
export const MAX_POSITION_WORD_CHARS = 60;
export const MAX_POSITION_PROOF = 6;
export const MAX_POSITION_REJECTED = 10;
export const MAX_POSITION_ALTERNATIVES = 5;
export const MAX_POSITION_MARKS = 4;
// The two plain questions before a word is kept (do customers want it; do you
// deliver it). The answer is the member's; neither blocks anything.
export const GATE_ANSWERS: readonly ['yes', 'no'] = ['yes', 'no'];
// How people find and buy (port map 2.35, S1): the member's own words.
export const availabilitySchema = z.strictObject({
  address: z.string().trim().min(1).max(MAX_POSITION_CHARS).optional(),
  hours: z.string().trim().min(1).max(MAX_POSITION_CHARS).optional(),
  order: z.string().trim().min(1).max(MAX_POSITION_CHARS).optional(),
});
export type BrandAvailability = z.infer<typeof availabilitySchema>;
// What customers already know the brand by, besides its colours and logo
// (port map 2.35, S2): a phrase and up to four marks (a mascot, a sign).
export const distinctiveSchema = z.strictObject({
  phrase: z.string().trim().min(1).max(MAX_POSITION_WORD_CHARS).optional(),
  marks: z.array(z.string().trim().min(1).max(MAX_POSITION_WORD_CHARS)).max(MAX_POSITION_MARKS).optional(),
});
export type BrandDistinctive = z.infer<typeof distinctiveSchema>;
export const positionSchema = z.strictObject({
  // What the customer calls this kind of business, in the customer's words.
  category: z.string().trim().min(1).max(MAX_NAME_CHARS).optional(),
  // Where the brand stands among the alternatives the member names; absent
  // when the member has no place yet.
  ladder: z.string().trim().min(1).max(MAX_POSITION_CHARS).optional(),
  // The one word or short phrase the brand wants to own.
  word: z.string().trim().min(1).max(MAX_POSITION_WORD_CHARS).optional(),
  // Facts that back the word, copied from the member's own sources.
  proof: z.array(z.string().trim().min(1).max(MAX_POSITION_CHARS)).max(MAX_POSITION_PROOF).optional(),
  // Ideas the brand will not claim; the copy avoids them.
  rejected: z.array(z.string().trim().min(1).max(MAX_POSITION_WORD_CHARS)).max(MAX_POSITION_REJECTED).optional(),
  // What customers compare the business with (it can differ from the member's
  // own word for the category). Used to reason, never named in the copy.
  compared: z.string().trim().min(1).max(MAX_NAME_CHARS).optional(),
  // The three to five alternatives the member names. Never named in the copy.
  alternatives: z.array(z.string().trim().min(1).max(MAX_POSITION_WORD_CHARS)).max(MAX_POSITION_ALTERNATIVES).optional(),
  // The member's answers to the two gates of the one word.
  wanted: z.enum(GATE_ANSWERS).optional(),
  delivered: z.enum(GATE_ANSWERS).optional(),
  availability: availabilitySchema.optional(),
  distinctive: distinctiveSchema.optional(),
});
export type BrandPosition = z.infer<typeof positionSchema>;

// A join link: an http or https address, at most 200 characters (qr.ts).
export const joinLinkSchema = z.string().trim().refine(isJoinLink, { error: 'a join link is an http or https address of at most 200 characters' });

// The industry ids the member can choose (#240). The rows are the one source:
// guides/data/industries.json (#241), read by industries.ts.
const [firstIndustry, ...otherIndustries] = INDUSTRY_ROWS.map((r) => r.id);
if (firstIndustry === undefined) throw new Error('guides/data/industries.json: no industry rows');
export const INDUSTRY_IDS: readonly [string, ...string[]] = [firstIndustry, ...otherIndustries];
export type IndustryId = (typeof INDUSTRY_IDS)[number];
export const industryIdSchema = z.enum(INDUSTRY_IDS);

// The locales the brand profile can name. Copy still follows the brief in
// this ticket; the field is tenant data for the industry workflow.
export const BRAND_LOCALES: readonly ['zh-TW', 'zh-CN', 'en'] = ['zh-TW', 'zh-CN', 'en'];
export type BrandLocale = (typeof BRAND_LOCALES)[number];
export const brandLocaleSchema = z.enum(BRAND_LOCALES);

export const brandProfileSchema = z
  .strictObject({
    // The shop name, in the member's words: the QR template prints it beside
    // the card as the join identity (template 1.4).
    name: z.string().trim().min(1).max(MAX_NAME_CHARS).optional(),
    story: z.string().max(MAX_BRAND_TEXT_CHARS).optional(),
    position: positionSchema.optional(),
    // The two words that select a prohibited-claim pack (guide: jurisdiction
    // pack): where the brand advertises and what it sells. No pack applies
    // unless both match a pack the guide carries.
    jurisdiction: z.string().trim().min(1).max(MAX_NAME_CHARS).optional(),
    industry: industryIdSchema.optional(),
    // The member's locale as tenant data. The copy locale still follows the
    // brief here; later industry rows read this field.
    locale: brandLocaleSchema.optional(),
    products: z.array(brandProductSchema).max(MAX_PRODUCTS).optional(),
    audience: z.array(audienceSegmentSchema).max(MAX_AUDIENCE_SEGMENTS).optional(),
    colours: z.array(colourSchema).max(MAX_COLOURS).optional(),
    logo: assetSchema.optional(),
    photos: z.array(brandPhotoSchema).max(MAX_PHOTOS).optional(),
    // Where the brand invites customers to join (a LINE official account,
    // Instagram or group address); a QR template draws it as a scan code.
    join_link: joinLinkSchema.optional(),
  });
export type BrandProfile = z.infer<typeof brandProfileSchema>;

// The member's reason for the poster picks the writing frame (intent rule
// 25; #155). The ids stay in the API and the data block; the member sees the
// purpose in plain words on the assumptions line.
export const PURPOSES: readonly ['conversion', 'social', 'brand'] = ['conversion', 'social', 'brand'];
export type Purpose = (typeof PURPOSES)[number];
export const purposeSchema = z.enum(PURPOSES);

export const copyRequestSchema = z
  .strictObject({
    brief: z.string().trim().min(1).max(MAX_BRIEF_CHARS),
    brand_text: z.string().max(MAX_BRAND_TEXT_CHARS),
    provider: z.enum(['gemini', 'openai', 'xai']),
    brand_profile: brandProfileSchema.optional(),
    brand_profile_version: brandProfileVersionSchema.optional(),
    // Optional: the member states the purpose; absent it is assumed from the
    // brief and marked "(assumed)" on the assumptions line.
    purpose: purposeSchema.optional(),
  });

export type CopyRequest = z.infer<typeof copyRequestSchema>;

// A tenant-bot copy request: no brand_text (the tenant profile supplies it),
// optional deliver_to snowflake. Cookie requests keep copyRequestSchema.
export const bearerCopyRequestSchema = z
  .strictObject({
    brief: z.string().trim().min(1).max(MAX_BRIEF_CHARS),
    deliver_to: z.string().trim().regex(/^\d{17,20}$/).optional(),
    purpose: purposeSchema.optional(),
  });
export type BearerCopyRequest = z.infer<typeof bearerCopyRequestSchema>;

// A tenant-bot image request: it names a finished copy job and the server
// reads the version, computes the approved hash and takes the brand text,
// logo, photos and join link from the tenant profile. The body never carries
// the copy or any brand field (strict: a stray field is a 400).
export const bearerImageRequestSchema = z
  .strictObject({
    copy_job_id: z.uuid(),
    version: z.number().int().min(1).optional(),
    template: z.string().min(1).max(60).refine(isActiveTemplateId, { error: 'unknown template' }).optional(),
    format: z.string().min(1).max(40).refine(isFormatId, { error: 'unknown format' }).optional(),
    deliver_to: z.string().trim().regex(/^\d{17,20}$/).optional(),
  });
export type BearerImageRequest = z.infer<typeof bearerImageRequestSchema>;

export function parseBearerImageRequest(body: unknown): BearerImageRequest | undefined {
  const parsed = bearerImageRequestSchema.safeParse(body);
  return parsed.success ? parsed.data : undefined;
}

export function parseBearerCopyRequest(body: unknown): BearerCopyRequest | undefined {
  const parsed = bearerCopyRequestSchema.safeParse(body);
  return parsed.success ? parsed.data : undefined;
}

export interface CopyDraft {
  headline: string;
  sub: string;
  body: string;
  selling_points: string[];
  cta: string;
}

export const draftSchema = z
  .strictObject({
    headline: z.string().trim().min(1).max(120),
    sub: z.string().trim().min(1).max(240),
    body: z.string().trim().min(1).max(2000),
    selling_points: z.array(z.string().trim().min(1).max(200)).max(6),
    cta: z.string().trim().min(1).max(80),
  });

// The copy an image job carries (#136). The four fields a template may
// declare optional can be absent or blank here; the job's template decides
// which of them it needs (see `checkCopyAgainstTemplate`). Present values
// keep the draft's limits.
export const COPY_OPTIONAL_CAPABLE: readonly ['sub', 'body', 'selling_points', 'cta'] = ['sub', 'body', 'selling_points', 'cta'];
const jobCopySchema = z
  .strictObject({
    headline: draftSchema.shape.headline,
    sub: z.string().trim().max(240).default(''),
    body: z.string().trim().max(2000).default(''),
    selling_points: z.array(z.string().trim().min(1).max(200)).max(6).default([]),
    cta: z.string().trim().max(80).default(''),
  });

// A version the member sees (#155): the five copy fields plus `angle`, a
// plain-language label for the approach ("store visit with friends"), and
// `feeling`, one plain phrase for the human want it leans on. Framework names,
// Life Force codes and rubric terms never enter them — the check refuses a
// label that holds one; the internal tags go to the record and the logs only.
export const MAX_ANGLE_CHARS = 80;
export const MAX_FEELING_CHARS = 160;
export const MAX_NOTE_CHARS = 200;
export const versionSchema = draftSchema
  .extend({
    angle: z.string().trim().min(1).max(MAX_ANGLE_CHARS),
    feeling: z.string().trim().min(1).max(MAX_FEELING_CHARS).optional(),
    // The optional note of the output template: only a booking path, map link,
    // URL or phone number the member's own text holds.
    note: z.string().trim().min(1).max(MAX_NOTE_CHARS).optional(),
    // Plain hints the member may use (failed checks that withhold nothing) and
    // the "you can adjust" lines of the draft (guide: notes and suggestions).
    hints: z.array(z.string().trim().min(1).max(400)).max(12).optional(),
    adjust: z.array(z.string().trim().min(1).max(400)).max(12).optional(),
  })
export type CopyVersion = z.infer<typeof versionSchema>;

// The assumptions line after a draft: purpose, audience and platform, each
// marked whether the member gave it ("(you said)") or the engine inferred it
// ("(assumed)"). No silent defaults.
export const ASSUMPTION_FIELDS: readonly ['purpose', 'audience', 'platform'] = ['purpose', 'audience', 'platform'];
export type AssumptionField = (typeof ASSUMPTION_FIELDS)[number];

export const assumptionValueSchema = z
  .strictObject({ value: z.string().trim().min(1).max(160), given: z.boolean() });
export const purposeAssumptionSchema = z
  .strictObject({ value: purposeSchema, given: z.boolean() });
export const assumptionsSchema = z
  .strictObject({
    purpose: purposeAssumptionSchema,
    audience: assumptionValueSchema,
    platform: assumptionValueSchema,
  });
export type Assumptions = z.infer<typeof assumptionsSchema>;

// Open details the sources lack (guide: consultant duty 2): the action, the
// offer, the price, the period and the proof are asked, never invented. The
// order and the cap of the questions are the reply rules' (guide/checks.ts).
export const OPEN_FIELDS: readonly ['action', 'offer', 'price', 'period', 'proof'] = ['action', 'offer', 'price', 'period', 'proof'];
export type OpenField = (typeof OPEN_FIELDS)[number];

// One numbered question for a field still assumed, or for an open detail. The
// member answers by number or free text in the comment box.
export const questionSchema = z
  .strictObject({
    field: z.enum([...ASSUMPTION_FIELDS, ...OPEN_FIELDS]),
    text: z.string().trim().min(1).max(240),
    // The choices of a decision menu, as plain options the member can pick.
    options: z.array(z.string().trim().min(1).max(80)).max(8).optional(),
  });
export type Question = z.infer<typeof questionSchema>;

export const isOpenField = (f: Question['field']): f is OpenField => OPEN_FIELDS.some((o) => o === f);

// The facts the situational notes depend on that a revision cannot recompute
// (the frozen brief's proof and period); the rest come from the assumptions.
// The draft result carries them and a revision echoes them back, so the notes
// stay current — the service stores nothing.
export const noteFactsSchema = z
  .strictObject({
    proof_supplied: z.boolean(),
    date_named: z.boolean(),
  });
export type NoteFacts = z.infer<typeof noteFactsSchema>;

// What a copy job returns: the versions (three for a fresh draft, one for a
// revision), the assumptions line, the pending questions and the id of the
// prompt version that wrote them. The five copy fields of a version are what
// approval and an image job see.
export interface CopyResult {
  versions: CopyVersion[];
  assumptions: Assumptions;
  // The assumptions line and, after a revision, the scope line, as the reply
  // rules write them (zh-TW briefs only; the data rows are zh-TW text).
  assumptions_line?: string;
  scope_line?: string;
  questions: Question[];
  // The copy fields of a version in the order the output template shows them
  // (guide: template field order), limited to the fields this API carries.
  field_order?: string[];
  // Situational notes of the draft with their title (guide: output template).
  reminders?: { title: string; items: string[] };
  // The title of each version's "you can adjust" block.
  adjust_title?: string;
  // The note facts the frozen brief held; a revision echoes them so the notes
  // are recomputed against the new assumptions.
  note_facts?: NoteFacts;
  // The strategist's conversational reply (port map 2.36): reflect, one insight, what changed, one next step. Absent when the writer gave none; a reply that still needs its repair settles onto the done job a moment later.
  reply?: string;
  prompt_version: string;
}

// The approved copy is the version the member picked. Its canonical form is
// the Markdown the page shows as the final copy and downloads as .md; the
// approval hash is the sha256 of those bytes. The image job refuses a copy
// whose bytes do not hash to the approved value — the only thing the service
// can check while approval stays browser-side.
// A copy field the selected template declares optional may be absent (#136);
// it renders as empty, so an absent field and a blank one hash alike.
export type CopyInput = Pick<CopyDraft, 'headline'> & Partial<CopyDraft>;

export function draftToMarkdown(d: CopyInput): string {
  return [
    `# ${d.headline}`,
    '',
    d.sub ?? '',
    '',
    d.body ?? '',
    '',
    ...(d.selling_points ?? []).map((p) => `- ${p}`),
    '',
    d.cta ?? '',
    '',
  ].join('\n');
}

export function approvedCopyHash(d: CopyInput): string {
  return createHash('sha256').update(draftToMarkdown(d), 'utf8').digest('hex');
}

// Who draws the poster text (X1 #128): 'compose' — the model draws only the
// picture and code places the logo and the text (the default); 'model' —
// the copy text goes into the image prompt and code skips the text layer.
// Code places the logo in both modes.
export type TextMode = 'compose' | 'model';
export const TEXT_MODES: readonly TextMode[] = ['compose', 'model'];

// The post-generation check of a picture against the contents descriptions
// of the products the photos show (intent rule 32, #159). Only products with
// a finding are kept. `status` is code's verdict: clean (nothing found),
// mismatch (something remains after the one self-correction), or unchecked
// (the check call failed or the page never had descriptions to check).
export const MAX_FINDINGS = 20;
const findingTextSchema = z.string().trim().min(1).max(MAX_CONTENT_CHARS);
export const checkFindingSchema = z
  .strictObject({
    product: z.string().trim().min(1).max(MAX_NAME_CHARS),
    missing: z.array(findingTextSchema).max(MAX_FINDINGS),
    extra: z.array(findingTextSchema).max(MAX_FINDINGS),
    count_issues: z.array(findingTextSchema).max(MAX_FINDINGS),
  });
export type CheckFinding = z.infer<typeof checkFindingSchema>;

// The per-run quality rows of the picture check (IM-06, IM-21): each row is
// a named profile with a state — PASS, FAIL, NEEDS_REVIEW (no trustworthy
// product reference, for instance) or NOT_RUN (the row does not apply).
const qualityCheckIdSchema = z.enum([
  'PRODUCT_FIDELITY',
  'MANDATORY_BRAND_ELEMENTS',
  'TEXT_FIDELITY',
  'LANGUAGE_COMPLIANCE',
  'FORBIDDEN_ELEMENTS',
  'FORMAT_COMPLIANCE',
  'PARENT_IMAGE_BINDING',
]);
export const QUALITY_CHECK_IDS = qualityCheckIdSchema.options;
const qualityStateSchema = z.enum(['PASS', 'FAIL', 'NEEDS_REVIEW', 'NOT_RUN']);
export const QUALITY_STATES = qualityStateSchema.options;
export const qualityRowSchema = z
  .strictObject({ id: qualityCheckIdSchema, state: qualityStateSchema });
export type QualityRow = z.infer<typeof qualityRowSchema>;

export const pictureCheckSchema = z
  .strictObject({
    status: z.enum(['clean', 'mismatch', 'unchecked']),
    // True when the picture is the one self-correction's output.
    corrected: z.boolean(),
    findings: z.array(checkFindingSchema).max(MAX_PRODUCTS),
    quality: z.array(qualityRowSchema).max(QUALITY_CHECK_IDS.length).optional(),
  });
export type PictureCheck = z.infer<typeof pictureCheckSchema>;

// One of the three numbered picture changes the menu offers after a poster
// is delivered (IM-17): each is a single variable; the member's free-text
// comment sits beside them.
export const imageSuggestionSchema = z
  .strictObject({
    id: z.enum(['composition', 'light', 'mood']),
    comment: z.string().min(1).max(400),
  });
export type ImageSuggestion = z.infer<typeof imageSuggestionSchema>;

const hashSchema = z.string().regex(/^[0-9a-f]{64}$/, 'a sha256 hex of the approved copy');

// One poster version as the page holds it (the version chain lives in the
// browser; the server stores nothing). `picture` is the raw picture the
// image model returned — not the composed PNG — so a recompose or an edit
// call can reuse it byte for byte. A revision request sends the previous
// version whole.
export const pictureVersionSchema = z
  .strictObject({ id: z.string().min(1).max(40), date: z.string().min(1).max(10), lessons: z.string().min(1).max(300) });
export type PictureVersionRecord = z.infer<typeof pictureVersionSchema>;

export const imageVersionSchema = z
  .strictObject({
    picture: assetSchema,
    copy: jobCopySchema,
    approved_hash: hashSchema,
    format: z.string().min(1).max(40),
    layout: z.string().min(1).max(40),
    // The template that laid this version out (#136). Absent on versions
    // made before templates; they count as the legacy full-bleed layout.
    template: z.string().min(1).max(60).optional(),
    template_version: z.number().int().min(1).optional(),
    text_mode: z.enum(['compose', 'model']),
    // The picture comment that produced this version, and the 1-based
    // index of the version it was based on; null on the first version.
    comment: z.string().max(MAX_COMMENT_CHARS).nullable(),
    parent: z.number().int().min(0).nullable(),
    // Which picture prompt drew this version (rule 28). Absent on versions
    // made before the field existed.
    picture_prompt_version: pictureVersionSchema.optional(),
    // The post-generation check recorded on this version (#159). Absent
    // when the picture was not checked; a recompose echoes it back.
    check: pictureCheckSchema.optional(),
    // The change-menu suggestions the delivery carried (IM-17). Recorded so
    // the page can echo the version round-trip untouched.
    suggestions: z.array(imageSuggestionSchema).max(3).optional(),
  });
export type ImageVersion = z.infer<typeof imageVersionSchema>;

export const imageJobRequestSchema = z
  .strictObject({
    copy: jobCopySchema,
    approved_hash: hashSchema,
    brief: z.string().trim().max(MAX_BRIEF_CHARS).optional(),
    brand_text: z.string().max(MAX_BRAND_TEXT_CHARS),
    provider: z.enum(['gemini', 'openai', 'xai']),
    text_mode: z.enum(['compose', 'model']).optional(),
    // A format id from formats/poster.json; a revision inherits the
    // previous version's format when absent.
    format: z
      .string()
      .min(1)
      .max(40)
      .refine(isFormatId, { error: 'unknown format' })
      .optional(),
    // A template id from templates/ (active only); a revision inherits the
    // previous version's template when absent. A different template or
    // format than the previous version's draws the picture again.
    template: z
      .string()
      .min(1)
      .max(60)
      .refine(isActiveTemplateId, { error: 'unknown template' })
      .optional(),
    logo: assetSchema.optional(),
    // The approved QR image (IM-07): code places its pixels after generation;
    // it never goes to an image model.
    qr: assetSchema.optional(),
    // The member's join link for a template with a QR zone (template 1.4):
    // code draws the QR and reads the poster back. The brand profile's
    // join_link is the fallback.
    join_link: joinLinkSchema.optional(),
    photos: z.array(assetSchema).max(MAX_PHOTOS).optional(),
    // The structured brand profile; when the job does not name a logo or
    // photos itself, the profile's assets are the job's (see the validate
    // node). The job's own fields win over the profile's.
    brand_profile: brandProfileSchema.optional(),
    brand_profile_version: brandProfileVersionSchema.optional(),
    // Stage 2b revisions: `previous` alone recomposes with zero model
    // calls (the member changed copy or format); `previous` + `comment`
    // sends the previous picture to the provider's edit route.
    previous: imageVersionSchema.optional(),
    comment: z.string().trim().min(1).max(MAX_COMMENT_CHARS).optional(),
    // Regions of the previous picture that must stay pixel-identical, as
    // fractions of the frame [x, y, width, height]. Code composites them from
    // the previous picture after the edit; the model is never trusted with it.
    fixed_regions: z
      .array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().gt(0).max(1), z.number().gt(0).max(1)]))
      .min(1)
      .max(4)
      .optional(),
  })
  .refine((r) => r.comment === undefined || r.previous !== undefined, {
    error: 'a picture revision needs the previous version',
  })
  .refine((r) => r.fixed_regions === undefined || (r.previous !== undefined && r.comment !== undefined), {
    error: 'fixed regions need a picture revision',
  })
  .check((ctx) => {
    // The selected template's field declarations decide which copy fields
    // may stay empty; every other field is still required.
    const r = ctx.value;
    const { template } = resolveJobLayout(r, DEFAULT_FORMAT_ID);
    // A code-text-only template (compose_only, template 1.4) draws its own
    // text: its treatment and safe bands exist only in the compose path, so
    // model-text mode is refused plainly rather than silently degrading.
    const mode = r.text_mode ?? r.previous?.text_mode ?? 'compose';
    if (template.compose_only && mode !== 'compose') {
      ctx.issues.push({ code: 'custom', path: ['text_mode'], input: mode, message: 'this template draws its own text' });
    }
    const optional = new Set(template.optional_fields);
    const check = (copy: z.infer<typeof jobCopySchema>, path: (string | number)[]): void => {
      for (const f of COPY_OPTIONAL_CAPABLE) {
        const v = copy[f];
        if ((typeof v === 'string' ? v === '' : v.length === 0) && !optional.has(f)) {
          ctx.issues.push({ code: 'custom', path: [...path, f], input: v, message: `${f} is required by the template` });
        }
      }
    };
    check(r.copy, ['copy']);
    if (r.previous !== undefined) check(r.previous.copy, ['previous', 'copy']);
  });

export type ImageJobRequest = z.infer<typeof imageJobRequestSchema>;

export function parseImageJobRequest(body: unknown): ImageJobRequest | undefined {
  const parsed = imageJobRequestSchema.safeParse(body);
  return parsed.success ? parsed.data : undefined;
}

// Image bytes by magic, for the validate node's mime check.
export function sniffMime(data: Buffer): ImageMime | undefined {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 12 && data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP')
    return 'image/webp';
  return undefined;
}

// A revision request is the draft request plus the version it revises and the
// comment that names the fields to change. The two are a pair: either one
// alone is not a valid request. The version's own label and the current
// assumptions and pending questions travel with it, so the service can carry
// them forward (the service stores nothing).
export const reviseRequestSchema = copyRequestSchema
  .extend({
    previous: draftSchema,
    angle: z.string().trim().min(1).max(MAX_ANGLE_CHARS).optional(),
    feeling: z.string().trim().min(1).max(MAX_FEELING_CHARS).optional(),
    assumptions: assumptionsSchema.optional(),
    questions: z.array(questionSchema).max(3).optional(),
    // The note facts the draft result carried, echoed back so the notes are
    // recomputed against the new assumptions.
    note_facts: noteFactsSchema.optional(),
    // Accepted for versions stored before #155 (they carry `strategy`);
    // ignored — the angle and the feeling took its place.
    strategy: z.unknown().optional(),
    comment: z.string().trim().min(1).max(MAX_COMMENT_CHARS),
  })

export type ReviseRequest = z.infer<typeof reviseRequestSchema>;
export type CopyJobRequest = CopyRequest | ReviseRequest;

export function isReviseRequest(request: CopyJobRequest): request is ReviseRequest {
  return 'comment' in request;
}

export function parseCopyJobRequest(body: unknown): CopyJobRequest | undefined {
  const draft = copyRequestSchema.safeParse(body);
  if (draft.success) return draft.data;
  const revise = reviseRequestSchema.safeParse(body);
  return revise.success ? revise.data : undefined;
}
