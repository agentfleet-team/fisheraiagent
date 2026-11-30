// The avoid rule of each Life Force row as a check (port map section 2.33,
// CP-22). The rule text is read from the generated guide file; this module
// only holds the word patterns that let code see a breach. Two breaches block
// the version (an invented fact, a minor in a romance appeal); every other
// breach is a plain hint for the member and never withholds a version.
//
// A row with no pattern is a row only a reader can judge; the scorer rows
// already cover it. Every row id below must exist in the loaded guide table.

import { OWNER_LF8 } from './expert.js';

export interface AvoidProblems {
  // Withholds the draft: the repair call gets one try.
  block: string[];
  // Shown to the member as a plain hint.
  hints: string[];
}

interface Detector {
  // Words that make the breach visible. A breach counts only when the copy
  // holds one and the member's own sources do not.
  copy: RegExp;
  // `block` marks the two breaches that withhold; the rest are hints.
  block: boolean;
  // A word the member's sources must hold for the appeal to be fitting at
  // all (the avoid rule "using it when the brief names no relationship").
  needs?: RegExp;
}

const MINOR = /兒童|小孩|孩子|幼兒|幼童|未成年|青少年|少年|少女|\b(?:child|children|kid|kids|minor|teen|teens|teenager|underage)\b/iu;

const DETECTORS: Readonly<Record<number, readonly Detector[]>> = {
  1: [{ copy: /治療|治癒|療效|根治|醫療|\b(?:cure|cures|heal|heals|treatment)\b/iu, block: false }],
  3: [{ copy: /致命|恐怖|危險|後果不堪|\b(?:deadly|danger|dangerous|terrifying)\b/iu, block: false }],
  4: [
    { copy: MINOR, block: true },
    { copy: /性愛|裸露|情色|\b(?:sexy|nude|erotic)\b/iu, block: false },
  ],
  6: [
    { copy: /最好|最強|第一名|唯一|No\.?\s?1|\b(?:best|only|number one)\b/iu, block: false },
    { copy: /比不上|輸給|其他(?:家|品牌)|競爭對手|\b(?:competitors?|inferior)\b/iu, block: false },
  ],
  7: [{ copy: /愧疚|虧欠|對不起|失職|不買.{0,8}後悔|\b(?:guilt|guilty|neglect)\b/iu, block: false }],
  8: [{ copy: /好評|五星|星評|口碑|萬人|千人|顧客說|\b(?:reviews?|rated|testimonials?|stars?)\b/iu, block: true }],
};

// A romance appeal needs a relationship in the member's own words.
const RELATIONSHIP = /情侶|伴侶|約會|夫妻|戀人|兩個人|兩人|\b(?:couple|couples|date|romantic|partner|anniversary)\b/iu;

for (const id of Object.keys(DETECTORS)) {
  if (!OWNER_LF8.some((r) => String(r.id) === id)) throw new Error(`guide/lfavoid: Life Force ${id} is not in the loaded guide`);
}

const avoidRuleOf = (id: number): string => OWNER_LF8.find((r) => r.id === id)?.avoid_rule ?? '';

// `copy` is the member-visible text of one version; `own` is the brief plus
// the brand text, the facts the copy may use.
export function lifeForceAvoidProblems(lead: number | undefined, copy: string, own: string): AvoidProblems {
  const out: AvoidProblems = { block: [], hints: [] };
  if (lead === undefined) return out;
  const rule = avoidRuleOf(lead);
  for (const d of DETECTORS[lead] ?? []) {
    if (d.block && d.copy === MINOR) {
      if (MINOR.test(copy) || MINOR.test(own)) out.block.push('the romance appeal is used where a minor is named; lead with another appeal');
      continue;
    }
    const hit = d.copy.exec(copy);
    if (hit !== null && !d.copy.test(own)) {
      const text = `the copy may break this rule: ${rule}`;
      if (d.block) out.block.push(`${text} ("${hit[0]}" is not in the brief or the brand text)`);
      else out.hints.push(text);
    }
  }
  if (lead === 4 && !RELATIONSHIP.test(own)) out.hints.push(`the brief names no relationship; ${rule}`);
  return out;
}
