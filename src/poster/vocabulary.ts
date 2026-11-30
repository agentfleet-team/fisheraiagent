import { FRAME_IDS } from './copyprompt.js';
import { FRAME_LIBRARY } from './guide/frames.js';
import { LIFE_FORCE_8 } from './guide/lf8.js';

// The member-visible leak list, built from the guide data itself: every frame
// name and alias (`hidden` on each library row, plus the three purpose
// frames), every Life Force name, and the rubric words below. A member-visible
// string that holds one is refused unless the member wrote it. A new library
// row or Life Force row extends the list with no edit here.
const RUBRIC_TERMS: readonly string[] = [
  'rubric',
  'framework',
  'blind spot',
  'blind spots',
  'learned want',
  'learned wants',
  'cashvertising',
  'life force',
  'life forces',
  'life force 8',
  'life force eight',
];

export const INTERNAL_TERMS: readonly string[] = [
  ...new Set(
    [
      ...FRAME_IDS.flatMap((id) => (id === '4Ps' ? ['4ps', "4p's"] : [id.toLowerCase()])),
      ...FRAME_LIBRARY.flatMap((f) => f.hidden),
      ...LIFE_FORCE_8.map((f) => f.name.toLowerCase()),
      ...RUBRIC_TERMS,
    ].map((t) => t.trim()),
  ),
].sort((a, b) => b.length - a.length);

const escape = (t: string): string =>
  t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]").replace(/\s+/g, '\\s+').replace(/,/g, ',?');

// Words and codes written as digits (LF8, LF-3, "life force 8") are patterns,
// not rows: the numbers are an internal record.
const CODE_PATTERNS = ['lf\\s*-?\\s*\\d', 'life\\s*force\\s*-?\\s*(?:\\d|eight)'];

export const INTERNAL_TERM_SOURCE = `(?<![\\p{L}\\p{N}])(?:${[...INTERNAL_TERMS.map(escape), ...CODE_PATTERNS].join('|')})(?![\\p{L}\\p{N}])`;
export const internalTermPattern = (flags = 'iu'): RegExp => new RegExp(INTERNAL_TERM_SOURCE, flags);
