import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { Provider } from './contract.js';
import type { PosterAspect } from './formats.js';

// The picture guide is versioned shared data (agentfleet-team/fisheraiagent#182):
// the realism and edit rules, the reference and text rules, and each image
// provider's size and quality knobs live in guides/picture-guide.json. The
// prompt renderers (imageprompt.ts) and the provider adapters
// (imagemodels.ts) read it; neither holds a rule of its own. A malformed file
// fails startup or the test that loads it, never a job.

const text = z.string().min(1).max(600);
// A placeholder left in a prompt gets drawn (curly or square brackets).
const PLACEHOLDER = /\{[^}]*\}|\[[^\]]*\]/;
const prose = text.refine((s) => !PLACEHOLDER.test(s), { message: 'placeholder left in guide text' });
const aspectKeys = z.enum(['4:5', '9:16', '1:1', '3:2']);
const byAspect = <T extends z.ZodTypeAny>(value: T) =>
  z.object({ '4:5': value, '9:16': value, '1:1': value, '3:2': value }).strict();
const ratio = (size: string): number => {
  const [w, h] = size.split('x').map(Number);
  return (w ?? 0) / (h ?? 1);
};

const openaiSchema = z
  .object({
    endpoint_with_photos: z.literal('edits'),
    quality: z.enum(['low', 'medium', 'high', 'auto']),
    // Vendor: higher complexity when layout decisions are left open (a fresh
    // picture), low for a targeted edit.
    complexity: z.object({ generate: z.enum(['low', 'medium', 'high']), edit: z.enum(['low', 'medium', 'high']) }).strict(),
    // The images[] limit of the edits endpoint.
    max_references: z.number().int().min(1).max(16),
    sizes: byAspect(z.string().regex(/^\d+x\d+$/)),
    legal: z
      .object({
        max_edge: z.number().int(),
        multiple: z.number().int(),
        max_ratio: z.number(),
        min_pixels: z.number().int(),
        max_pixels: z.number().int(),
      })
      .strict(),
  })
  .strict()
  .superRefine((p, ctx) => {
    for (const key of aspectKeys.options) {
      const size = p.sizes[key];
      const [w = 0, h = 0] = size.split('x').map(Number);
      const { legal } = p;
      const legalSize =
        w % legal.multiple === 0 &&
        h % legal.multiple === 0 &&
        Math.max(w, h) <= legal.max_edge &&
        w * h >= legal.min_pixels &&
        w * h <= legal.max_pixels &&
        Math.max(w, h) <= legal.max_ratio * Math.min(w, h);
      if (!legalSize) ctx.addIssue({ code: 'custom', message: `openai size ${size} for ${key} is not a legal size` });
      const [a = 1, b = 1] = key.split(':').map(Number);
      if (Math.abs(ratio(size) - a / b) > 0.001) ctx.addIssue({ code: 'custom', message: `openai size ${size} is not ${key}` });
    }
  });

const guideSchema = z
  .object({
    id: z.literal('picture-guide'),
    version: z.number().int().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    result_first: prose,
    realism: z
      .object({
        target: prose,
        register: prose,
        register_positive: prose,
        depth: prose,
        mood: prose,
        mood_narrative: prose,
        light_fallback: prose,
        authentic: prose,
        avoid: z.array(prose).min(1),
        camera_cue: prose,
        camera_appearance: prose,
        backdrop_context: prose,
        surface_cues: prose,
        grain_lead: prose,
      })
      .strict(),
    marks: z
      .object({
        no_object_marks: prose,
        positive_surfaces: prose,
        surfaces_tail: prose,
        surfaces_tail_label: prose,
        negative_wording: prose,
        qr: prose,
        product_label: prose,
        product_label_positive: prose,
        negatives: z.array(prose).min(1),
        english_clause: prose,
        language_positive: prose,
        no_object_marks_with_label: prose,
        qr_blank: prose,
        qr_blank_positive: prose,
      })
      .strict(),
    palette: z.object({ lead: prose, tints: prose, accent: prose }).strict(),
    text: z.object({ model_mode: prose, inline_lead: prose, compact_model: prose, offer_hierarchy: prose }).strict(),
    references: z
      .object({
        numbering: prose,
        placeholders: text,
        photo: prose,
        previous: prose,
        paired_tail: prose,
        preserve_openai: prose,
        preserve_gemini: prose,
        // The missing-product fact for the positive-only renderer (xAI); the
        // other providers keep the reference rule's own negative wording.
        no_product_positive: prose,
      })
      .strict(),
    edit: z
      .object({
        one_change: prose,
        keep: z.array(prose).min(1),
        pixel_exact: prose,
        clean_source: prose,
        // One change per provider edit: a comment with more is split, and the
        // rest folds into the last pass.
        max_changes: z.number().int().min(1).max(5),
      })
      .strict(),
    providers: z
      .object({
        openai: openaiSchema,
        gemini: z
          .object({
            // The uppercase K is required: lowercase is rejected upstream.
            image_size: z.string().regex(/^[124]K$/),
            // Every attached image is an object image (limit 10 of 14 total).
            max_references: z.number().int().min(1).max(10),
            // Thinking is always on; the provider default (medium) applies
            // to ordinary scenes and this level to complex ones.
            complex: z
              .object({
                thinking_level: z.enum(['minimal', 'medium', 'high']),
                min_references: z.number().int().min(1),
                min_items: z.number().int().min(1),
              })
              .strict(),
            aspect_ratio: byAspect(z.string().regex(/^\d+:\d+$/)),
          })
          .strict(),
        xai: z
          .object({
            quality: z.enum(['low', 'medium', 'auto']),
            // Vendor: up to five source images for one edit.
            max_references: z.number().int().min(1).max(5),
            resolution: z.enum(['1k', '2k']),
            aspect_ratio: byAspect(z.string().regex(/^\d+:\d+$/)),
            // xAI has no 4:5: it draws the nearest ratio and code crops.
            crop_to_requested: z.boolean(),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

export type PictureGuide = z.infer<typeof guideSchema>;

export function parsePictureGuide(raw: unknown): PictureGuide {
  return guideSchema.parse(raw);
}

const GUIDE_FILE = fileURLToPath(new URL('../../guides/picture-guide.json', import.meta.url));

export function loadPictureGuide(file: string = GUIDE_FILE): PictureGuide {
  try {
    return parsePictureGuide(JSON.parse(readFileSync(file, 'utf8')));
  } catch (err) {
    throw new Error(`guides/picture-guide.json: ${err instanceof Error ? err.message : 'unreadable'}`);
  }
}

export const PICTURE_GUIDE: Readonly<PictureGuide> = loadPictureGuide();

// The aspect a provider is actually asked to draw, as [width, height]
// (IM-21: the delivered picture's ratio is compared with what was asked —
// xAI's nearest 3:4 for a 4:5 request, not the requested 4:5).
export function askedAspect(provider: Provider, aspect: PosterAspect): [number, number] {
  const p = PICTURE_GUIDE.providers[provider];
  const raw = 'sizes' in p ? p.sizes[aspect] : p.aspect_ratio[aspect];
  const [a = 1, b = 1] = raw.split(/[x:]/).map(Number);
  return [a, b];
}
