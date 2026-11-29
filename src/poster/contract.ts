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

// Stage of the page (intent rule 6). Stage 1a knows the first two.
export type Stage = 'empty' | 'copy';
export const STAGES: readonly Stage[] = ['empty', 'copy'];

export const MAX_BRIEF_CHARS = 4000;
export const MAX_BRAND_TEXT_CHARS = 50_000;

export const copyRequestSchema = z
  .object({
    brief: z.string().trim().min(1).max(MAX_BRIEF_CHARS),
    brand_text: z.string().max(MAX_BRAND_TEXT_CHARS),
    provider: z.enum(['gemini', 'openai', 'xai']),
  })
  .strict();

export type CopyRequest = z.infer<typeof copyRequestSchema>;

export function parseCopyRequest(body: unknown): CopyRequest | undefined {
  const parsed = copyRequestSchema.safeParse(body);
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
  .object({
    headline: z.string().trim().min(1).max(120),
    sub: z.string().trim().min(1).max(240),
    body: z.string().trim().min(1).max(2000),
    selling_points: z.array(z.string().trim().min(1).max(200)).min(3).max(6),
    cta: z.string().trim().min(1).max(80),
  })
  .strict();
