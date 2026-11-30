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
    ...(position?.rejected ?? []).map((r) => `rejected idea (never claim): ${r}`),
  ];
  return lines.length === 0 ? [] : ['<position>', ...lines.map((l) => `- ${l}`), '</position>'];
}

// --- the claims check: a rank claim needs a proof item --------------------

// The words of a rank claim. Latin words need a whole-word edge. A phrase of
// ordinary use ("the first trial lesson", "only in March") is not a rank claim.
const RANK_SOURCE = [
  '第一(?![次口眼天步印個杯])',
  '唯一',
  '最強',
  '最棒',
  '最佳',
  '最優',
  '最大',
  '最好(?!是|先|別|不要|能|可以|在)',
  String.raw`(?<![a-z0-9])(?:no\.?\s?1|number\s+(?:one|1))(?![a-z0-9])`,
  String.raw`#1(?![0-9])`,
  String.raw`(?<![a-z])the\s+(?:best|only|top|leading)(?![a-z])`,
  String.raw`(?<![a-z])the\s+first(?:\s+[a-z]+){0,3}\s+(?:in|on)(?![a-z])|(?<![a-z])the\s+first\s+(?:to|and\s+only|choice)(?![a-z])`,
  String.raw`(?<![a-z])(?:best|first)\s+in\s+(?:the\s+)?[a-z]+`,
  String.raw`(?<![a-z])world'?s\s+(?:best|first|only|leading)(?![a-z])`,
];
const rankPattern = (): RegExp => new RegExp(RANK_SOURCE.join('|'), 'giu');

const KEYS: readonly [RegExp, string][] = [
  [/第一/u, '第一'],
  [/唯一/u, '唯一'],
  [/最強|最棒|最佳|最優|最好|\bbest\b/iu, 'best'],
  [/最大/u, '最大'],
  [/no\.?\s?1|number\s+(?:one|1)|#1/iu, 'no1'],
  [/\bonly\b/iu, 'only'],
  [/\b(?:top|leading)\b/iu, 'top'],
  [/\bfirst\b/iu, 'first'],
];

// A hit reduced to the claim it makes, so a proof that says "first" backs
// "the first".
const keyOf = (hit: string): string => KEYS.find(([re]) => re.test(hit))?.[1] ?? hit.toLowerCase();

const rankHits = (text: string): { hit: string; key: string }[] =>
  [...text.normalize('NFKC').matchAll(rankPattern())].map((m) => ({ hit: m[0], key: keyOf(m[0]) }));

// A proof item is a member's own sentence ("voted the first tea shop by ..."),
// so it backs a claim when it holds the claim's word anywhere, not only in the
// shape the claim check looks for.
const proofBacks = (proof: string, key: string): boolean => {
  const own = proof.normalize('NFKC');
  return KEYS.some(([re, k]) => k === key && re.test(own));
};

// The rank claims of `text` that no proof backs, each once.
export function unprovenRankClaims(text: string, proof: readonly string[]): string[] {
  const proofText = proof.join('\n');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const { hit, key } of rankHits(text)) {
    if (proofBacks(proofText, key) || seen.has(key)) continue;
    seen.add(key);
    out.push(hit);
  }
  return out;
}

// The rejected words that a text uses, each once.
export function rejectedWordsIn(text: string, rejected: readonly string[] | undefined): string[] {
  const t = text.normalize('NFKC').toLowerCase();
  return [...new Set((rejected ?? []).filter((w) => t.includes(w.normalize('NFKC').toLowerCase())))];
}
