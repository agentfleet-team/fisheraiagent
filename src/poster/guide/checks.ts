// The gatekeeping half of the expert guide, read as data (intent rules 43-46).
// The text under guides/expert/ is copied verbatim by a script from the port
// map; this module never writes guide content. It loads seven sections through
// the same sha256-checked loader as expert.ts and reads out of them:
//   2.7  decision menus (CP-07)             2.8  copy-brief checks pointer (CP-08)
//   2.11 rubric rows, judge rules, claims judge, delivery rule (CP-14)
//   2.12 notes and suggestions rows, closed fact set, titles (CP-15)
//   2.13 prohibited-claim row shape and the jurisdiction pack (CP-16)
//   2.15 output template field order (CP-18)
//   2.16 reply rules (CP-20)
// A section that loses a part this module reads fails at startup, not in a job.

import { expertSection } from './expert.js';

export const CHECKS_VERSION = 'copy-checks-v1';

const need = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) {
    throw new Error(`guides/expert: ${what} not found`);
  }
  return value;
};

const ticks = (text: string): string[] => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');
const unquote = (s: string): string => s.trim().replace(/^"|"$/g, '');
const cells = (l: string): string[] => l.split('|').slice(1, -1).map((c) => c.trim());
const tableRows = (body: string): string[][] => body.split('\n').filter((l) => l.startsWith('|')).map(cells);
const lineWith = (body: string, start: string): string => need(body.split('\n').find((l) => l.startsWith(start)), `the line "${start}"`);

const S27 = expertSection('section-2-7.md');
const S28 = expertSection('section-2-8.md');
const S211 = expertSection('section-2-11.md');
const S212 = expertSection('section-2-12.md');
const S213 = expertSection('section-2-13.md');
const S215 = expertSection('section-2-15.md');
const S216 = expertSection('section-2-16.md');

// --- 2.7 decision menus ------------------------------------------------------

export interface Menu {
  n: number;
  name: string;
  ask: string;
  decide: string;
  options: readonly string[];
}

// A menu option as a member reads it: the trailing remark in parentheses is a
// note for the engine, not part of the choice.
const plainOption = (o: string): string => unquote(o.replace(/\s*\([^)]*\)\s*$/, '')).trim();

function parseMenus(body: string): readonly Menu[] {
  const rows = tableRows(body).filter((c) => /^\d+ /.test(c[0] ?? ''));
  return need(
    rows.map((c) => {
      const head = /^(\d+) (.+)$/.exec(need(c[0], 'a menu heading'));
      return {
        n: Number(need(head?.[1], 'a menu number')),
        name: need(head?.[2], 'a menu name'),
        ask: need(c[1], 'a menu ask-when'),
        decide: need(c[2], 'a menu decide-when'),
        options: need(c[3], 'menu options').split(';').map(plainOption).filter((o) => o !== ''),
      };
    }),
    'the decision menus',
  );
}

export const MENUS: readonly Menu[] = parseMenus(S27);
const menuNamed = (name: string): Menu => need(MENUS.find((m) => m.name === name), `the menu "${name}"`);

// The menus a member question draws its numbered options from: the purpose
// question from menu 1, the platform question from the channel menu.
const QUESTION_MENU: Readonly<Record<string, string>> = { purpose: 'Purpose', platform: 'Channel' };
export const MENU_FOR_QUESTION: Readonly<Record<string, Menu>> = Object.fromEntries(
  Object.entries(QUESTION_MENU).map(([field, name]) => [field, menuNamed(name)]),
);

// --- 2.11 rubric, judge rules, claims judge ----------------------------------

const rowsLine = lineWith(S211, 'Rows ');
const rowIds = ticks(rowsLine.slice(rowsLine.indexOf('): ') + 3, rowsLine.indexOf('Each returns')));
const packFields = need(/`pack` \(([^)]+)\)/.exec(rowsLine)?.[1], 'the pack row fields')
  .split(',')
  .map((t) => t.trim());
// The rubric rows each version is scored on; `pack` is judged field by field.
export const RUBRIC_ROW_IDS: readonly string[] = need(rowIds.filter((id) => id !== 'pack'), 'the rubric row ids');
export const PACK_FIELDS: readonly string[] = packFields;
need(rowIds.includes('pack') ? 'pack' : undefined, 'the pack row');

