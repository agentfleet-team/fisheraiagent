// The positioning procedures and the availability and distinctive-asset
// counterweight (intent rule 49, port map row CP-24, section 2.35). Shared,
// versioned data for every tenant: the rules are rows of the generated guide
// file guides/expert/section-2-35.md (trigger, inputs, output, guard), read here
// and never listed by hand. The member's own words are the only tenant input.
//
// The member never sees a rule id, a method name or the words ladder, rung or
// Sharp: the prompt lines below carry the rows without ids, and every member
// text is a fixed hint in guide/memberhints.ts.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { BrandPosition } from '../contract.js';
import { expertSection } from './expert.js';
import {
  ASSETS_UNUSED_KEY,
  FIND_BUY_MISSING_KEY,
  FLAG_BROAD_AUDIENCE_KEY,
  FLAG_FITS_RIVAL_KEY,
  FLAG_RANK_NO_PROOF_KEY,
  FLAG_TABLE_STAKES_KEY,
  NOT_STABLE_KEY,
} from './memberhints.js';
import { rankClaimsIn, rejectedWordsIn } from './position.js';

const nonEmpty = <T>(a: readonly T[] | undefined): readonly T[] => a ?? [];

export const PROCEDURES_VERSION = 'procedures-v1';

const S235 = expertSection('section-2-35.md');

export interface Procedure {
  id: string;
  rule: string;
  trigger: string;
  inputs: string;
  output: string;
  guard: string;
}

const cells = (line: string): string[] => line.split('|').slice(1, -1).map((c) => c.trim());

// Every row of the table whose first cell is P<n> or S<n>.
export function parseProcedures(body: string): readonly Procedure[] {
  const rows: Procedure[] = [];
  for (const line of body.split('\n')) {
    if (!/^\|\s*[PS]\d+\s*\|/.test(line)) continue;
    const [id, rule, trigger, inputs, output, guard, ...extra] = cells(line);
    if (id === undefined || rule === undefined || trigger === undefined || inputs === undefined || output === undefined || guard === undefined || extra.length > 0 || [id, rule, trigger, inputs, output, guard].some((x) => x === '')) {
      throw new Error(`guides/expert: section 2.35 has a malformed rule row: ${line.slice(0, 60)}`);
    }
    rows.push({ id, rule, trigger, inputs, output, guard });
  }
  return rows;
}

export const PROCEDURES: readonly Procedure[] = parseProcedures(S235);
if (new Set(PROCEDURES.map((p) => p.id)).size !== PROCEDURES.length) throw new Error('guides/expert: section 2.35 repeats a rule id');
// The rules this engine acts on by name; a guide that loses one fails at start.
for (const id of ['P1', 'P2', 'P4', 'P7', 'P8', 'P10', 'P11', 'P13', 'S1', 'S2']) {
  if (!PROCEDURES.some((p) => p.id === id)) throw new Error(`guides/expert: section 2.35 lost the rule ${id}`);
}
const BALANCING = /^Balancing rule: (.+)$/m.exec(S235)?.[1];
if (BALANCING === undefined) throw new Error('guides/expert: section 2.35 lost the balancing rule');

export const procedure = (id: string): Procedure => {
  const p = PROCEDURES.find((x) => x.id === id);
  if (p === undefined) throw new Error(`guides/expert: section 2.35 has no rule ${id}`);
  return p;
};

// A row may point at another row by id ("each through P4"). The writer reads
// the title of that row instead, so no id reaches the prompt.
const plain = (text: string): string =>
  text.replace(/\b([PS]\d+)\b/g, (_, id: string) => procedure(id).rule.replace(/\s*\([^)]*\)/g, '').toLowerCase());

// The row as one internal line for the writer: no id, no title of its own.
const lineOf = (p: Procedure): string => plain(`- When ${p.trigger}: take ${p.inputs}; ${p.output}. Limit: ${p.guard}.`);

// The shared lines of the copy guide. The rows come from the guide; the five
// engine lines say how the writer applies the rows this ticket wires.
export const PROCEDURE_GUIDE_LINES: readonly string[] = [
  'Positioning procedures (internal; never name them, an id, the word ladder, rung or Sharp to the member). Apply a row when its trigger holds and its inputs are given. When an input is missing, skip the row: never guess, never invent a rival or a rank, and never ask the member for it in jargon:',
  ...PROCEDURES.map(lineOf),
  'Balance the brand\'s place in the customer\'s mind with how people find and buy, and with the signs customers already know it by: apply them together at the purpose stage. Neither alone decides the copy.',
  'When the POSITION block holds an address, opening hours or how to order, at least one version carries a find-and-buy line (where to find the business, when it is open or how to order), copied word for word from those lines, whatever the purpose. For a small business with limited capacity this means easy to find and easy to buy, never a push to reach everyone.',
  'When the POSITION block holds a signature phrase or signature marks, every version reuses one or two of them (never all three or more) before it adds a fresh message; the phrase stays word for word and a mark keeps the name the member gave it.',
  'A rank claim keeps its scope in the same sentence: the place, the period or the measure the proof item names. A rank claim without that scope is rewritten as a plain claim the member can verify.',
  'A contrast never names a rival, a brand or a business. Use one verifiable fact about the usual choice, then name what the brand offers instead. The lines marked reasoning only are for your thinking and never appear in the copy.',
  'A red flag or an unstable one-word choice is advice for the member, never a reason to refuse a poster.',
];

