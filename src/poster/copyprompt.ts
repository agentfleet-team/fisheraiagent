// The copy guide: one versioned data block shared by every tenant (intent
// rule 22). A brand never forks it; a brand changes the BRIEF and the BRAND
// TEXT, which are the only facts the copy may use.
//
// Change rule: any edit to the guide bumps COPY_PROMPT_VERSION. The version
// id is recorded in every job result (`prompt_version`), so a later change
// can be compared and rolled back. test/poster-copy.test.ts pins the hash of
// this block to the version and fails when the text moves without a bump.

import { PURPOSES, type Purpose } from './contract.js';

export const COPY_PROMPT_VERSION = 'copy-purposes-v1';

// Drew Eric Whitman, Cashvertising: the Life Force 8 core human drives.
// Internal appeal tags — the member never sees the names or the numbers; they
// only shape each version's plain "feeling" phrase.
export const LIFE_FORCE_NAMES: Readonly<Record<number, string>> = {
  1: 'survival and enjoyment of life',
  2: 'food and drink',
  3: 'freedom from fear and pain',
  4: 'romance',
  5: 'comfortable living',
  6: 'being superior or winning',
  7: 'care for loved ones',
  8: 'social approval',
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
    frame_hint: 'Promise (the headline), Picture (the sub and the body let the reader see it), Proof (the selling_points, only what the sources support), Push (the cta is one action)',
    cta_verbs: ['order', 'book', 'buy', 'visit', 'reserve', 'call', 'claim', 'try'],
    bands: { headline: 60, sub: 120, body: 400, cta: 40 },
    identity_line: false,
  },
  social: {
    frame: 'BAB',
    frame_hint: 'Before (the reader\'s current state), After (the better state), Bridge (how this gets them there)',
    cta_verbs: ['share', 'tag', 'comment', 'save', 'follow', 'join'],
    bands: { headline: 50, sub: 90, body: 240, cta: 30 },
    identity_line: false,
  },
  brand: {
    frame: 'AIDA',
    frame_hint: 'Attention (the headline), Interest (the sub), Desire (the body and the selling_points), Action (the cta)',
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
  return `- ${id}: write on ${g.frame} — ${g.frame_hint}.${identity} CTA verbs that fit: ${g.cta_verbs.join(', ')}. Length guide in characters, roughly: headline ${g.bands.headline}, sub ${g.bands.sub}, body ${g.bands.body}, cta ${g.bands.cta}.`;
});

export const COPY_GUIDE_LINES: readonly string[] = [
  'The job has a purpose: conversion (bring people to buy, visit or sign up), social (a post people react to and share) or brand (convey the brand spirit). The purpose picks the writing frame. Frame names are internal — the member never sees them.',
  ...purposeLines,
  'Appeal: pick one or two Life Force 8 drivers the BRIEF and the BRAND TEXT support. They are internal appeal tags — never name or number them to the member:',
  ...Object.entries(LIFE_FORCE_NAMES).map(([id, name]) => `${id} = ${name}`),
  'A driver sets the angle only. It never licenses a fact: a driver does not allow a number, a price, a date, an award, a claim, a name or a link the sources lack.',
  '"angle" names the version\'s approach in plain member words (for example "store visit with friends") — never a frame name, a driver name, a code or a number, and no two versions share a label.',
  '"feeling" is one plain phrase naming the human want the version leans on, shaped by the drivers without naming them.',
  '"life_forces" holds the driver numbers, one or two, for the internal record only.',
];

export const COPY_GUIDE_BLOCK: string = COPY_GUIDE_LINES.join('\n');
