import { z } from 'zod';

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

// Stage of the page (intent rule 6). Stage 1 knows the first three.
export type Stage = 'empty' | 'copy' | 'approved';
export const STAGES: readonly Stage[] = ['empty', 'copy', 'approved'];

export const MAX_BRIEF_CHARS = 4000;
export const MAX_BRAND_TEXT_CHARS = 50_000;
export const MAX_COMMENT_CHARS = 1000;

export const copyRequestSchema = z
  .object({
    brief: z.string().trim().min(1).max(MAX_BRIEF_CHARS),
    brand_text: z.string().max(MAX_BRAND_TEXT_CHARS),
    provider: z.enum(['gemini', 'openai', 'xai']),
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

// A revision request is the draft request plus the version it revises and the
// comment that names the fields to change. The two are a pair: either one
// alone is not a valid request.
export const reviseRequestSchema = copyRequestSchema
  .extend({
    previous: draftSchema,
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
  })
  .strict();

export type RevisionPatch = z.infer<typeof revisionPatchSchema>;
