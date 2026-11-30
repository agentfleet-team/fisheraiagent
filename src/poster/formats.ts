import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { EXPERT_GUIDE, type PlacementRow } from './expertguide.js';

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
    // The placements row (section 2.27) this format is the canvas of. When the
    // row names a recommended size, the canvas must be that size.
    placement: z.string().min(1).max(80).optional(),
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
  placement?: string;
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
      ...(entry.placement === undefined ? {} : { placement: entry.placement }),
    };
  }
  checkPlacements(formats);
  return { formats, defaultId: parsed.default };
}

// Cross-check the registry against the loaded placements table (IM-11): every
// format must trace to a placement row — by its aspect ratio or its exact
// pixel size — and a row that names a safe area must match the fractions the
// format stores, marked "roughly" as Meta's own word.
export function checkPlacements(formats: Readonly<Record<string, PosterFormat>>, placements: readonly PlacementRow[] = EXPERT_GUIDE.placements): void {
  const rows = placements;
  for (const format of Object.values(formats)) {
    const at = (msg: string): never => {
      throw new Error(`format "${format.id}": ${msg}`);
    };
    const pixels = `${format.canvas.width}x${format.canvas.height}`;
    const ratio = format.picture.aspect;
    const matches = rows.filter(
      (row) =>
        row.ratio === ratio ||
        (row.ratio === 'square' && ratio === '1:1') ||
        row.ratio.includes(pixels) ||
        row.pixels.includes(pixels),
    );
    if (matches.length === 0) at(`no placements row covers ratio ${ratio} or ${pixels}`);
    // A format tied to a named row follows that row's recommended size: the
    // generic ratio match would otherwise accept a stale canvas.
    if (format.placement !== undefined) {
      const named = rows.filter((row) => row.placement.toLowerCase().includes(format.placement?.toLowerCase() ?? ''));
      if (named.length === 0) at(`no placements row is named "${format.placement}"`);
      for (const row of named) {
        const size = /(\d+)x(\d+) recommended/i.exec(row.pixels);
        if (size !== null && `${size[1]}x${size[2]}` !== pixels) {
          at(`canvas ${pixels} is not the "${row.placement}" row's recommended ${size[1]}x${size[2]}`);
        }
      }
    }
    for (const row of matches) {
      const safe = /roughly (\d+)% of the top, (\d+)% of the bottom, and (\d+)% of each side/i.exec(row.other);
      if (safe === null) continue;
      const [top, bottom, side] = [Number(safe[1]) / 100, Number(safe[2]) / 100, Number(safe[3]) / 100];
      const declared = format.safe_area;
      if (declared === undefined || Math.abs(declared.top - top) > 1e-9 || Math.abs(declared.bottom - bottom) > 1e-9 || Math.abs(declared.side - side) > 1e-9) {
        at(`safe_area does not match the "${row.placement}" row (${safe[0]})`);
      }
    }
  }
}

const loaded = loadFormats();
export const FORMATS: Readonly<Record<string, PosterFormat>> = loaded.formats;
export const FORMAT_IDS: readonly string[] = Object.keys(FORMATS);
export const DEFAULT_FORMAT_ID = loaded.defaultId;

export const isFormatId = (id: string): boolean => FORMATS[id] !== undefined;

export function getFormat(id: string | undefined): PosterFormat | undefined {
  return id === undefined ? undefined : FORMATS[id];
}
