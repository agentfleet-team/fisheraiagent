// The expert guide, read as data (intent rules 43-46). The text under
// guides/expert/ is copied verbatim by a script from the port map; this module
// never writes guide content. It loads seven sections, refuses a file whose body
// no longer matches the sha256 in guides/expert/index.json, and reads the menus
// and numbers the engine checks against out of those files:
//   2.4  purpose playbooks (CP-04)        2.5  brief fields (CP-05)
//   2.9  hooks, frame lines, variant formulas, field rules, CJK bands, CTA
//        prefixes and verbs, claim patterns (CP-10, CP-11, CP-12)
//   2.10 generation rules (CP-13)         2.14 consultant duties (CP-17)
//   2.15 FAB selling-point object (CP-19)
//   2.33 owner Life Force 8 and nine learned wants (CP-22)
// A section that loses a part this module reads fails at startup, not in a job.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { PURPOSES, type Purpose } from '../contract.js';
import { industryRow } from '../industries.js';
import { LATIN_GUIDE } from './latin.js';

export const EXPERT_VERSION = 'expert-guide-v2';

const DIR = fileURLToPath(new URL('../../../guides/expert/', import.meta.url));

const indexSchema = z.object({ files: z.record(z.string(), z.object({ sha256: z.string() })) });
const INDEX = indexSchema.parse(JSON.parse(readFileSync(`${DIR}index.json`, 'utf8')));

// The body after the front matter, as the extraction script defines it, and
// proof that it is the body the index recorded.
export function checkedBody(file: string, text: string, files: Record<string, { sha256: string }> = INDEX.files): string {
  const body = text.startsWith('---\n') ? (text.split('\n---\n', 2)[1] ?? '') : text;
  const want = files[file]?.sha256;
  if (want === undefined) throw new Error(`guides/expert/index.json has no entry for ${file}`);
  if (createHash('sha256').update(body, 'utf8').digest('hex') !== want) {
    throw new Error(`guides/expert/${file} differs from its recorded sha256`);
  }
  return body;
}

export const expertSection = (file: string): string => checkedBody(file, readFileSync(`${DIR}${file}`, 'utf8'));

const need = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) {
    throw new Error(`guides/expert: ${what} not found`);
  }
  return value;
};

