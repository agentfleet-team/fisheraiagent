// The position base (intent rule 49, port map row CP-23, section 2.34): the
// brand's place in the customer's mind comes before the message. Shared,
// versioned data for every tenant; the member's own words are the only
// tenant input (the brand profile `position` block). The member never sees
// the method name, a ladder or a rung: the copy and the hints use plain words.
//
// This module reads the generated guide file guides/expert/section-2-34.md,
// refuses to load when the parts the engine relies on are gone, and holds the
// engine-side lines: the reasoning order, the claim rule, the prompt block of
// the member's position and the code checks (an unproven rank claim, a
// rejected word).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { BrandPosition, BrandProfile } from '../contract.js';
import { expertSection } from './expert.js';

export const POSITION_VERSION = 'position-v1';

const S234 = expertSection('section-2-34.md');
for (const part of [
  '| category |',
  '| ladder position |',
  '| the one word |',
  '| proof |',
  '| rejected words |',
  'position (the one word) -> purpose (2.4) -> appeal (Life Force or learned want, 2.1/2.2/2.33) -> frame (2.3) -> copy',
  'this version drifts from your position',
]) {
  if (!S234.includes(part)) throw new Error(`guides/expert: section 2.34 lost "${part}"`);
}

// The member's position as source lines. They are brand facts, in the member's
// words: the fact check and the proof check count them with the BRAND TEXT.
// The rejected words are not facts to state and are left out.
export function positionSourceLines(position: BrandPosition | undefined): string[] {
  if (position === undefined) return [];
  return [
    ...(position.category === undefined ? [] : [`category: ${position.category}`]),
    ...(position.ladder === undefined ? [] : [`where the brand stands: ${position.ladder}`]),
    ...(position.word === undefined ? [] : [`the one word: ${position.word}`]),
    ...(position.proof ?? []).map((p) => `proof: ${p}`),
    ...availabilityLines(position),
    ...distinctiveLines(position),
  ];
}

// How people find and buy (CP-24, S1) and the signs customers know the brand
// by (S2), in the member's words. They are brand facts the copy may state.
export function availabilityLines(position: BrandPosition | undefined): string[] {
  const a = position?.availability;
  if (a === undefined) return [];
  return [
    ...(a.address === undefined ? [] : [`address: ${a.address}`]),
    ...(a.hours === undefined ? [] : [`opening hours: ${a.hours}`]),
    ...(a.order === undefined ? [] : [`how to order: ${a.order}`]),
  ];
}

export function distinctiveLines(position: BrandPosition | undefined): string[] {
  const d = position?.distinctive;
  if (d === undefined) return [];
  return [...(d.phrase === undefined ? [] : [`signature phrase: ${d.phrase}`]), ...(d.marks ?? []).map((m) => `signature mark: ${m}`)];
}

// What customers compare the brand with: lines for the writer's reasoning only.
// They are not facts to state, so they stay out of the source text, and a rival
// the copy names is a plain problem (CP-24, P8).
export function reasoningLines(position: BrandPosition | undefined): string[] {
  if (position === undefined) return [];
  return [
    ...(position.compared === undefined ? [] : [`customers compare us with (reasoning only, never name it in the copy): ${position.compared}`]),
    ...(position.alternatives ?? []).map((a) => `alternative the customer names (reasoning only, never name it in the copy): ${a}`),
  ];
}

// The one word the scorer judges a version against.
export const positionWord = (profile: BrandProfile | undefined): string | undefined => profile?.position?.word;

export const positionProof = (profile: BrandProfile | undefined): string[] => [...(profile?.position?.proof ?? [])];

// The shared lines of the copy guide: the order of reasoning and the claim
// rule. The member's own values travel in the <position> block of the prompt.
export const POSITION_GUIDE_LINES: readonly string[] = [
  'Position comes before the message. When the POSITION block is present, reason in this order for every poster: the one word, then the purpose, then the appeal, then the frame, then the copy.',
  'The one word is the idea the brand wants customers to remember. The single-minded proposition of the brief expresses it, and each version carries it or implies it in the headline, the sub headline or a proof line. The three versions may reach it by different routes; none may drop it.',
  'A brand poster carries the one word and the identity line. A social poster shows the one word in a scene. A conversion poster adds the proof.',
  'The category is what customers call this kind of business. When the brand has no proof for a rank, write the category plainly instead of a rank.',
  'A first, only, best or No. 1 claim, and any ranking claim, appears only when a proof item holds it. Without a proof item, state the category and never a rank. Never invent a rank, a comparison or a rival.',
  'Never claim an idea listed as rejected. Prefer one clear word over several; a brand that claims many things owns none.',
  'Never say position, positioning, ladder or rung in any text the member reads.',
];

