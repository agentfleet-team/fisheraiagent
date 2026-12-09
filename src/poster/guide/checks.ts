// The gatekeeping half of the expert guide, read as data (intent rules 43-46).
// The text under guides/expert/ is copied verbatim by a script from the port
// map; this module never writes guide content. It loads seven sections through
// the same sha256-checked loader as expert.ts and reads out of them:
//   2.7  decision menus (CP-07)             2.8  copy-brief checks pointer (CP-08;
//        the list itself is guide/copychecks.ts, read from section 3.1)
//   2.11 rubric rows, judge rules, claims judge, delivery rule (CP-14)
//   2.12 notes and suggestions rows, closed fact set, titles (CP-15)
//   2.13 prohibited-claim row shape and the jurisdiction pack (CP-16)
//   2.15 output template field order (CP-18)
//   2.16 reply rules (CP-20)
// Each loaded value has one runtime consumer; the consumers are named at the
// value. A section that loses a part this module reads fails at startup, not
// in a job.

import { ASSUMPTION_FIELDS, OPEN_FIELDS, PURPOSES, isOpenField, type Assumptions, type Purpose, type Question } from '../contract.js';
import { expertSection } from './expert.js';
import { industryRow, industryRowOf } from '../industries.js';
import { hasMenuLabel, menuLabel, type MemberLanguage } from './menulabels.js';

export const CHECKS_VERSION = 'copy-checks-v2';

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
  // The options cell as the guide writes it, and as plain choices.
  raw: string;
  options: readonly string[];
}

// A menu option as a member reads it: a trailing remark in parentheses, a
// bracketed note and a closing sentence in quotes are notes for the engine, not
// part of the choice.
const plainOption = (o: string): string =>
  unquote(
    o
      .replace(/\s*\[[^\]]*\]/g, '')
      .replace(/\.\s+".*$/s, '')
      .replace(/\.$/, '')
      .replace(/\s*\([^)]*\)\s*$/, ''),
  ).trim();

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
        raw: need(c[3], 'menu options'),
        options: need(c[3], 'menu options').split(';').map(plainOption).filter((o) => o !== ''),
      };
    }),
    'the decision menus',
  );
}

export const MENUS: readonly Menu[] = parseMenus(S27);
const menuNamed = (name: string): Menu => need(MENUS.find((m) => m.name === name), `the menu "${name}"`);

// The menu each member question draws its numbered options from: the purpose
// question from menu 1, the platform question from the channel menu, the
// action question from the CTA destination menu and the proof question from
// the proof menu. Audience has no menu; the model proposes its 3 to 4 options.
const QUESTION_MENU: Readonly<Record<string, string>> = { purpose: 'Purpose', platform: 'Channel', action: 'CTA destination', proof: 'Proof' };
export const MENU_FOR_QUESTION: Readonly<Record<string, Menu>> = Object.fromEntries(
  Object.entries(QUESTION_MENU).map(([field, name]) => [field, menuNamed(name)]),
);

// Every option of the four question menus, whatever the purpose, has a member
// label in the table (guide/menulabels.ts). A menu option without one fails at
// load.
for (const menu of Object.values(MENU_FOR_QUESTION)) {
  for (const option of [undefined, ...PURPOSES].flatMap((p) => optionsForPurpose(menu, p))) {
    if (!hasMenuLabel(option)) throw new Error(`guides/expert: the menu option "${option}" has no member label in guide/menulabels.ts`);
  }
}

// "conversion: a; b; social: x, y; brand: z; no CTA" -> the options of one
// purpose. A menu whose options carry no purpose headings has one list.
function optionsForPurpose(menu: Menu, purpose: Purpose | undefined): string[] {
  if (!PURPOSES.some((p) => menu.raw.includes(`${p}: `))) return [...menu.options];
  if (purpose === undefined) return [];
  const out: string[] = [];
  let current: string | undefined;
  for (const token of menu.raw.split(';').map((t) => t.trim())) {
    const head = /^(conversion|social|brand): (.*)$/.exec(token);
    if (head !== null) current = head[1];
    const text = head === null ? token : (head[2] ?? '');
    if (current !== purpose) continue;
    out.push(...text.split(/,\s+/).map(plainOption).filter((o) => o !== ''));
  }
  return out;
}

