import { FRAME_IDS } from './copyprompt.js';
import { BLIND_SPOTS } from './guide/blindspots.js';
import { RUBRIC_ROW_IDS } from './guide/checks.js';
import { COPY_CHECKLIST } from './guide/copychecks.js';
import { expertSection, HOOKS, VARIANT_FORMULAS } from './guide/expert.js';
import { FRAME_LIBRARY } from './guide/frames.js';
import { METHOD_TERMS } from './guide/position.js';
import { PROCEDURE_LABELS, PROCEDURE_LABEL_WORDS } from './guide/procedures.js';
import { LEARNED_WANTS, LIFE_FORCE_8 } from './guide/lf8.js';
import { RAW_MENU_CODES } from './guide/menulabels.js';
import { PURPOSES } from './contract.js';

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
  // The method of the position base (2.34): a label only; ordinary use of the
  // words stays allowed (see METHOD_TERMS).
];

// The name the guide prints for a row is its `id`; a CamelCase id also reads as
// words ("MessyMiddle" -> "messy middle"), and "4Ps" also as "4p's".
export const frameNames = (id: string): string[] => {
  const words = id.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return [...new Set([id.toLowerCase(), words, ...(id === '4Ps' ? ['4ps', "4p's"] : [])])];
};

// A hook code and a variant formula code is internal too. The hook words that
// are also plain words ("question", "ease") are refused only when written as
// the code: "<hook> hook". A hook written with a hyphen and a formula code are
// refused as written, and with the hyphen read as a space.
const hookTerms = (h: string): string[] => [...new Set([`${h} hook`, `${h.replace(/-/g, ' ')} hook`, ...(h.includes('-') ? [h, h.replace(/-/g, ' ')] : [])])];

export const INTERNAL_TERMS: readonly string[] = [
  ...new Set(
    [
      ...FRAME_IDS.flatMap(frameNames),
      ...FRAME_LIBRARY.flatMap((f) => [...frameNames(f.id), ...f.hidden]),
      ...BLIND_SPOTS.map((b) => b.id.toLowerCase()),
      ...LIFE_FORCE_8.map((f) => f.name.toLowerCase()),
      ...HOOKS.flatMap((h) => hookTerms(h.toLowerCase())),
      ...VARIANT_FORMULAS.map((f) => f.toLowerCase()),
      ...RUBRIC_TERMS,
      // The rubric row ids of the guide (2.11) and the scorer's rows are internal.
      ...RUBRIC_ROW_IDS,
      // The checklist row ids (S5, K1, B1 ...) of the loaded copy checklist are internal too.
      ...COPY_CHECKLIST.map((r) => r.id),
      // The labels of the positioning procedures (2.35): ids and rule names. Plain words (sharp, ladder) are label-only (methodLabelProblem).
      ...PROCEDURE_LABELS,
    ].map((t) => t.trim()),
  ),
].sort((a, b) => b.length - a.length);

const escape = (t: string): string =>
  t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]").replace(/\s+/g, '\\s+').replace(/,/g, ',?');

// Words and codes written as digits (LF8, LF-3, "life force 8") are patterns,
// not rows: the numbers are an internal record.
const ASCII_BOUND = (source: string): string => `(?<![A-Za-z0-9])${source}(?![A-Za-z0-9])`;
const CODE_PATTERNS = ['lf\\s*-?\\s*\\d', 'life\\s*force\\s*-?\\s*(?:\\d|eight)'];

// The owner names of the eight and of the nine learned wants (求生存, 享受美食 ...)
// are ordinary phrases a member may read, so only their use as a label is
// refused (see LABEL_SOURCE). The owner's labels for the groups are never
// ordinary copy: they are read from the owner section (the two-character
// qualifier before 原力, "生命" and "加分"), plus 八大, and are refused in any
// text, the member's own words included. So is a numbered label ("第3原力",
// "原力3"), also beside CJK text. A bare 原力 is refused unless the member wrote it.
const GROUP_QUALIFIERS: readonly string[] = [
  ...new Set([...expertSection('section-2-33.md').matchAll(/(\p{Script=Han}{2})原力/gu)].map((m) => m[1] ?? '').filter((q) => q !== '')),
];
if (!GROUP_QUALIFIERS.includes('生命') || !GROUP_QUALIFIERS.includes('加分')) throw new Error('vocabulary: the owner section no longer names the group labels');
const NUMBER = '[0-9０-９一二三四五六七八九十]+';
const HARD_LABEL_PATTERNS = [
  ...[...GROUP_QUALIFIERS, '八大'].map((q) => `${q}原力`),
  `第\\s*${NUMBER}\\s*(?:項|个|個|大)?\\s*原力`,
  `原力\\s*[-#]?\\s*${NUMBER}`,
  // The English numbered labels are strategy labels too, never member copy.
  ...CODE_PATTERNS.map(ASCII_BOUND),
];
// The method terms of the position base are strategy labels. A generated
// member-visible string that IS such a label ("Positioning", "Ladder", "定位"),
// or names one after a prefix and a separator ("Method: Positioning",
// "行銷方法：定位", "策略 - 定位"), is refused; the same word inside a sentence
// is ordinary copy. The terms are read from the guide (METHOD_TERMS).
const methodTerm = `(?:${[...METHOD_TERMS, ...PROCEDURE_LABEL_WORDS].map(escape).join('|')})`;
const methodLabelPattern = `^[\\p{P}\\s]*(?:[^:：=|｜–—\\-\\n]{1,30}[:：=|｜–—\\-]\\s*)?${methodTerm}[\\p{P}\\s]*$`;
export const methodLabelProblem = (text: string): string | undefined => {
  const t = text.normalize('NFKC').trim();
  return new RegExp(methodLabelPattern, 'iu').test(t) ? `"${t}" is internal vocabulary — use plain words` : undefined;
};