// The member's position as a prompt block, or no lines when the profile holds
// none.
export function positionPromptLines(position: BrandPosition | undefined): string[] {
  const lines = [
    ...positionSourceLines(position),
    ...reasoningLines(position),
    ...(position?.rejected ?? []).map((r) => `rejected idea (never claim): ${r}`),
  ];
  return lines.length === 0 ? [] : ['<position>', ...lines.map((l) => `- ${l}`), '</position>'];
}

// --- the claims check: a rank claim needs a proof item --------------------

// The words of a rank claim are versioned data (guides/data/rank-terms.json):
// plain words and patterns for terms with an ordinary-use exception ("the first
// trial lesson", "only in March" are not rank claims). A term is added to the
// file, never to this module.
const rankTermsSchema = z.strictObject({
  id: z.literal('rank-terms'),
  version: z.number().int().min(1),
  date: z.string().min(1),
  note: z.string().min(1),
  words: z.array(z.string().min(1)),
  patterns: z.array(z.string().min(1)),
});
const RANK_FILE = fileURLToPath(new URL('../../../guides/data/rank-terms.json', import.meta.url));
const RANK_TERMS = rankTermsSchema.parse(JSON.parse(readFileSync(RANK_FILE, 'utf8')));
export const RANK_TERMS_VERSION = `${RANK_TERMS.id}-v${RANK_TERMS.version}`;
const escapeWord = (w: string): string => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A Latin word is bounded by Latin letters and digits; a CJK word needs no edge.
const wordSource = (w: string): string => {
  const ascii = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9]/.test(c);
  return `${ascii(w.at(0)) ? '(?<![A-Za-z0-9])' : ''}${escapeWord(w)}${ascii(w.at(-1)) ? '(?![A-Za-z0-9])' : ''}`;
};
const RANK_SOURCE = [...RANK_TERMS.patterns, ...RANK_TERMS.words.map(wordSource)];
// Fail at load on a pattern that does not compile.
new RegExp(RANK_SOURCE.join('|'), 'giu');
const rankPattern = (): RegExp => new RegExp(RANK_SOURCE.join('|'), 'giu');

// The rank claims a text makes, each phrase once. Whether a proof item supports
// a claim is a question of meaning: the claims judge (score.ts) reads the claim
// and the proof items. Code only finds the rank words.
export function rankClaimsIn(text: string): string[] {
  const seen = new Map<string, string>();
  for (const m of text.normalize('NFKC').matchAll(rankPattern())) {
    const key = m[0].toLowerCase();
    if (!seen.has(key)) seen.set(key, m[0]);
  }
  return [...seen.values()];
}

// The method terms of the guide (section 2.34), read from its text: the name of
// the base in the heading and its Chinese name, the ladder of the profile row,
// and the rung. The Chinese rendering of the ladder is its own word.
const named = /([A-Za-z]+) \(([^()]*?)([\p{Script=Han}]{2,})\)/u.exec(S234);
const heading = named?.[1];
const han = named?.[3];
const ladder = /\|\s*([a-z]+) position\s*\|/.exec(S234)?.[1];
export const METHOD_TERMS: readonly string[] = [
  ...new Set(
    [heading, heading === undefined ? undefined : 'position', han, ladder, /\b(rung)s?\b/.exec(S234)?.[1], ...(ladder === undefined ? [] : ['階梯', '阶梯'])]
      .filter((t): t is string => t !== undefined)
      .map((t) => t.toLowerCase()),
  ),
];
for (const must of ['positioning', 'ladder', 'rung', '定位']) {
  if (!METHOD_TERMS.includes(must)) throw new Error(`guides/expert: section 2.34 lost the term "${must}"`);
}

// The rejected words that a text uses, each once.
export function rejectedWordsIn(text: string, rejected: readonly string[] | undefined): string[] {
  const t = text.normalize('NFKC').toLowerCase();
  return [...new Set((rejected ?? []).filter((w) => t.includes(w.normalize('NFKC').toLowerCase())))];
}