const ticks = (line: string): string[] => [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');
const splitList = (s: string): string[] => s.split(',').map((t) => t.trim());
const numbered = (body: string): string[] => body.split('\n').filter((l) => /^\d+\.\s/.test(l));

// --- 2.4 purpose playbooks ---------------------------------------------------

export type PlaybookField = 'goal' | 'funnel' | 'frame' | 'life force' | 'copy' | 'visual' | 'CTA rule' | 'metric';
export type Playbook = Readonly<Record<PlaybookField, string>>;

function parsePlaybooks(body: string): Readonly<Record<Purpose, Playbook>> {
  const rows = body.split('\n').filter((l) => l.startsWith('|'));
  const cells = (l: string): string[] => l.split('|').slice(1, -1).map((c) => c.trim());
  const header = cells(need(rows[0], 'the playbook table header'));
  const table = rows.map(cells);
  const one = (purpose: Purpose): Playbook => {
    const col = header.indexOf(purpose);
    if (col < 1) throw new Error(`guides/expert: playbook column ${purpose} not found`);
    const cell = (field: PlaybookField): string => need(table.find((c) => c[0] === field)?.[col], `playbook ${purpose} / ${field}`);
    return {
      goal: cell('goal'),
      funnel: cell('funnel'),
      frame: cell('frame'),
      'life force': cell('life force'),
      copy: cell('copy'),
      visual: cell('visual'),
      'CTA rule': cell('CTA rule'),
      metric: cell('metric'),
    };
  };
  return { conversion: one('conversion'), social: one('social'), brand: one('brand') };
}

// --- 2.9 guide data rows -----------------------------------------------------

export type FrameId = '4Ps' | 'BAB' | 'AIDA';
const FRAME_IDS_PARSED: readonly FrameId[] = ['4Ps', 'BAB', 'AIDA'];

export interface CjkBand {
  min: number;
  max: number;
}

export interface NineRows {
  hooks: readonly string[];
  frameOf: Readonly<Record<Purpose, FrameId>>;
  variantFormulas: readonly string[];
  fieldRules: Readonly<Record<string, string>>;
  cjkBands: { headline: CjkBand; sub: CjkBand; cta: CjkBand };
  ctaPrefixes: readonly string[];
  claimPattern: string;
  ctaVerbs: Readonly<Record<Purpose, readonly string[]>>;
}

function line(body: string, start: string): string {
  return need(body.split('\n').find((l) => l.startsWith(start)), `the line "${start}"`);
}

function parseNine(body: string): NineRows {
  const hooks = splitList(need(ticks(line(body, '- Hooks'))[0], 'the hook list'));
  const frames = line(body, '- Frame instructions');
  const frameFor = (p: Purpose): FrameId => {
    const id = new RegExp(`\\b${p} "([^"\\s:]+)`).exec(frames)?.[1];
    return need(FRAME_IDS_PARSED.find((f) => f === id), `the frame instruction for ${p}`);
  };
  const frameOf: Record<Purpose, FrameId> = { conversion: frameFor('conversion'), social: frameFor('social'), brand: frameFor('brand') };
  const variantFormulas = splitList(need(ticks(line(body, '- Variant formulas'))[0], 'the variant formulas'));
  const fieldRules: Record<string, string> = {};
  for (const t of ticks(line(body, '- Field rules'))) {
    const m = /^([a-z_.]+): (.+)$/.exec(t);
    if (m?.[1] !== undefined && m[2] !== undefined) fieldRules[m[1]] = m[2];
  }
  const bandsLine = line(body, '- CJK length bands');
  const band = (name: string): CjkBand => {
    const m = new RegExp(`${name} (\\d+)-(\\d+)`).exec(bandsLine);
    return { min: Number(need(m?.[1], `${name} band`)), max: Number(need(m?.[2], `${name} band`)) };
  };
  const ctaPrefixes = splitList(need(ticks(line(body, '- CTA prefixes'))[0], 'the CTA prefixes')).map((t) => t.replace(/^"|"$/g, ''));
  const claimPattern = need(ticks(line(body, '- Claim patterns'))[0], 'the claim pattern');
  const verbsLine = line(body, '- Generic zh-TW CTA verbs');
  const verbsFor = (p: Purpose): readonly string[] => {
    const m = new RegExp(`${p} \`([^\`]+)\``).exec(verbsLine);
    return splitList(need(m?.[1], `the CTA verbs for ${p}`));
  };
  const ctaVerbs: Record<Purpose, readonly string[]> = { conversion: verbsFor('conversion'), social: verbsFor('social'), brand: verbsFor('brand') };
  return {
    hooks,
    frameOf,
    variantFormulas,
    fieldRules,
    cjkBands: { headline: band('headline'), sub: band('subhead'), cta: band('CTA') },
    ctaPrefixes,
    claimPattern,
    ctaVerbs,
  };
}

// --- 2.33 owner Life Force 8 and nine learned wants (CP-22) -------------------

export interface OwnerLifeForce {
  id: number;
  owner_name: string;
  core_desire: string;
  brief_cue: string;
  headline_pattern: string;
  avoid_rule: string;
}

export interface OwnerLearnedWant {
  owner_name: string;
  want: string;
  brief_cue: string;
  how_to_add: string;
  pairs_with: readonly number[];
}

const tableRows = (body: string, firstHeader: string): string[][] => {
  const lines = body.split('\n');
  const start = lines.findIndex((l) => l.startsWith('|') && l.split('|')[1]?.trim() === firstHeader);
  if (start < 0) throw new Error(`guides/expert: the table "${firstHeader}" not found`);
  const rows: string[][] = [];
  for (const l of lines.slice(start + 2)) {
    if (!l.startsWith('|')) break;
    rows.push(l.split('|').slice(1, -1).map((c) => c.trim()));
  }
  return rows;
};

function parseOwnerLf8(body: string): readonly OwnerLifeForce[] {
  const rows = tableRows(body, '#').map((c, i): OwnerLifeForce => {
    const cell = (n: number): string => need(c[n], `Life Force row ${i + 1} cell ${n}`);
    if (Number(cell(0)) !== i + 1) throw new Error(`guides/expert: Life Force row ${i + 1} is out of order`);
    return {
      id: i + 1,
      owner_name: cell(1),
      core_desire: cell(2),
      brief_cue: cell(3),
      headline_pattern: cell(4),
      avoid_rule: cell(5),
    };
  });
  if (rows.length !== 8) throw new Error(`guides/expert: expected 8 Life Force rows, found ${rows.length}`);
  return rows;
}

function parseOwnerLearned(body: string): readonly OwnerLearnedWant[] {
  const rows = tableRows(body, 'Owner name').map((c, i): OwnerLearnedWant => {
    const cell = (n: number): string => need(c[n], `learned want row ${i + 1} cell ${n}`);
    return {
      owner_name: cell(0),
      want: cell(1),
      brief_cue: cell(2),
      how_to_add: cell(3),
      pairs_with: cell(4).split(',').map((n) => Number(n.trim())),
    };
  });
  if (rows.length !== 9) throw new Error(`guides/expert: expected 9 learned want rows, found ${rows.length}`);
  for (const r of rows) {
    if (r.pairs_with.some((n) => !Number.isInteger(n) || n < 1 || n > 8)) throw new Error(`guides/expert: learned want ${r.owner_name} pairs with an unknown Life Force`);
  }
  return rows;
}

// --- the loaded guide --------------------------------------------------------

const S24 = expertSection('section-2-4.md');
const S25 = expertSection('section-2-5.md');
const S29 = expertSection('section-2-9.md');
const S210 = expertSection('section-2-10.md');
const S214 = expertSection('section-2-14.md');
const S215 = expertSection('section-2-15.md');
const S233 = expertSection('section-2-33.md');

export const PLAYBOOKS = parsePlaybooks(S24);
export const BRIEF_FIELD_LINES: readonly string[] = need(numbered(S25), 'the brief fields');
export const GENERATION_RULE_LINES: readonly string[] = need(numbered(S210), 'the generation rules');
export const CONSULTANT_DUTY_LINES: readonly string[] = need(numbered(S214), 'the consultant duties');
export const NINE = parseNine(S29);
export const OWNER_LF8: readonly OwnerLifeForce[] = parseOwnerLf8(S233);
export const OWNER_LEARNED_WANTS: readonly OwnerLearnedWant[] = parseOwnerLearned(S233);

export const HOOKS: readonly string[] = NINE.hooks;
export const FRAME_OF: Readonly<Record<Purpose, FrameId>> = Object.freeze({ ...NINE.frameOf });
export const FRAME_IDS: readonly FrameId[] = [...new Set(PURPOSES.map((p) => FRAME_OF[p]))];
// Six formulas for the three versions; the repeats in the source are one slot.
export const VARIANT_FORMULAS: readonly string[] = [...new Set(NINE.variantFormulas)];

export const FAB_SOURCES: readonly ['REQUEST', 'BRAND'] = ['REQUEST', 'BRAND'];
export const MAX_FAB = Number(need(/(\d)-(\d) per version/.exec(S215)?.[2], 'the FAB maximum per version'));
need(/\{feature, benefit, source: REQUEST\|BRAND, quote\}/.exec(S215), 'the FAB object shape');

const rule = (key: string): string => need(NINE.fieldRules[key], `field rule ${key}`);
export const FIELD_RULES = {
  propositionPattern: new RegExp(rule('proposition_pattern'), 'u'),
  // What a note may hold: a supplied booking path, map, URL or phone.
  notePattern: new RegExp(rule('note_source_pattern').replace(/^\(\?i\)/, ''), 'iu'),
  bodySentencesMax: Number(rule('body_sentences_max')),
  propositionSentencesMax: Number(rule('proposition_sentences_max')),
  sellingPointsMax: Number(rule('selling_points_max')),
};
if (FIELD_RULES.sellingPointsMax !== MAX_FAB) throw new Error('guides/expert: selling_points_max and the FAB maximum differ');

// The prompt text: each section as the script copied it, under one label, so
// the model reads the source and not a paraphrase.
const labelled = (label: string, body: string): string => `${label}\n${body.trim()}`;

// Two lines of the sources hold industry defaults (the usual Life Force row of
// 2.4, the generic CJK CTA verbs of 2.9). The shared prompt leaves them out;
// the request prompt renders both from the brand profile's industry row (#241,
// rule 55), so a brand never reads another industry's defaults. The source
// files stay as copied.
function withoutLine(body: string, start: string, what: string): string {
  const lines = body.split('\n');
  need(lines.find((l) => l.startsWith(start)), what);
  return lines.filter((l) => !l.startsWith(start)).join('\n');
}
const S24_SHARED = withoutLine(S24, '| life force |', 'the life force playbook row');
const S29_SHARED = withoutLine(S29, '- Generic zh-TW CTA verbs', 'the generic CTA verbs line');

export const EXPERT_PROMPT_LINES: readonly string[] = [
  labelled('Purpose playbooks. Pick the column of the job\'s purpose; one purpose per job:', S24_SHARED),
  labelled('Brief fields. Freeze these before writing; the "brief" object in the reply holds them:', S25),
  labelled('Guide data rows (hooks, frame lines, variant formulas, field rules, length bands, CTA words, claim hints):', S29_SHARED),
  labelled('Generation rules ("ask" is the BRIEF, "brand_facts.texts" is the BRAND TEXT and the audience lines):', S210),
  labelled('Consultant duties:', S214),
  labelled('Selling-point object and template fields:', S215),
  labelled('Owner Life Force 8 and nine learned wants (owner names, brief cues, headline patterns, avoid rules):', S233),
];

// --- member-copy rules read from the rows ------------------------------------

const NFKC = (s: string): string => s.normalize('NFKC');

// Count only CJK ideographs after NFKC; Latin letters, digits, spaces and
// punctuation count as zero (guide row, verbatim).
export const cjkLength = (s: string): number => (NFKC(s).match(/\p{Script=Han}/gu) ?? []).length;

// The brief language is CJK when ideographs outnumber Latin letters.
export function isCjkBrief(brief: string): boolean {
  const t = NFKC(brief);
  return cjkLength(t) > (t.match(/\p{Script=Latin}/gu) ?? []).length;
}

export function sentenceCount(text: string): number {
  return text.split(/[。！？]+|[.!?]+(?=\s|$)/u).filter((s) => /[\p{L}\p{N}]/u.test(s)).length;
}

const inBand = (n: number, b: CjkBand): boolean => n >= b.min && n <= b.max;

export interface FieldLike {
  headline: string;
  sub: string;
  body: string;
  cta: string;
}

const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

// Member-facing language: a brief that holds one CJK character is Chinese;
// Latin proper nouns in it (a platform's own name) never count.
export const hasCjkChar = (s: string): boolean => CJK_CHAR.test(s);

const stripEdges = (t: string): string => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();

// Language-neutral CTA repeat: a body sentence that starts with the first word
// of the CTA, or holds the whole CTA, repeats the action.
function ctaRepeatedInBody(cta: string, body: string): boolean {
  const words = (t: string): string[] =>
    [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(t)].filter((w) => w.isWordLike).map((w) => w.segment.toLowerCase());
  const first = words(cta)[0];
  const whole = stripEdges(cta);
  if (first === undefined || whole === '') return false;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(body)) {
    if (words(segment)[0] === first) return true;
    if (segment.toLowerCase().includes(whole)) return true;
  }
  return false;
}