export const HARD_LABEL_SOURCE = HARD_LABEL_PATTERNS.join('|');
export const hardLabelPattern = (flags = 'iu'): RegExp => new RegExp(HARD_LABEL_SOURCE, flags);

// A term is a whole word at its edges. A Latin or digit edge is bounded by
// Latin letters and digits only, so a code written beside CJK text
// ("請補上3.aida的段落") is found; any other edge is bounded by any letter or digit.
const edgeIsAscii = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9]/.test(c);
const before = (term: string): string => (edgeIsAscii(term.at(0)) ? '(?<![A-Za-z0-9])' : '(?<![\\p{L}\\p{N}])');
const after = (term: string): string => (edgeIsAscii(term.at(-1)) ? '(?![A-Za-z0-9])' : '(?![\\p{L}\\p{N}])');

// An explicit framework label followed by a loaded hook code or label. The
// labels are the framework names; the codes come from the data. A plain word
// that equals a code ("Curiosity") is not a label.
const LABEL_WORDS = ['hook', 'frame', 'formula', 'aida', 'lf8', 'life\\s*force'];
const labelCodes = [...HOOKS, ...VARIANT_FORMULAS, ...FRAME_IDS, ...FRAME_LIBRARY.map((f) => f.id), ...LIFE_FORCE_8.map((f) => f.name), ...LIFE_FORCE_8.map((f) => f.owner.owner_name), ...LEARNED_WANTS.map((w) => w.owner.owner_name)]
  .map((c) => c.toLowerCase().trim())
  .filter((c) => c !== '')
  .sort((a, b) => b.length - a.length);
export const LABEL_SOURCE = `(?<![A-Za-z0-9])(?:${LABEL_WORDS.join('|')})\\s*[:：=\\-–]\\s*(?:${labelCodes.map((c) => `${escape(c)}${after(c)}`).join('|')})`;

const termSource = (t: string): string => `${before(t)}${escape(t)}${after(t)}`;

// Whole-word ownership check matching detection boundaries: an ASCII edge must
// not be adjacent to another ASCII letter or digit, so 'STPencils' never owns
// 'STP' and an owned 'SWOT' excuses only 'SWOT'.
export function sourceOwnsTerm(memberSource: string, term: string): boolean {
  const t = term.normalize('NFKC').trim();
  if (t === '') return false;
  const lead = edgeIsAscii(t.at(0)) ? '(?<![A-Za-z0-9])' : '';
  const tail = edgeIsAscii(t.at(-1)) ? '(?![A-Za-z0-9])' : '';
  return new RegExp(`${lead}${escape(t)}${tail}`, 'iu').test(memberSource.normalize('NFKC'));
}

// A frame's plain-word codes (`codes` on a library row: the audience
// temperature levels) are refused only written as a code — a bracketed tag
// like "（warm）" hung on a value. The plain word ("a warm cup") is ordinary
// copy, so the words never join INTERNAL_TERMS themselves.
const TAG_CODES = [...new Set(FRAME_LIBRARY.flatMap((f) => f.codes ?? []))];
const TAGGED_CODE = TAG_CODES.length === 0 ? '' : `[(\\[（【]\\s*(?:${TAG_CODES.map(escape).join('|')})\\s*[)\\]）】]`;

export const INTERNAL_TERM_SOURCE = `${[...INTERNAL_TERMS.map(termSource), ...CODE_PATTERNS.map(ASCII_BOUND), HARD_LABEL_SOURCE, '原力', ...(TAGGED_CODE === '' ? [] : [TAGGED_CODE])].join('|')}|${LABEL_SOURCE}`;
export const internalTermPattern = (flags = 'iu'): RegExp => new RegExp(INTERNAL_TERM_SOURCE, flags);

// A menu option or a purpose code is internal vocabulary when a member reads it
// as the label of a choice. The codes come from the label table, which is read
// against the loaded menus, plus the purpose ids. A platform's own name is not
// a code. A label is the whole text of the option; a word inside a sentence is
// not checked.
const RAW_OPTION_CODES: ReadonlySet<string> = new Set([...RAW_MENU_CODES, ...PURPOSES].map((c) => c.toLowerCase()));
export function optionLabelProblem(label: string): string | undefined {
  return RAW_OPTION_CODES.has(label.normalize('NFKC').trim().toLowerCase()) ? `"${label.trim()}" is an internal option code — use the plain label` : undefined;
}
