import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isFormatId } from './formats.js';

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
  .object({
    mime_type: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    // Base64 of the image bytes; the decoded-size cap is checked at validate.
    data: z
      .string()
      .min(1)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'asset data must be base64'),
  })
  .strict();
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

export const brandProductSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_NAME_CHARS),
    // What is in or on the product, one line each.
    contents: z.array(z.string().trim().min(1).max(MAX_CONTENT_CHARS)).max(MAX_PRODUCT_CONTENTS),
  })
  .strict();
export type BrandProduct = z.infer<typeof brandProductSchema>;

export const audienceSegmentSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_NAME_CHARS),
    // What they care about, and their pain or fear (owner 08 #26).
    cares: z.string().trim().min(1).max(MAX_AUDIENCE_CHARS).optional(),
    pain: z.string().trim().min(1).max(MAX_AUDIENCE_CHARS).optional(),
  })
  .strict();
export type AudienceSegment = z.infer<typeof audienceSegmentSchema>;

// One main colour per poster plus tints and one accent (owner 09-10 #59):
// up to three brand colours as #rrggbb codes.
const colourSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a #rrggbb colour code');

export const brandPhotoSchema = assetSchema
  .extend({
    // Which product this photo shows — a products[] name. Not enforced
    // against products[]: a dangling link is member data, never a blocker.
    product: z.string().trim().min(1).max(MAX_NAME_CHARS).optional(),
  })
  .strict();
export type BrandPhoto = z.infer<typeof brandPhotoSchema>;

export const brandProfileSchema = z
  .object({
    story: z.string().max(MAX_BRAND_TEXT_CHARS).optional(),
    products: z.array(brandProductSchema).max(MAX_PRODUCTS).optional(),
    audience: z.array(audienceSegmentSchema).max(MAX_AUDIENCE_SEGMENTS).optional(),
    colours: z.array(colourSchema).max(MAX_COLOURS).optional(),
    logo: assetSchema.optional(),
    photos: z.array(brandPhotoSchema).max(MAX_PHOTOS).optional(),
  })
  .strict();
export type BrandProfile = z.infer<typeof brandProfileSchema>;

export const copyRequestSchema = z
  .object({
    brief: z.string().trim().min(1).max(MAX_BRIEF_CHARS),
    brand_text: z.string().max(MAX_BRAND_TEXT_CHARS),
    provider: z.enum(['gemini', 'openai', 'xai']),
    brand_profile: brandProfileSchema.optional(),
  })
  .strict();

export type CopyRequest = z.infer<typeof copyRequestSchema>;

export interface CopyDraft {
  headline: string;
  sub: string;
  body: string;
  selling_points: string[];
  cta: string;
}

export const draftSchema = z
  .object({
    headline: z.string().trim().min(1).max(120),
    sub: z.string().trim().min(1).max(240),
    body: z.string().trim().min(1).max(2000),
    selling_points: z.array(z.string().trim().min(1).max(200)).min(3).max(6),
    cta: z.string().trim().min(1).max(80),
  })
  .strict();

// The copy strategy (stage 3, #150): the framework a draft is built on and the
// one or two Life Force 8 drivers (Whitman, Cashvertising) the brief and the
// brand text support. It travels beside the five copy fields, never inside
// them: the approval hash and the image job see the copy fields only.
export const strategySchema = z
  .object({
    framework: z.literal('AIDA'),
    life_forces: z
      .array(z.number().int().min(1).max(8))
      .min(1)
      .max(2)
      .refine((ids) => new Set(ids).size === ids.length, { message: 'life forces must be distinct' }),
    rationale: z.string().trim().min(1).max(300),
  })
  .strict();
export type Strategy = z.infer<typeof strategySchema>;

// What a copy job returns: the five copy fields, the strategy and the id of
// the prompt version that wrote them. The page splits it before it sends the
// copy fields on to an image job.
export interface CopyResult extends CopyDraft {
  strategy: Strategy;
  prompt_version: string;
}

