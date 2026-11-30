// The copy guide: one versioned data block shared by every tenant (intent
// rule 22). A brand never forks it; a brand changes the BRIEF and the BRAND
// TEXT, which are the only facts the copy may use.
//
// Change rule: any edit to the guide bumps COPY_PROMPT_VERSION. The version
// id is recorded in every job result (`prompt_version`), so a later change
// can be compared and rolled back. test/poster-copy.test.ts pins the hash of
// this block to the version and fails when the text moves without a bump.

import { PURPOSES, type Purpose } from './contract.js';
import { BLIND_SPOTS, BLIND_SPOTS_VERSION } from './guide/blindspots.js';
import { FRAME_LIBRARY, FRAMES_VERSION } from './guide/frames.js';
import {
  LEARNED_WANTS,
  LEARNED_WANTS_NOTE,
  LF8_DEFINITION,
  LF8_SELECTION_RULES,
  LF8_VERSION,
  LIFE_FORCE_8,
} from './guide/lf8.js';

export const COPY_PROMPT_VERSION = 'copy-guide-v1a';

// The data modules under ./guide carry their own version ids. The prompt
// version above moves with every edit to this block or to any of them; the
// ids below are recorded so a later change can say which data moved.
export const GUIDE_DATA_VERSIONS: Readonly<Record<string, string>> = {
  lf8: LF8_VERSION,
  frames: FRAMES_VERSION,
  blindspots: BLIND_SPOTS_VERSION,
};

export type FrameId = '4Ps' | 'BAB' | 'AIDA';
export const FRAME_IDS: readonly FrameId[] = ['4Ps', 'BAB', 'AIDA'];

// The purpose picks the frame (#155): conversion writes on 4Ps, social on
// BAB, brand on AIDA plus one identity line. The frame name, the CTA verbs
// and the length bands are guide data — shared by every tenant, internal to
// the prompt. Bands are hints in the prompt, not a delivery gate.
export interface PurposeGuide {
  frame: FrameId;
  // One line that tells the model how the frame maps to the copy fields.
  frame_hint: string;
  cta_verbs: readonly string[];
  // Rough character guides per field for this purpose.
  bands: { headline: number; sub: number; body: number; cta: number };
  // A brand-purpose body carries one line that says who the brand is.
  identity_line: boolean;
}

export const PURPOSE_GUIDE: Readonly<Record<Purpose, PurposeGuide>> = {
  conversion: {
    frame: '4Ps',
    frame_hint: 'the headline is the Promise, the sub and the body are the Picture, the selling_points are the Proof (only what the sources support), the cta is the Push (one action)',
    cta_verbs: ['order', 'book', 'buy', 'visit', 'reserve', 'call', 'claim', 'try'],
    bands: { headline: 60, sub: 120, body: 400, cta: 40 },
    identity_line: false,
  },
  social: {
    frame: 'BAB',
    frame_hint: 'the sub holds the Before, the headline the After, the body the Bridge',
    cta_verbs: ['share', 'tag', 'comment', 'save', 'follow', 'join'],
    bands: { headline: 50, sub: 90, body: 240, cta: 30 },
    identity_line: false,
  },
  brand: {
    frame: 'AIDA',
    frame_hint: 'the headline is the Attention, the sub the Interest, the body and the selling_points the Desire, the cta the Action',
    cta_verbs: ['discover', 'see', 'visit', 'meet', 'learn', 'explore'],
    bands: { headline: 60, sub: 120, body: 320, cta: 40 },
    identity_line: true,
  },
};

// The frame a purpose writes on — a fixed mapping, so the check can record
// it without trusting the model's word for it.
export const FRAME_OF: Readonly<Record<Purpose, FrameId>> = Object.freeze({
  conversion: PURPOSE_GUIDE.conversion.frame,
  social: PURPOSE_GUIDE.social.frame,
  brand: PURPOSE_GUIDE.brand.frame,
});

const purposeLines: readonly string[] = PURPOSES.map((id) => {
  const g = PURPOSE_GUIDE[id];
  const identity = g.identity_line ? ' Add one line in the body that says who the brand is.' : '';
  return `- ${id}: write on ${g.frame}; the frame's definition is in the library below. Field map: ${g.frame_hint}.${identity} CTA verbs that fit: ${g.cta_verbs.join(', ')}. Length guide in characters, roughly: headline ${g.bands.headline}, sub ${g.bands.sub}, body ${g.bands.body}, cta ${g.bands.cta}.`;
});

const lifeForceLines: readonly string[] = LIFE_FORCE_8.map(
  (f) => `${f.id} = ${f.name}. Use when ${f.use_when}. Avoid when ${f.avoid_when}.`,
);

const learnedLines: readonly string[] = [
  `Secondary appeals (internal, optional, supporting only, never the lead): ${LEARNED_WANTS.map((w) => w.name).join('; ')}. ${LEARNED_WANTS_NOTE}`,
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
];

export const COPY_GUIDE_BLOCK: string = COPY_GUIDE_LINES.join('\n');
