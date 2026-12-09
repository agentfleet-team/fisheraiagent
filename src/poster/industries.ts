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
import { EXPERT_GUIDE, lightSpecOk } from './expertguide.js';

const labelSchema = z.object({ zh: z.string().min(1), en: z.string().min(1) }).strict();
const verbsSchema = z.object({
  conversion: z.array(z.string().min(1)).min(1),
  social: z.array(z.string().min(1)).min(1),
  brand: z.array(z.string().min(1)).min(1),
}).strict();

const templateKey = z.string().regex(/^[a-z0-9][a-z0-9-]*$/).max(60);
const promptLine = z.string().min(1).max(300);

const rowSchema = z.object({
  id: z.string().regex(/^[a-z][a-z-]*$/),
  label: labelSchema,
  // The other words a stored tenant industry may hold (#266): UI labels in
  // English and zh, and legacy words. Lowercase and trimmed, like industryRowOf.
  aliases: z.array(z.string().min(1)).max(20),
  reply_shift: z.object({ formal: z.number().int().min(-2).max(2), enthusiastic: z.number().int().min(-2).max(2) }).strict(),
  lf_defaults: z.array(z.number().int().min(1).max(8)).max(3),
  cta_verbs: verbsSchema,
  cta_blocked: z.array(z.string().min(1)),
  // The places a social post's call to action may send people (#271, rule 57); the
  // 2.12 suggestion note fills its [去處] slot from this value.
  cta_destinations: z.string().min(1).max(40),
  // Ids of the term sets in guides/data/vocabulary-sets.json whose terms this industry's
  // delivered copy and reply never hold (#275, rule 57). Empty: no check.
  vocabulary_blocked: z.array(z.string().regex(/^[a-z][a-z-]*$/)).max(8),
  menu_labels: z.record(z.string().min(1), labelSchema),
  // The picture and member wording variables (#242, intent rule 57). The base
  // subject and light are the row's template sentence; a legacy row may hold
  // per-template overrides so an accepted output stays byte-identical.
  subject_kind: z.enum(['product', 'space', 'project site', 'team', 'service']),
  subject: promptLine,
  light: promptLine,
  surface_words: z.array(z.string().min(1).max(80)).min(2).max(8),
  hint_words: labelSchema,
  business_noun: labelSchema,
  // The plural word for the comparable businesses a table-stakes hint names (店家 for food).
  peer_noun: labelSchema,
  // The conversion step member hints name (訂位 for food, 洽詢 for construction).
  action_words: labelSchema,
  // The product-attribute word in the reference rule: today's food output
  // keeps "portion"; industry-neutral rows use "size".
  size_term: z.string().min(1).max(40),
  subject_overrides: z.record(templateKey, promptLine).optional(),
  light_overrides: z.record(templateKey, promptLine).optional(),
  moods: z.array(z.string().min(1)).min(1),
  mood_overrides: z.record(z.string().min(1), z.string().min(1)),
  mood_for_purpose: z.record(z.string().min(1), z.string().min(1)),
  compositions: z.array(z.string().min(1)).min(1),
  check_pack: z.string().min(1).nullable(),
}).strict();

const fileSchema = z.object({ version: z.literal(1), note: z.string().optional(), rows: z.array(rowSchema).min(1) }).strict();

const setsFileSchema = z.object({
  version: z.literal(1),
  note: z.string().optional(),
  sets: z.array(z.object({ id: z.string().regex(/^[a-z][a-z-]*$/), terms: z.array(z.string().min(1)).min(1) }).strict()).min(1),
}).strict();

export type IndustryRow = z.infer<typeof rowSchema>;

// A Latin edge needs a boundary (no letter or digit of any script beside it, so a standalone
// café matches and a longer word does not); a CJK edge matches as written.
const latinEdge = (ch: string | undefined): boolean => ch !== undefined && /[\p{Script=Latin}\p{N}]/u.test(ch);
const escapeRe = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function termPattern(term: string): RegExp {
  const t = term.normalize('NFKC').trim();
  const lead = latinEdge(t.at(0)) ? '(?<![\\p{L}\\p{N}])' : '';
  const tail = latinEdge(t.at(-1)) ? '(?![\\p{L}\\p{N}])' : '';
  return new RegExp(`${lead}${escapeRe(t)}${tail}`, 'iu');
}