// The approved copy is the version the member picked. Its canonical form is
// the Markdown the page shows as the final copy and downloads as .md; the
// approval hash is the sha256 of those bytes. The image job refuses a copy
// whose bytes do not hash to the approved value — the only thing the service
// can check while approval stays browser-side.
export function draftToMarkdown(d: CopyDraft): string {
  return [`# ${d.headline}`, '', d.sub, '', d.body, '', ...d.selling_points.map((p) => `- ${p}`), '', d.cta, ''].join(
    '\n',
  );
}

export function approvedCopyHash(d: CopyDraft): string {
  return createHash('sha256').update(draftToMarkdown(d), 'utf8').digest('hex');
}

// Who draws the poster text (X1 #128): 'compose' — the model draws only the
// picture and code places the logo and the text (the default); 'model' —
// the copy text goes into the image prompt and code skips the text layer.
// Code places the logo in both modes.
export type TextMode = 'compose' | 'model';
export const TEXT_MODES: readonly TextMode[] = ['compose', 'model'];

const hashSchema = z.string().regex(/^[0-9a-f]{64}$/, 'a sha256 hex of the approved copy');

// One poster version as the page holds it (the version chain lives in the
// browser; the server stores nothing). `picture` is the raw picture the
// image model returned — not the composed PNG — so a recompose or an edit
// call can reuse it byte for byte. A revision request sends the previous
// version whole.
export const pictureVersionSchema = z
  .object({ id: z.string().min(1).max(40), date: z.string().min(1).max(10), lessons: z.string().min(1).max(300) })
  .strict();
export type PictureVersionRecord = z.infer<typeof pictureVersionSchema>;

export const imageVersionSchema = z
  .object({
    picture: assetSchema,
    copy: draftSchema,
    approved_hash: hashSchema,
    format: z.string().min(1).max(40),
    layout: z.string().min(1).max(40),
    text_mode: z.enum(['compose', 'model']),
    // The picture comment that produced this version, and the 1-based
    // index of the version it was based on; null on the first version.
    comment: z.string().max(MAX_COMMENT_CHARS).nullable(),
    parent: z.number().int().min(0).nullable(),
    // Which picture prompt drew this version (rule 28). Absent on versions
    // made before the field existed.
    picture_prompt_version: pictureVersionSchema.optional(),
  })
  .strict();
export type ImageVersion = z.infer<typeof imageVersionSchema>;

export const imageJobRequestSchema = z
  .object({
    copy: draftSchema,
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
      .refine(isFormatId, { message: 'unknown format' })
      .optional(),
    logo: assetSchema.optional(),
    photos: z.array(assetSchema).max(MAX_PHOTOS).optional(),
    // The structured brand profile; when the job does not name a logo or
    // photos itself, the profile's assets are the job's (see the validate
    // node). The job's own fields win over the profile's.
    brand_profile: brandProfileSchema.optional(),
    // Stage 2b revisions: `previous` alone recomposes with zero model
    // calls (the member changed copy or format); `previous` + `comment`
    // sends the previous picture to the provider's edit route.
    previous: imageVersionSchema.optional(),
    comment: z.string().trim().min(1).max(MAX_COMMENT_CHARS).optional(),
  })
  .strict()
  .refine((r) => r.comment === undefined || r.previous !== undefined, {
    message: 'a picture revision needs the previous version',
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
// alone is not a valid request.
export const reviseRequestSchema = copyRequestSchema
  .extend({
    previous: draftSchema,
    // The strategy of `previous`; absent for a version made before stage 3.
    strategy: strategySchema.optional(),
    comment: z.string().trim().min(1).max(MAX_COMMENT_CHARS),
  })
  .strict();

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

// The model's answer to a revision: only the fields the comment names, with
// their new text. The code merges them onto the previous version, so every
// other field stays byte-identical.
export const revisionPatchSchema = z
  .object({
    changes: draftSchema.partial().refine((c) => Object.keys(c).length > 0, {
      message: 'changes must name at least one field',
    }),
    // Present only when the comment asks to change the strategy.
    strategy: strategySchema.optional(),
  })
  .strict();

export type RevisionPatch = z.infer<typeof revisionPatchSchema>;
