// The industry rows (#241, intent rule 57): every industry is a variable. The
// rows in guides/data/industries.json hold the values the engine reads for a
// brand profile's `industry`: the reply-tone shift, the Life Force defaults,
// the CTA verbs, the menu labels that differ, the mood and composition menu,
// and the claim pack. Code selects a row by the profile's industry id; an
// absent or unknown id reads the `general` row. No row is a fallback for
// another; the general row is the neutral default and is required.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { EXPERT_GUIDE } from './expertguide.js';

const labelSchema = z.object({ zh: z.string().min(1), en: z.string().min(1) }).strict();
const verbsSchema = z.object({
  conversion: z.array(z.string().min(1)).min(1),
  social: z.array(z.string().min(1)).min(1),
  brand: z.array(z.string().min(1)).min(1),
}).strict();

const rowSchema = z.object({
  id: z.string().regex(/^[a-z][a-z-]*$/),
  reply_shift: z.object({ formal: z.number().int().min(-2).max(2), enthusiastic: z.number().int().min(-2).max(2) }).strict(),
  lf_defaults: z.array(z.number().int().min(1).max(8)).max(3),
  cta_verbs: verbsSchema,
  cta_blocked: z.array(z.string().min(1)),
  menu_labels: z.record(z.string().min(1), labelSchema),
  moods: z.array(z.string().min(1)).min(1),
  mood_overrides: z.record(z.string().min(1), z.string().min(1)),
  mood_for_purpose: z.record(z.string().min(1), z.string().min(1)),
  compositions: z.array(z.string().min(1)).min(1),
  check_pack: z.string().min(1).nullable(),
}).strict();

const fileSchema = z.object({ version: z.literal(1), note: z.string().optional(), rows: z.array(rowSchema).min(1) }).strict();

export type IndustryRow = z.infer<typeof rowSchema>;

function loadRows(): readonly IndustryRow[] {
  const path = fileURLToPath(new URL('../../guides/data/industries.json', import.meta.url));
  const file = fileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const ids = file.rows.map((r) => r.id);
  if (new Set(ids).size !== ids.length) throw new Error('guides/data/industries.json: an industry id is listed twice');
  if (!ids.includes('general')) throw new Error('guides/data/industries.json: the neutral general row is missing');
  for (const r of file.rows) {
    for (const id of Object.keys(r.mood_overrides)) {
      if (!r.moods.includes(id)) throw new Error(`guides/data/industries.json: ${r.id} overrides mood ${id}, which the row does not list`);
    }
    // Every preset a row names must exist in the expert guide, and a purpose's
    // default mood must be one the row offers.
    const moodIds = EXPERT_GUIDE.moods.map((m) => m.id);
    const compositionIds = EXPERT_GUIDE.compositions.map((c) => c.id);
    for (const id of r.moods) if (!moodIds.includes(id)) throw new Error(`guides/data/industries.json: ${r.id} lists mood ${id}, which the expert guide does not hold`);
    for (const id of r.compositions) if (!compositionIds.includes(id)) throw new Error(`guides/data/industries.json: ${r.id} lists composition ${id}, which the expert guide does not hold`);
    for (const [purpose, id] of Object.entries(r.mood_for_purpose)) {
      if (!r.moods.includes(id)) throw new Error(`guides/data/industries.json: ${r.id} sets mood ${id} for ${purpose}, which the row does not list`);
    }
  }
  return file.rows;
}

// The rows in file order. INDUSTRY_IDS (contract.ts) is derived from this list.
export const INDUSTRY_ROWS: readonly IndustryRow[] = loadRows();

const BY_ID = new Map<string, IndustryRow>(INDUSTRY_ROWS.map((r) => [r.id, r]));

// The row of a brand profile's industry id, or undefined when the id names no row.
export function industryRowOf(industry: string | undefined): IndustryRow | undefined {
  const key = industry?.trim().toLowerCase();
  return key === undefined ? undefined : BY_ID.get(key);
}

// The row the engine reads for a brand profile's industry: the id's row, or the
// neutral general row when the profile names no id.
export function industryRow(industry: string | undefined): IndustryRow {
  const row = industryRowOf(industry) ?? BY_ID.get('general');
  if (row === undefined) throw new Error('guides/data/industries.json: the general row is missing');
  return row;
}
