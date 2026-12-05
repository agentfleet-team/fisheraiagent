// The copy guide: one versioned data block shared by every tenant (intent
// rule 22). A brand never forks it; a brand changes the BRIEF and the BRAND
// TEXT, which are the only facts the copy may use.
//
// Change rule: any edit to the guide bumps COPY_PROMPT_VERSION. The version
// id is recorded in every job result (`prompt_version`), so a later change
// can be compared and rolled back. test/poster-copy.test.ts pins the hash of
// this block to the version and fails when the text moves without a bump.

import { PURPOSES } from './contract.js';
import { EXPERT_PROMPT_LINES, EXPERT_VERSION, FRAME_OF, HOOKS, MAX_FAB, VARIANT_FORMULAS } from './guide/expert.js';
import { CHECKS_PROMPT_LINES, CHECKS_VERSION } from './guide/checks.js';
import { COPY_CHECKLIST_VERSION } from './guide/copychecks.js';
import { LATIN_GUIDE, LATIN_VERSION } from './guide/latin.js';
import { BLIND_SPOTS, BLIND_SPOTS_VERSION } from './guide/blindspots.js';
import { POSITION_GUIDE_LINES, POSITION_VERSION } from './guide/position.js';
import { PROCEDURES_VERSION, PROCEDURE_GUIDE_LINES } from './guide/procedures.js';
import { FRAME_LIBRARY, FRAMES_VERSION } from './guide/frames.js';
import { REPLY_GUIDE_LINES, REPLY_STYLE_VERSION } from './guide/replystyle.js';
import {
  LEARNED_WANTS,
  LEARNED_WANTS_NOTE,
  LF8_DEFINITION,
  LF8_SELECTION_RULES,
  LF8_VERSION,
  LIFE_FORCE_8,
} from './guide/lf8.js';

export const COPY_PROMPT_VERSION = 'copy-guide-v1k';

// The data modules under ./guide carry their own version ids. The prompt
// version above moves with every edit to this block or to any of them; the
// ids below are recorded so a later change can say which data moved.
export const GUIDE_DATA_VERSIONS: Readonly<Record<string, string>> = {
  lf8: LF8_VERSION,
  frames: FRAMES_VERSION,
  blindspots: BLIND_SPOTS_VERSION,
  expert: EXPERT_VERSION,
  checks: CHECKS_VERSION,
  checklist: COPY_CHECKLIST_VERSION,
  latin: LATIN_VERSION,
  position: POSITION_VERSION,
  procedures: PROCEDURES_VERSION,
  reply: REPLY_STYLE_VERSION,
};

export { FRAME_IDS, FRAME_OF, type FrameId } from './guide/expert.js';

// The purpose picks the frame, the CTA verbs and the length bands. All three
// come from the expert guide files (guides/expert, read by guide/expert.ts);
// nothing about them is written here.
const purposeLines: readonly string[] = [
  `The purposes are ${PURPOSES.join(', ')}. The frame each purpose writes on is in the "Frame instructions" row below; the frame's definition is in the library further down.`,
  ...EXPERT_PROMPT_LINES,
  ...CHECKS_PROMPT_LINES,
  'Latin briefs keep the character guides below. A CJK brief uses the ideograph bands in the guide data rows above:',
  ...PURPOSES.map((id) => {
    const g = LATIN_GUIDE[id];
    const identity = g.identity_line ? ' Add one line in the body that says who the brand is.' : '';
    return `- ${id}: write on ${FRAME_OF[id]}; the frame's definition is in the library below. Field map: ${g.frame_hint}.${identity} CTA verbs that fit: ${g.cta_verbs.join(', ')}. Length guide in characters, roughly: headline ${g.bands.headline}, sub ${g.bands.sub}, body ${g.bands.body}, cta ${g.bands.cta}.`;
  }),
  `Hook menu (internal): each version names one hook from ${HOOKS.join(', ')} in "hook".`,
  `Variant slots (internal): each version names one formula from ${VARIANT_FORMULAS.join(', ')} in "formula", and the three formulas differ. The formula shapes the approach, never a fact.`,
  'Brief: the reply holds a "brief" object with "proposition", "offer" and "period" (each {"value", "given"}; empty "value" with given=false when the sources lack it) and "proof" ({"items": [], "given"}; every item is a verbatim fragment of the BRIEF or the BRAND TEXT, and the list is empty when no proof was supplied).',
  `Selling points: each version holds up to ${MAX_FAB} {"feature", "benefit", "source", "quote"} objects. "source" is REQUEST when the quote is in the BRIEF and BRAND when it is in the BRAND TEXT. "quote" is a verbatim fragment of that source and "feature" is a verbatim fragment of the quote. Give none when the sources hold nothing to quote. A quote matches the source byte for byte: same letters, same case, same spaces.`,
  'Open questions (internal): when the sources lack offer details, the price or the period, never invent them. List each as an entry of "open_questions" with "field" (offer, price or period) and one short "text" the member can answer. Together with "questions" there are at most three.',
];

