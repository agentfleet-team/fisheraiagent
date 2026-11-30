// The character guides for Latin briefs (guide row 2.9: "keep the current
// character bands for Latin briefs"). A CJK brief uses the ideograph bands read
// from guides/expert; every other brief keeps these. Shared by every tenant.
// The three purposes use the frame the expert guide names for each; the field
// maps, CTA verbs and character bands below are the guide data this module owns.

import type { Purpose } from '../contract.js';

export const LATIN_VERSION = 'latin-guide-v1';

export interface LatinPurposeGuide {
  // One line that tells the model how the frame maps to the copy fields.
  frame_hint: string;
  cta_verbs: readonly string[];
  // Rough character guides per field for this purpose.
  bands: { headline: number; sub: number; body: number; cta: number };
  // A brand-purpose body carries one line that says who the brand is.
  identity_line: boolean;
}

export const LATIN_GUIDE: Readonly<Record<Purpose, LatinPurposeGuide>> = {
  conversion: {
    frame_hint: 'the headline is the Promise, the sub and the body are the Picture, the selling_points are the Proof (only what the sources support), the cta is the Push (one action)',
    cta_verbs: ['order', 'book', 'buy', 'visit', 'reserve', 'call', 'claim', 'try'],
    bands: { headline: 60, sub: 120, body: 400, cta: 40 },
    identity_line: false,
  },
  social: {
    frame_hint: 'the sub holds the Before, the headline the After, the body the Bridge',
    cta_verbs: ['share', 'tag', 'comment', 'save', 'follow', 'join'],
    bands: { headline: 50, sub: 90, body: 240, cta: 30 },
    identity_line: false,
  },
  brand: {
    frame_hint: 'the headline is the Attention, the sub the Interest, the body and the selling_points the Desire, the cta the Action',
    cta_verbs: ['discover', 'see', 'visit', 'meet', 'learn', 'explore'],
    bands: { headline: 60, sub: 120, body: 320, cta: 40 },
    identity_line: true,
  },
};