export const JUDGE_RULE_LINES: readonly string[] = need(S211.split('\n').filter((l) => l.startsWith('- ')), 'the judge rules');
export const CLAIMS_RULE: string = need(JUDGE_RULE_LINES.find((l) => l.startsWith('- Claims judge:')), 'the claims judge rule');
need(/claims:\{unsupported:boolean,reason:nonempty text\}/.exec(CLAIMS_RULE), 'the claims judge reply shape');
export const DELIVERY_RULE: string = need(JUDGE_RULE_LINES.find((l) => l.startsWith('- Delivery rule:')), 'the delivery rule');
need(/only `claims\.unsupported=true` withholds a version/.exec(DELIVERY_RULE), 'the withhold rule');

// --- 2.12 notes and suggestions ----------------------------------------------

export interface NoteRow {
  kind: 'note' | 'suggestion';
  when: string;
  text: string;
}

const factLine = lineWith(S212, 'Closed fact set');
export const FACT_SET: readonly string[] = need(ticks(factLine.slice(factLine.indexOf(':') + 1))[0]?.split(',').map((t) => t.trim()), 'the closed fact set');
export const NOTES_MAX = Number(need(/`notes_max: (\d+)`/.exec(S212)?.[1], 'notes_max'));
export const NOTES_TITLE = need(/notes "([^"]+)"/.exec(S212)?.[1], 'the notes title');
export const SUGGESTIONS_TITLE = need(/suggestions "([^"]+)"/.exec(S212)?.[1], 'the suggestions title');

// The one condition that is not a fact in the closed set: a jurisdiction pack
// applies to the job.
const PACK_CONDITION = 'jurisdiction pack';