export interface BlockedTerm {
  term: string;
  pattern: RegExp;
}

function loadSets(): ReadonlyMap<string, readonly BlockedTerm[]> {
  const path = fileURLToPath(new URL('../../guides/data/vocabulary-sets.json', import.meta.url));
  const file = setsFileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const sets = new Map<string, readonly BlockedTerm[]>();
  for (const set of file.sets) {
    if (sets.has(set.id)) throw new Error(`guides/data/vocabulary-sets.json: set ${set.id} is listed twice`);
    sets.set(set.id, set.terms.map((term) => ({ term, pattern: termPattern(term) })));
  }
  return sets;
}

// The compiled term sets by id; the matching lives in industryvocab.ts.
export const VOCABULARY_SETS = loadSets();

function loadRows(): readonly IndustryRow[] {
  const path = fileURLToPath(new URL('../../guides/data/industries.json', import.meta.url));
  const file = fileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const ids = file.rows.map((r) => r.id);
  if (new Set(ids).size !== ids.length) throw new Error('guides/data/industries.json: an industry id is listed twice');
  if (!ids.includes('general')) throw new Error('guides/data/industries.json: the neutral general row is missing');
  const claimed = new Map<string, string>(file.rows.map((r) => [r.id, r.id]));
  for (const r of file.rows) {
    for (const alias of r.aliases) {
      if (alias !== alias.trim().toLowerCase()) throw new Error(`guides/data/industries.json: ${r.id} alias is not trimmed lowercase`);
      const owner = claimed.get(alias);
      if (owner !== undefined) throw new Error(`guides/data/industries.json: alias ${JSON.stringify(alias)} of ${r.id} is already held by ${owner}`);
      claimed.set(alias, r.id);
    }
  }
  for (const r of file.rows) {
    if (!lightSpecOk(r.light)) throw new Error(`guides/data/industries.json: ${r.id} light does not satisfy the corpus light recipe`);
    for (const [templateId, light] of Object.entries(r.light_overrides ?? {})) {
      if (!lightSpecOk(light)) throw new Error(`guides/data/industries.json: ${r.id} light for ${templateId} does not satisfy the corpus light recipe`);
    }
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
  for (const r of file.rows) {
    for (const id of r.vocabulary_blocked) {
      if (!VOCABULARY_SETS.has(id)) throw new Error(`guides/data/industries.json: ${r.id} names the vocabulary set ${id}, which guides/data/vocabulary-sets.json does not hold`);
    }
  }
  return file.rows;
}

// The rows in file order. INDUSTRY_IDS (contract.ts) is derived from this list.
export const INDUSTRY_ROWS: readonly IndustryRow[] = loadRows();

const BY_ID = new Map<string, IndustryRow>(INDUSTRY_ROWS.map((r) => [r.id, r]));
const BY_ALIAS = new Map<string, IndustryRow>(INDUSTRY_ROWS.flatMap((r) => r.aliases.map((a): [string, IndustryRow] => [a, r])));

// The row id a stored free-text industry names: the id itself or one of the
// row's aliases, matched after trim and lowercase. Undefined for any other word.
export function industryIdOfWord(word: string): string | undefined {
  const key = word.trim().toLowerCase();
  return (BY_ID.get(key) ?? BY_ALIAS.get(key))?.id;
}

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

// The picture wording one template uses. Most industries use one base row;
// food carries per-template overrides only so its accepted output remains
// byte-identical while the wording is data rather than template literals.
export function subjectFor(row: IndustryRow, templateId: string): string {
  return row.subject_overrides?.[templateId] ?? row.subject;
}

export function lightFor(row: IndustryRow, templateId: string): string {
  return row.light_overrides?.[templateId] ?? row.light;
}