// --- code checks on a version ------------------------------------------------

const lower = (t: string): string => t.normalize('NFKC').toLowerCase();

const rivalPhrases = (position: BrandPosition | undefined): string[] => [...(position?.compared === undefined ? [] : [position.compared]), ...nonEmpty(position?.alternatives)];

// A contrast never names a rival: each copy field that holds a rival the member
// named is one plain problem on that field (the repair states the contrast
// through a fact instead).
export function rivalNamedIn(text: string, position: BrandPosition | undefined): string[] {
  return rejectedWordsIn(text, rivalPhrases(position));
}

const holdsAny = (text: string, values: readonly string[]): boolean => values.some((v) => lower(text).includes(lower(v)));

// A find-and-buy line shows one of the availability values. Advisory: the hint
// is shown when none of them appears in the version.
export function findBuyMissing(text: string, position: BrandPosition | undefined): boolean {
  const a = position?.availability;
  const values = [a?.address, a?.hours, a?.order].filter((v): v is string => v !== undefined);
  return values.length > 0 && !holdsAny(text, values);
}

// A version reuses one or two of the distinctive items: none, or more than two,
// is a miss (S2).
export function assetsMisused(text: string, position: BrandPosition | undefined): boolean {
  const d = position?.distinctive;
  const values = [d?.phrase, ...nonEmpty(d?.marks)].filter((v): v is string => v !== undefined);
  if (values.length === 0) return false;
  const used = values.filter((v) => holdsAny(text, [v])).length;
  return used < 1 || used > 2;
}

// The hint keys one version earns, in the order the member reads them. The
// find-and-buy key says this version lacks the line; a job shows it only when
// no version has one.
export function versionProcedureKeys(text: string, position: BrandPosition | undefined): string[] {
  return [...(findBuyMissing(text, position) ? [FIND_BUY_MISSING_KEY] : []), ...(assetsMisused(text, position) ? [ASSETS_UNUSED_KEY] : [])];
}

// --- advice on the position block (red flags and the stop condition) ----------

const flagsSchema = z.strictObject({
  id: z.literal('position-flags'),
  version: z.number().int().min(1),
  date: z.string().min(1),
  note: z.string().min(1),
  broad_audience: z.array(z.string().min(1)).min(1),
  table_stakes: z.array(z.string().min(1)).min(1),
});
const FLAGS_FILE = fileURLToPath(new URL('../../../guides/data/position-flags.json', import.meta.url));
const FLAGS = flagsSchema.parse(JSON.parse(readFileSync(FLAGS_FILE, 'utf8')));
export const POSITION_FLAGS_VERSION = `${FLAGS.id}-v${FLAGS.version}`;

export interface AdviceInput {
  position: BrandPosition | undefined;
  // The names of the audience segments in the brand profile.
  audience: readonly string[];
}

// The advisory keys for a block that has a word: the red flags of the review
// and the stop condition. Nothing without a word, and never a refusal.
export function positionAdviceKeys(input: AdviceInput): string[] {
  const p = input.position;
  const word = p?.word;
  if (p === undefined || word === undefined) return [];
  const w = lower(word).trim();
  const keys: string[] = [];
  if (rivalPhrases(p).some((r) => lower(r).includes(w) || w.includes(lower(r).trim()))) keys.push(FLAG_FITS_RIVAL_KEY);
  if (input.audience.some((a) => holdsAny(a, FLAGS.broad_audience))) keys.push(FLAG_BROAD_AUDIENCE_KEY);
  if (FLAGS.table_stakes.some((t) => lower(t) === w)) keys.push(FLAG_TABLE_STAKES_KEY);
  const proofless = nonEmpty(p.proof).length === 0;
  if (proofless && rankClaimsIn([word, p.ladder ?? ''].join('\n')).length > 0) keys.push(FLAG_RANK_NO_PROOF_KEY);
  // Named alternatives are an input of P2, not a place: until the member says
  // where the brand stands among them, the position is not yet stable.
  const noPlace = p.ladder === undefined;
  const refused = holdsAny(word, nonEmpty(p.rejected));
  if (noPlace || input.audience.length === 0 || refused) keys.push(NOT_STABLE_KEY);
  return keys;
}

const bracketWords = (p: Procedure): string[] => [...p.rule.matchAll(/\(([A-Za-z]+)\)/g)].map((m) => (m[1] ?? '').trim().toLowerCase());

// The bracket words of the rule names (Sharp) are plain English: refused only
// as a label (vocabulary.ts), never inside a sentence.
export const PROCEDURE_LABEL_WORDS: readonly string[] = [...new Set(PROCEDURES.flatMap(bracketWords).filter((t) => t !== ''))];

// The labels of the loaded rows a member never reads (CP-24): the rule ids and
// the rule names without their bracket. They are refused in any position.
export const PROCEDURE_LABELS: readonly string[] = [
  ...new Set(
    PROCEDURES.flatMap((p) => [p.id, p.rule.replace(/\s*\([^)]*\)/g, '')])
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t !== ''),
  ),
];