// The numbered choices a question carries, from its menu; undefined when the
// field has no menu (audience, offer, period, price) or the purpose is needed
// and unknown.
export function menuOptions(field: string, purpose: Purpose | undefined): string[] | undefined {
  const menu = MENU_FOR_QUESTION[field];
  if (menu === undefined) return undefined;
  const options = optionsForPurpose(menu, purpose);
  return options.length === 0 ? undefined : options;
}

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
// pack's laws, [行業] the brand's industry and [去處] the industry row's call to
// action destinations; a slot with no value is dropped,
// and a slot that lists choices shows them without the brackets.
function fillSlots(text: string, f: NoteFacts): string {
  const slots: Record<string, string | undefined> = {
    法規: f.laws.length === 0 ? undefined : f.laws.join('、'),
    行業: industryRowOf(f.industry)?.label.zh,
    去處: industryRow(f.industry).cta_destinations,
  };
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

// One jurisdiction pack: the rows that apply to a tenant whose brand profile
// names this jurisdiction and industry (guide: "TW food-and-beverage
// jurisdiction pack"). The pack is selected by the tenant, never by default.
export interface Pack {
  jurisdiction: string;
  industry: string;
  rows: readonly ClaimRow[];
  laws: readonly string[];
}

const packHead = need(/^(\w+) ([\w-]+) jurisdiction pack/m.exec(S213), 'the jurisdiction pack heading');
const packRows = parsePack(S213);
export const PACKS: readonly Pack[] = [
  {
    jurisdiction: need(packHead[1], 'the pack jurisdiction'),
    industry: need(packHead[2], 'the pack industry'),
    rows: packRows,
    laws: [...new Set(packRows.map((r) => r.law))],
  },
];

// The pack a brand profile selects: the industry row names its pack (`check_pack`
// in industries.json, #241) and the jurisdiction word equals the pack's. No
// industry row names a pack, no pack.
export function packFor(profile: { jurisdiction?: string | undefined; industry?: string | undefined } | undefined): Pack | undefined {
  const j = profile?.jurisdiction?.trim().toLowerCase();
  const packName = industryRowOf(profile?.industry)?.check_pack;
  if (j === undefined || packName === null || packName === undefined) return undefined;
  return PACKS.find((p) => p.jurisdiction.toLowerCase() === j && p.industry.toLowerCase() === packName.toLowerCase());
}

export interface ClaimHit {
  term: string;
  law: string;
  // The member wrote the term in the brief or the brand text.
  memberWrote: boolean;
  // The row lets a member-written term pass.
  sourceAllowed: boolean;
}

// Every term of the tenant's pack in a text, with whether the member's own text holds it. A
// term the member did not write is an unsupported claim; a term the member
// wrote that the law still refuses (source_allowed false) is a hint.
export function claimHits(pack: Pack, text: string, memberText: string): ClaimHit[] {
  const t = text.normalize('NFKC');
  const own = memberText.normalize('NFKC');
  const out: ClaimHit[] = [];
  for (const row of pack.rows) {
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

// The template names a field in its own words; this API carries the version
// fields below under these keys. A template field with no key here (usage,
// proposition, audience, offer) is a frozen-brief or assumptions value the page
// shows on the assumptions line, not on the card.
const VERSION_FIELD_OF: Readonly<Record<string, string>> = {
  headline: 'headline',
  subhead: 'sub',
  body: 'body',
  note: 'note',
  CTA: 'cta',
  feeling: 'feeling',
  'selling points': 'selling_points',
};

// The version fields in the order the template shows them. This is the order
// the result carries and the page renders.
export const FIELD_ORDER: readonly string[] = need(TEMPLATE_FIELDS.map((f) => VERSION_FIELD_OF[f]).filter((f): f is string => f !== undefined), 'the version fields of the template');
for (const f of ['headline', 'sub', 'body', 'cta']) need(FIELD_ORDER.includes(f) ? f : undefined, `the template field ${f}`);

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

// The template names the purpose question "goal"; every other name is its field.
const FIELD_OF_QUESTION: Readonly<Record<string, string>> = { goal: 'purpose' };
const QUESTION_FIELD_ORDER: readonly string[] = QUESTION_ORDER.map((n) => FIELD_OF_QUESTION[n] ?? n);
for (const f of QUESTION_FIELD_ORDER) {
  if (![...ASSUMPTION_FIELDS, ...OPEN_FIELDS].some((q) => q === f)) throw new Error(`guides/expert: the question "${f}" is not a question field`);
}

// Questions in the reply rules' order, only for fields still assumed, at most
// MAX_QUESTIONS together. A field the rule does not name goes after the named
// ones, in field order.
export function normalizeQuestions(questions: readonly Question[], assumptions: Assumptions): Question[] {
  const seen = new Set<Question['field']>();
  const allFields: readonly string[] = [...ASSUMPTION_FIELDS, ...OPEN_FIELDS];
  const rank = (f: string): number => {
    const i = QUESTION_FIELD_ORDER.indexOf(f);
    return i < 0 ? QUESTION_FIELD_ORDER.length + allFields.indexOf(f) : i;
  };
  return questions
    .filter((q) => {
      if (seen.has(q.field) || (!isOpenField(q.field) && assumptions[q.field].given)) return false;
      seen.add(q.field);
      return true;
    })
    .sort((a, b) => rank(a.field) - rank(b.field))
    .slice(0, MAX_QUESTIONS);
}

// The numbered choices of a question from its decision menu, replacing any the
// model wrote (a menu field's choices are the guide's); the audience question
// keeps the 3 to 4 options the model proposed. The member reads each choice in
// the language of the brief; an answer by number resolves back to the internal
// option (comment.ts).
export const withMenuOptions = (questions: readonly Question[], purpose: Purpose | undefined, language: MemberLanguage, industry?: string): Question[] =>
  questions.map((q) => {
    const options = menuOptions(q.field, purpose)?.map((o) => menuLabel(o, language, industry));
    return options === undefined ? q : { ...q, options };
  });

export interface AssumptionsLike {
  purpose: { value: string; given: boolean };
  audience: { value: string; given: boolean };
  platform: { value: string; given: boolean };
}

// The opener is chosen by the data (#212): the guide's "我先這樣假設" (I
// assume) opens a line that still holds an assumed value; when the member
// gave every field the line opens "you told me" instead. zh is the guide's
// language — a brief in another language gets the line translated; the en
// head serves the literal revision, which builds its lines in code.
const TOLD_ME_HEAD: Readonly<Record<MemberLanguage, string>> = { zh: '照你說的', en: 'You told me' };
const ASSUMED_HEAD_EN = 'I assumed';

export function assumptionsHead(a: AssumptionsLike, language: MemberLanguage): string {
  if (a.purpose.given && a.audience.given && a.platform.given) return TOLD_ME_HEAD[language];
  return language === 'zh' ? need(assumptionsPattern.split('：')[0], 'the assumptions line head') : ASSUMED_HEAD_EN;
}

// "我先這樣假設：目標＝…；對象＝…；平台＝…", each value the member gave marked.
// A menu value (the purpose, a platform option) shows its member label, never
// the internal code; the audience and a member's own platform words stay as
// written.
export function assumptionsLine(a: AssumptionsLike, industry?: string): string {
  const part = (label: string | undefined, v: { value: string; given: boolean }, menu = false): string =>
    `${label}＝${menu ? menuLabel(v.value, 'zh', industry) : v.value}${v.given ? givenMark : ''}`;
  return `${assumptionsHead(a, 'zh')}：${[part(GOAL_LABEL, a.purpose, true), part(AUDIENCE_LABEL, a.audience), part(PLATFORM_LABEL, a.platform, true)].join('；')}`;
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

// What the writer reads of this module: the decision menus, as the script
// copied them, so the model reads the source and not a paraphrase. Every other
// section here has one consumer in code: the rubric and the claims rules go to
// the scorer (score.ts), the pack rows to the claim check (check.ts), the
// notes, the reply lines and the template order to the result (jobs.ts).
//
// Three menus are not in the shared block: the CTA destination menu (5), the
// channel menu (7) and the proof menu (8). Their options name a visit, a print
// run or a product photo, and the member's own word for each depends on the
// industry. The request prompt carries those three rows (industryMenuLines), so
// a construction brand never reads a food or shopfront word in them (#276, #286,
// #296, intent rule 57).
const INDUSTRY_MENUS = [menuNamed('CTA destination'), menuNamed('Channel'), menuNamed('Proof')];
const industryRows = INDUSTRY_MENUS.map((m) => lineWith(S27, `| ${m.n} ${m.name} |`));
const S27_SHARED = S27.split('\n').filter((l) => !industryRows.includes(l)).join('\n');

export const CHECKS_PROMPT_LINES: readonly string[] = [
  labelled('Decision menus. Decide each one the way its row says; ask only when "ask when" holds, and then as short numbered options:', S27_SHARED),
];

// One menu row with each option in the options cell written as the member's
// label for the brand's industry. The other cells are copied as they are.
function labelledRow(row: string, what: string, industry: string | undefined): string[] {
  // A remark in parentheses that closes the whole cell is a note on the menu,
  // not on its last option: it stays, on its own line after the row.
  const [, optionsCell = '', remark] = /^(.*?)(?:\s+(\([^()]*\)))?$/s.exec(need(cells(row)[3], what)) ?? [];
  const labelledCell = optionsCell
    .split(';')
    .map((token) => {
      // An optional purpose heading, the option or a comma list of options with
      // their remarks, then an optional closing sentence in quotes.
      const [, lead = '', purpose = '', head = '', tail = ''] = /^(\s*)((?:conversion|social|brand): )?(.*?)(\.\s+".*)?$/s.exec(token) ?? [];
      const label = (option: string): string | undefined => (hasMenuLabel(option) ? menuLabel(option, 'en', industry) : undefined);
      const whole = label(plainOption(head));
      const text = whole ?? head.split(/,\s+/).map((part) => label(plainOption(part)) ?? part).join(', ');
      return `${lead}${purpose}${text}${tail}`;
    })
    .join(';');
  const [heading, ask, decide] = cells(row);
  return [`| ${heading} | ${ask} | ${decide} | ${labelledCell} |`, ...(remark === undefined ? [] : [`Menu ${heading} remark: ${remark}`])];
}

// The CTA destination row (5), the channel row (7) and the proof row (8), each
// option in the industry's words. A remark that closes a cell leaves the cell.
export function industryMenuLines(industry: string | undefined): string[] {
  return [
    'Decision menus with the member\'s wording of each option for this brand:',
    ...industryRows.flatMap((row, i) => labelledRow(row, `the options of menu ${INDUSTRY_MENUS[i]?.n}`, industry)),
  ];
}

// The scorer's rules, verbatim.
export const SCORER_RULES: string = S211.trim();