export const NOTE_ROWS: readonly NoteRow[] = need(
  tableRows(S212)
    .filter((c) => c[0] === 'note' || c[0] === 'suggestion')
    .map((c): NoteRow => ({ kind: c[0] === 'note' ? 'note' : 'suggestion', when: need(c[1], 'a note condition').replace(/`/g, ''), text: unquote(need(c[2], 'a note text')) })),
  'the note rows',
);

type Facts = Readonly<Record<string, string | boolean>>;

// A condition is terms joined by " and ": `fact`, `not fact`, `fact == value`
// or `fact != value`. A name outside the closed fact set (and the pack
// condition) fails at load.
type Term = { fact: string; negate: boolean; op?: '==' | '!='; value?: string };

function parseWhen(when: string): Term[] {
  return when.split(' and ').map((raw): Term => {
    const t = raw.trim();
    if (t === PACK_CONDITION) return { fact: PACK_CONDITION, negate: false };
    const cmp = /^(\w+) (==|!=) (\w+)$/.exec(t);
    if (cmp !== null) return { fact: need(cmp[1], 'a fact'), negate: false, op: cmp[2] === '==' ? '==' : '!=', value: need(cmp[3], 'a value') };
    const neg = /^not (\w+)$/.exec(t);
    if (neg !== null) return { fact: need(neg[1], 'a fact'), negate: true };
    if (/^\w+$/.test(t)) return { fact: t, negate: false };
    throw new Error(`guides/expert: note condition "${when}" is not readable`);
  });
}

const PARSED_WHEN: ReadonlyMap<NoteRow, Term[]> = new Map(NOTE_ROWS.map((r) => [r, parseWhen(r.when)]));
for (const terms of PARSED_WHEN.values()) {
  for (const t of terms) {
    if (t.fact !== PACK_CONDITION && !FACT_SET.includes(t.fact)) throw new Error(`guides/expert: note condition names "${t.fact}", not in the closed fact set`);
  }
}

const holds = (terms: readonly Term[], facts: Facts): boolean =>
  terms.every((t) => {
    const v = facts[t.fact];
    if (t.op === '==') return v === t.value;
    if (t.op === '!=') return v !== t.value;
    return t.negate ? v !== true : v === true;
  });

export interface NoteFacts {
  purpose: string;
  proof_supplied: boolean;
  channel_named: boolean;
  date_named: boolean;
  audience_named: boolean;
  // The pack law summaries that apply to the job, filled into the pack note.
  laws: readonly string[];
  // The industry word of the brand, when the brand profile names one.
  industry?: string | undefined;
}

// A text slot "[x]" is a value to fill or a list of choices. [法規] takes the
// pack's laws and [行業] the brand's industry; a slot with no value is dropped,
// and a slot that lists choices shows them without the brackets.
function fillSlots(text: string, f: NoteFacts): string {
  const slots: Record<string, string | undefined> = { 法規: f.laws.length === 0 ? undefined : f.laws.join('、'), 行業: f.industry };
  return text
    .replace(/\[([^\]]+)\]\s?/g, (whole, inner: string) => {
      const key = inner.trim();
      if (key in slots) {
        const v = slots[key];
        return v === undefined ? '' : whole.endsWith(' ') ? `${v} ` : v;
      }
      return `${key}${whole.endsWith(' ') ? ' ' : ''}`;
    })
    .replace(/（\s*(?:）|\))/g, '');
}

export interface NoteBlocks {
  notes: string[];
  // Per version: the suggestion rows with the version's CTA filled in.
  suggestions: (cta: string) => string[];
}

export function noteBlocks(facts: NoteFacts, packApplies: boolean): NoteBlocks {
  const { purpose, proof_supplied, channel_named, date_named, audience_named } = facts;
  const values: Facts = { purpose, proof_supplied, channel_named, date_named, audience_named, [PACK_CONDITION]: packApplies };
  const rows = (kind: NoteRow['kind']): NoteRow[] => NOTE_ROWS.filter((r) => r.kind === kind && holds(PARSED_WHEN.get(r) ?? [], values));
  return {
    notes: rows('note').map((r) => fillSlots(r.text, facts)).slice(0, NOTES_MAX),
    suggestions: (cta) => rows('suggestion').map((r) => fillSlots(r.text.replaceAll('{{cta}}', cta), facts)),
  };
}

// --- 2.13 prohibited claims --------------------------------------------------

export interface ClaimRow {
  pattern: RegExp;
  law: string;
  // true: the term passes only when the member's own text holds it.
  sourceAllowed: boolean;
  // Row shape field `unless`; the pack rows carry none.
  unless?: string;
}

function parsePack(body: string): readonly ClaimRow[] {
  const rows = body
    .split('\n')
    .filter((l) => l.startsWith('- `') && / — /.test(l) && /(true|false)`/.test(l))
    .map((l): ClaimRow => {
      const pattern = need(/^- `([^`]+)`/.exec(l)?.[1], 'a claim pattern');
      const rest = l.slice(l.indexOf('`', 3) + 1).split(' — ');
      const law = need(rest[1]?.trim(), 'a claim law');
      const flag = need(/(true|false)`/.exec(rest[2] ?? '')?.[1], 'source_allowed');
      return { pattern: new RegExp(pattern, 'gu'), law, sourceAllowed: flag === 'true' };
    });
  need(/\{pattern, law, unless, source_allowed\}/.exec(body), 'the claim row shape');
  return need(rows, 'the jurisdiction pack rows');
}

export const PACK_ROWS: readonly ClaimRow[] = parsePack(S213);
export const PACK_LAWS: readonly string[] = [...new Set(PACK_ROWS.map((r) => r.law))];

export interface ClaimHit {
  term: string;
  law: string;
  // The member wrote the term in the brief or the brand text.
  memberWrote: boolean;
  // The row lets a member-written term pass.
  sourceAllowed: boolean;
}

// Every pack term in a text, with whether the member's own text holds it. A
// term the member did not write is an unsupported claim; a term the member
// wrote that the law still refuses (source_allowed false) is a hint.
export function claimHits(text: string, memberText: string): ClaimHit[] {
  const t = text.normalize('NFKC');
  const own = memberText.normalize('NFKC');
  const out: ClaimHit[] = [];
  for (const row of PACK_ROWS) {
    for (const m of t.matchAll(row.pattern)) {
      out.push({ term: m[0], law: row.law, memberWrote: own.includes(m[0]), sourceAllowed: row.sourceAllowed });
    }
  }
  return out;
}

// --- 2.15 output template ----------------------------------------------------

const orderLine = lineWith(S215, 'Template v6.1 field order');
const orderText = orderLine.slice(orderLine.indexOf('):') + 2).split(';');
// The copy fields in template order, then the blocks that follow them.
export const TEMPLATE_FIELDS: readonly string[] = need(orderText[0]?.split(',').map((t) => t.trim()), 'the template field order');
export const TEMPLATE_BLOCKS: readonly string[] = need(orderText.slice(1).map((t) => t.replace(/\.$/, '').trim()), 'the template blocks');
const blockIndex = (name: string): number => need(TEMPLATE_BLOCKS.findIndex((b) => b.includes(name)) < 0 ? undefined : TEMPLATE_BLOCKS.findIndex((b) => b.includes(name)), `the template block "${name}"`);
export const BLOCK_ORDER: Readonly<{ notes: number; adjust: number }> = { notes: blockIndex('situational notes'), adjust: blockIndex('you can adjust') };
if (BLOCK_ORDER.notes > BLOCK_ORDER.adjust) throw new Error('guides/expert: the notes block must come before the adjust block');

// --- 2.16 reply rules --------------------------------------------------------

const assumptionsRule = lineWith(S216, '- Assumptions line');
const assumptionsPattern = need(/"(我先[^"]+)"/.exec(assumptionsRule)?.[1], 'the assumptions line pattern');
const givenMark = need(/「([^」]+)」/.exec(assumptionsRule)?.[1], 'the member-provided mark');
const assumptionParts = need(assumptionsPattern.split('：')[1], 'the assumptions line parts').split('；').map((p) => p.split('＝')[0] ?? '');
const [GOAL_LABEL, AUDIENCE_LABEL, PLATFORM_LABEL] = assumptionParts;
need(GOAL_LABEL, 'the goal label');
need(AUDIENCE_LABEL, 'the audience label');
need(PLATFORM_LABEL, 'the platform label');

const questionRule = lineWith(S216, '- Question order');
export const QUESTION_ORDER: readonly string[] = need(/"([^"]+?),\s*each numbered/.exec(questionRule)?.[1], 'the question order').split(',').map((t) => t.trim());
const COUNT_WORDS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4 };
export const MAX_QUESTIONS = need(COUNT_WORDS[need(/At most (\w+)\./.exec(questionRule)?.[1], 'the question maximum').toLowerCase()], 'a known question maximum');
const optionRange = need(/(\d) to (\d) proposed/.exec(questionRule), 'the audience option range');
export const AUDIENCE_OPTIONS = { min: Number(optionRange[1]), max: Number(optionRange[2]) };

export interface AssumptionsLike {
  purpose: { value: string; given: boolean };
  audience: { value: string; given: boolean };
  platform: { value: string; given: boolean };
}

// "我先這樣假設：目標＝…；對象＝…；平台＝…", each value the member gave marked.
export function assumptionsLine(a: AssumptionsLike): string {
  const head = need(assumptionsPattern.split('：')[0], 'the assumptions line head');
  const part = (label: string | undefined, v: { value: string; given: boolean }): string => `${label}＝${v.value}${v.given ? givenMark : ''}`;
  return `${head}：${[part(GOAL_LABEL, a.purpose), part(AUDIENCE_LABEL, a.audience), part(PLATFORM_LABEL, a.platform)].join('；')}`;
}

const scopeRule = lineWith(S216, '- After a revision');
const scopeExample = need(/"(只改：[^"]+)"/.exec(scopeRule)?.[1], 'the scope line example');
const scopeHead = need(/^(只改：)/.exec(scopeExample)?.[1], 'the scope line head');
const scopeTail = need(/(其餘不變。)$/.exec(scopeExample)?.[1], 'the scope line tail');
export const HEADLINE_LABEL = need(/^只改：([^（]+)/.exec(scopeExample)?.[1], 'the field label in the scope line');

// Field labels for the scope line. The headline label is the one in the guide
// example; the others are the Traditional names the comment box already reads.
const SCOPE_LABELS: Readonly<Record<string, string>> = { headline: HEADLINE_LABEL, sub: '副標', body: '內文', selling_points: '賣點', cta: '行動呼籲' };

// "只改：主標。其餘不變。" for the fields a revision changed.
export function scopeLine(changed: readonly string[]): string | undefined {
  const labels = changed.map((f) => SCOPE_LABELS[f]).filter((l): l is string => l !== undefined);
  return labels.length === 0 ? undefined : `${scopeHead}${labels.join('、')}。${scopeTail}`;
}

// --- the prompt text ---------------------------------------------------------

const labelled = (label: string, body: string): string => `${label}\n${body.trim()}`;

// Each section as the script copied it, so the model reads the source and not
// a paraphrase. 2.8 and 2.12 are engine-side data (the checks list pointer and
// the note rows the code renders) and are not sent to the writer.
export const CHECKS_PROMPT_LINES: readonly string[] = [
  labelled('Decision menus. Decide each one the way its row says; ask only when "ask when" holds, and then as short numbered options:', S27),
  labelled('Prohibited claims. The jurisdiction pack below applies to every version; copy never holds these terms unless the row allows the member\'s own words:', S213),
  labelled('Reply rules:', S216),
  labelled('Rubric and claims judge. A separate scorer applies these rules to every version after you write; write to pass them:', S211),
];

// The scorer's rules, verbatim.
export const SCORER_RULES: string = S211.trim();

// What the unextracted checks list (2.8) points at.
export const CHECKS_POINTER: string = S28.trim();