const lifeForceLines: readonly string[] = LIFE_FORCE_8.map(
  (f) =>
    `${f.id} = ${f.name}. Use when ${f.use_when}. Avoid when ${f.avoid_when}. Owner name ${f.owner.owner_name}; brief cue: ${f.owner.brief_cue}; avoid rule: ${f.owner.avoid_rule}.`,
);

const learnedLines: readonly string[] = [
  `Secondary appeals (internal, optional, supporting only, never the lead). A version adds at most one, as a number in "learned_want": ${LEARNED_WANTS.map((w, i) => `${i + 1} = ${w.name} (owner name ${w.owner.owner_name}; pairs with ${w.owner.pairs_with.join(', ')})`).join('; ')}. ${LEARNED_WANTS_NOTE}`,
  'Choose the lead driver from the owner brief cues above: the cue that the BRIEF and the BRAND TEXT match most directly. Add one learned want only when it supports the lead and its cue is in the BRIEF; put the "how to add it" move of the owner row into the copy. The headline leads with the lead driver.',
];

const frameLines: readonly string[] = FRAME_LIBRARY.map(
  (f) =>
    `- ${f.id}: ${f.definition}. Use when ${f.use_when}. Guardrail: ${f.guardrail}.${f.confidence_note === undefined ? '' : ` Confidence: ${f.confidence_note}.`}`,
);

const blindSpotLines: readonly string[] = BLIND_SPOTS.filter((b) => b.applies_to.includes('copy')).map(
  (b) => `- ${b.rule}${b.confidence_note === undefined ? '' : ` (Confidence: ${b.confidence_note}.)`}`,
);

export const COPY_GUIDE_LINES: readonly string[] = [
  'The job has a purpose: conversion (bring people to buy, visit or sign up), social (a post people react to and share) or brand (convey the brand spirit). The purpose picks the writing frame. Frame names are internal — the member never sees them.',
  ...purposeLines,
  ...POSITION_GUIDE_LINES,
  ...PROCEDURE_GUIDE_LINES,
  ...REPLY_GUIDE_LINES,
  `Frame library (internal). The purpose sets the main frame above. Take an angle from another frame when the audience or the circumstance in the BRIEF calls for it, and give each of the three versions a different approach. A frame never licenses a fact:`,
  ...frameLines,
  `Appeal: lead each version with one of the Life Force 8 drivers (${LF8_DEFINITION.toLowerCase().replace(/\.$/, '')}). They are internal appeal tags — never name or number them to the member:`,
  ...lifeForceLines,
  ...LF8_SELECTION_RULES,
  ...learnedLines,
  'A driver sets the angle only. It never licenses a fact: a driver does not allow a number, a price, a date, an award, a claim, a name or a link the sources lack.',
  'Professional checks you apply for the member, who may not know them. Never ask the member about them and never name them:',
  ...blindSpotLines,
  '"angle" names the version\'s approach in plain member words (for example "store visit with friends") — never a frame name, a driver name, a code or a number, and no two versions share a label.',
  '"feeling" is one plain phrase naming the human want the version leans on, shaped by the drivers without naming them.',
  '"life_forces" holds the driver numbers, one or two, for the internal record only. The first number is the driver the headline leads with.',
  '"learned_want" (optional, one number from 1 to 9) records the one learned want the version adds, for the internal record only.',
];

export const COPY_GUIDE_BLOCK: string = COPY_GUIDE_LINES.join('\n');
