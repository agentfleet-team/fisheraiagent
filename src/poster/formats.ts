import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// Poster formats are layout data, not code (#131). formats/poster.json holds
// one entry per format: canvas size, the logo box, the text zone, the safe
// margins and the font sizes, all in canvas pixels. The compose node reads
// the record; adding a format is a data change only — the entry below is
// validated at load, so a malformed file fails startup, not a job.

const positive = z.number().gt(0);
const nonNegative = z.number().min(0);

const formatEntrySchema = z
  .object({
    label: z.string().min(1).max(80),
    // The layout variant this format draws with (for example 'lower-third').
    layout: z.string().regex(/^[a-z0-9-]{1,40}$/),
    canvas: z.object({ width: z.number().int().min(200).max(4096), height: z.number().int().min(200).max(4096) }).strict(),
    logo: z.object({ x: nonNegative, y: nonNegative, side: positive }).strict(),
    // Safe margins: the text block keeps `margin` off the sides and `bottom`
    // off the lower edge.
    margin: nonNegative,
    bottom: nonNegative,
    // The text block may take at most this fraction of the canvas height.
    text_zone: z.number().gt(0).lt(1),
    // What the picture prompt and the provider request need: the ratio to
    // ask for (must match the canvas) and where the text zone sits.
    picture: z.object({ aspect: z.enum(['4:5', '9:16']), text_area: z.enum(['lower']) }).strict(),
    sizes: z.object({ headline: positive, sub: positive, body: positive, cta: positive }).strict(),
    gaps: z
      .object({ sub: nonNegative, points_first: nonNegative, points: nonNegative, body: nonNegative, cta: nonNegative })
      .strict(),
  })
  .strict();

const dataSchema = z
  .object({
    default: z.string(),
    formats: z.record(z.string().regex(/^[a-z0-9-]{1,40}$/), formatEntrySchema),
  })
  .strict();

export type PosterFormat = z.infer<typeof formatEntrySchema> & { id: string };

const FORMATS_PATH = fileURLToPath(new URL('../../formats/poster.json', import.meta.url));

function loadFormats(): { formats: Record<string, PosterFormat>; defaultId: string } {
  const parsed = dataSchema.parse(JSON.parse(readFileSync(FORMATS_PATH, 'utf8')));
  if (parsed.formats[parsed.default] === undefined) {
    throw new Error(`formats/poster.json: default "${parsed.default}" has no entry`);
  }
  const formats: Record<string, PosterFormat> = {};
  for (const [id, entry] of Object.entries(parsed.formats)) {
    const [w, h] = entry.picture.aspect === '4:5' ? [4, 5] : [9, 16];
    if (entry.canvas.width * h !== entry.canvas.height * w) {
      throw new Error(`formats/poster.json: "${id}" canvas does not match picture.aspect ${entry.picture.aspect}`);
    }
    formats[id] = { id, ...entry };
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
