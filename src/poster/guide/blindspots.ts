// Professional blind spots (port map row CP-06): rules a marketing
// consultant applies for a member who does not know them. The member is
// never asked about these and never sees the ids. `applies_to` says which
// part of the engine reads the rule: copy rules go into the copy guide
// block, image rules into the picture guide, setup rules into the setup
// checklist. The id numbering follows the source. Port map section 2.6 omits B4 on
// purpose (it is a messaging-channel example size, not a generic rule), so
// the ids skip B4.

import type { Confidence } from './lf8.js';

export const BLIND_SPOTS_VERSION = 'blindspots-v2';

export type BlindSpotZone = 'copy' | 'image' | 'setup';

export interface BlindSpot {
  id: string;
  rule: string;
  applies_to: readonly BlindSpotZone[];
  source: string;
  // Absent when the source gives no label for the row.
  confidence?: Confidence;
  // The source's qualification of the label, shown with the rule.
  confidence_note?: string;
}

export const BLIND_SPOTS: readonly BlindSpot[] = [
  {
    id: 'B1',
    rule: 'A Google Business Profile photo is JPG or PNG, 10 KB to 5 MB, recommended 720x720, minimum 250x250, in focus, well lit, with no significant alterations and no excessive filters. The photo should represent reality. Do not claim 1200x900 is the official post size.',
    applies_to: ['image', 'setup'],
    source: 'src-gbp-photo',
    confidence: 'HIGH',
  },
  {
    id: 'B2',
    rule: 'For answer engines, keep the brand name, address, hours and offer factual and consistent, because an answer can only cite what is true. Do not write keyword-stuffed copy for them. Do not quote a click-through lift.',
    applies_to: ['copy'],
    source: 'src-geo',
    confidence: 'LOW',
  },
  {
    id: 'B3',
    rule: 'Use a review sentence or a customer photo only when the member pastes the real one and confirms the rights. Never invent a star count, a quote, or a "customers say".',
    applies_to: ['copy'],
    source: 'src-reviews',
    confidence: 'HIGH',
    confidence_note: 'HIGH only in part',
  },
  {
    id: 'B5',
    rule: 'Never print a festival name on a date calculated from memory. Ask the member for the date, or read the official holiday calendar. If the sentence has no date, decide there is no festival and tell the member that is what you decided.',
    applies_to: ['copy'],
    source: 'src-festival-dates',
  },
  {
    id: 'B6',
    rule: 'A crossed-out price, an "original price" or a percentage off may appear only if the member supplied both numbers. Never anchor against an invented price.',
    applies_to: ['copy'],
    source: 'src-price-anchoring',
  },
  {
    id: 'B7',
    rule: 'Show the product the member named, in its real colour. Do not make it redder or the portion larger than it is.',
    applies_to: ['image'],
    source: 'src-gbp-photo',
    confidence: 'HIGH',
  },
  {
    id: 'B8',
    rule: 'For short video or a story, the first frame still has to carry the one proposition. An Instagram Stories image shows for 5 to 16 seconds.',
    applies_to: ['copy', 'image'],
    source: 'src-video-hooks',
    confidence: 'HIGH',
  },
  {
    id: 'B9',
    rule: 'Legibility comes from one short headline, large type and plain contrast. Legal lines and the address are set in layout after the image, not painted small by the model. Do not invent a point size or a contrast ratio as law.',
    applies_to: ['image'],
    source: 'src-legibility',
  },
  {
    id: 'B10',
    rule: 'Advertising law judges the whole presentation: name, text, image, symbol, visual and audio, not the headline alone.',
    applies_to: ['copy', 'image'],
    source: 'src-ad-law',
    confidence: 'HIGH',
  },
  {
    id: 'B11',
    rule: 'Do not write a line that diagnoses the reader. Write about the product and the scene. Do not enforce the retired "20% text" rule.',
    applies_to: ['copy'],
    source: 'src-platform-text',
    confidence: 'LOW',
  },
  {
    id: 'B12',
    rule: 'Each conversion poster gets one QR and one campaign name, composited after generation, pointing at the action the member chose. Never fill in a "good click-through" number.',
    applies_to: ['image', 'setup'],
    source: 'src-measurement',
  },
  {
    id: 'B13',
    rule: 'For print, ask which paper. Do not invent a bleed in millimetres. Keep the headline inside a quiet margin.',
    applies_to: ['image'],
    source: 'src-print',
  },
  {
    id: 'B14',
    rule: 'For Threads, say the pixel spec is unverified and ask. Do not copy the Instagram ad spec across.',
    applies_to: ['image'],
    source: 'src-threads-size',
  },
  {
    id: 'B15',
    rule: 'Scarcity only with a confirmed count or a confirmed last sitting. Show a customer\'s face only with a confirmation the member records.',
    applies_to: ['copy', 'image'],
    source: 'src-scarcity',
  },
];