// The numbers and the rules above as problems a repair call can fix.
// `industry` is the brand profile's industry id: its row holds the CTA verbs (#241).
export function fieldRuleProblems(copy: FieldLike, purpose: Purpose, brief: string, industry?: string): string[] {
  const out: string[] = [];
  if (isCjkBrief(brief)) {
    const bands: [string, string, CjkBand][] = [
      ['headline', copy.headline, NINE.cjkBands.headline],
      ['sub', copy.sub, NINE.cjkBands.sub],
      ['cta', copy.cta, NINE.cjkBands.cta],
    ];
    for (const [name, text, band] of bands) {
      if (!inBand(cjkLength(text), band)) {
        out.push(`the ${name} has ${cjkLength(text)} CJK characters; the band is ${band.min} to ${band.max}`);
      }
    }
  }
  if (sentenceCount(copy.body) > FIELD_RULES.bodySentencesMax) {
    out.push(`the body has more than ${FIELD_RULES.bodySentencesMax} sentences`);
  }
  if (FIELD_RULES.propositionPattern.test(NFKC(copy.headline))) {
    out.push('the headline joins a second offer to the first');
  }
  // The body never holds the verb of the CTA, in any script: the CJK verbs
  // from the guide rows, the Latin verbs from the character guides, and the
  // whole CTA text.
  let cta = NFKC(copy.cta).trim();
  for (const prefix of [...NINE.ctaPrefixes].sort((a, b) => b.length - a.length)) {
    if (prefix !== '' && cta.startsWith(prefix)) {
      cta = cta.slice(prefix.length);
      break;
    }
  }
  const body = NFKC(copy.body);
  const before = out.length;
  const verb = industryRow(industry).cta_verbs[purpose].find((v) => cta.startsWith(v));
  if (verb !== undefined && body.includes(verb)) out.push(`the body holds the CTA verb "${verb}"`);
  const word = /^\p{L}+/u.exec(cta.toLowerCase())?.[0];
  if (word !== undefined && LATIN_GUIDE[purpose].cta_verbs.includes(word) && new RegExp(`(?<![\\p{L}])${word}(?![\\p{L}])`, 'iu').test(body)) {
    out.push(`the body holds the CTA verb "${word}"`);
  }
  if (out.length === before && /\s/u.test(cta) && body.toLowerCase().includes(cta.toLowerCase())) out.push('the body holds the CTA text');
  if (out.length === before && !CJK_CHAR.test(cta) && ctaRepeatedInBody(cta, body)) out.push('the body repeats the CTA action');
  return out;
}

export interface PropositionLike {
  value: string;
}

export function propositionProblems(proposition: PropositionLike): string[] {
  const out: string[] = [];
  const text = NFKC(proposition.value);
  if (sentenceCount(text) > FIELD_RULES.propositionSentencesMax) out.push('the single proposition is more than one sentence');
  if (FIELD_RULES.propositionPattern.test(text)) out.push('the single proposition joins a second offer to the first');
  return out;
}

// A quote is a verbatim fragment of a source: the same bytes, no folding of
// case, spaces or width. The fragment is trimmed at its ends only (the schema
// trims it too).
export const isFragmentOf = (fragment: string, source: string): boolean => {
  const f = fragment.trim();
  return f !== '' && source.includes(f);
};
