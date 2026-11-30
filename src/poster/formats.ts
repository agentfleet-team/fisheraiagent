import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// The format registry: a format is a canvas (pixels) and the picture ratio to
// ask the model for. Everything else about a layout — zones, text sizes,
// backing — is per template and per format in templates/*.json (#136). The
// registry is validated at load, so a malformed file fails startup, not a job.

const aspectSchema = z.enum(['4:5', '9:16', '1:1', '3:2']);
export type PosterAspect = z.infer<typeof aspectSchema>;
const RATIO: Record<PosterAspect, [number, number]> = { '4:5': [4, 5], '9:16': [9, 16], '1:1': [1, 1], '3:2': [3, 2] };

export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const formatEntrySchema = z
  .object({
    label: z.string().min(1).max(80),
    canvas: z.object({ width: z.number().int().min(200).max(4096), height: z.number().int().min(200).max(4096) }).strict(),
    aspect: aspectSchema,
    // Placement safe area as canvas fractions — Meta's own word is "roughly",
    // so the fractions are marked so and never stored as a pixel box (#183).
    safe_area: z
      .object({
        top: z.number().min(0).max(0.5),
        bottom: z.number().min(0).max(0.5),
        side: z.number().min(0).max(0.5),
        roughly: z.literal(true),
      })
      .strict()
      .optional(),
    // 'crop' lets the canvas differ from the asked aspect: the compose node
    // covers the canvas and crops the overflow (a placement that is itself a
    // crop, e.g. 2500x1686 from a 3:2 picture).
    fit: z.enum(['crop']).optional(),
  })
  .strict();

const dataSchema = z
  .object({
    default: z.string(),
    formats: z.record(z.string().regex(SLUG).max(40), formatEntrySchema),
  })
  .strict();

export interface PosterFormat {
  id: string;
  label: string;
  canvas: { width: number; height: number };
  picture: { aspect: PosterAspect };
  safe_area?: { top: number; bottom: number; side: number; roughly: true };
  fit?: 'crop';
}

const FORMATS_PATH = fileURLToPath(new URL('../../formats/poster.json', import.meta.url));

function loadFormats(): { formats: Record<string, PosterFormat>; defaultId: string } {
  const parsed = dataSchema.parse(JSON.parse(readFileSync(FORMATS_PATH, 'utf8')));
  if (parsed.formats[parsed.default] === undefined) {
    throw new Error(`formats/poster.json: default "${parsed.default}" has no entry`);
  }
  const formats: Record<string, PosterFormat> = {};
  for (const [id, entry] of Object.entries(parsed.formats)) {
    const [w, h] = RATIO[entry.aspect];
    if (entry.fit !== 'crop' && entry.canvas.width * h !== entry.canvas.height * w) {
      throw new Error(`formats/poster.json: "${id}" canvas does not match aspect ${entry.aspect}`);
    }
    formats[id] = {
      id,
      label: entry.label,
      canvas: entry.canvas,
      picture: { aspect: entry.aspect },
      ...(entry.safe_area === undefined ? {} : { safe_area: entry.safe_area }),
      ...(entry.fit === undefined ? {} : { fit: entry.fit }),
    };
  }
  return { formats, defaultId: parsed.default };
}

const loaded = loadFormats();
export const FORMATS: Readonly<Record<string, PosterFormat>> = loaded.formats;
export const FORMAT_IDS: readonly string[] = Object.keys(FORMATS);
export const DEFAULT_FORMAT_ID = loaded.defaultId;

export const isFormatId = (id: string): boolean => FORMATS[id] !== undefined;

export function getFormat(id: string | undefined): PosterFormat | undefined {
  return id === undefined ? undefined : FORMATS[id];
}
