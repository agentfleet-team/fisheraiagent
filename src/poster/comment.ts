// The revision comment holds three kinds of lines (#155):
//
//   headline: New text here          — a literal replacement: the member
//                                      names the field and the replacement
//                                      text; the code sets it verbatim and
//                                      no model call is made.
//   2: Instagram                     — a numbered answer to a pending
//                                      question on the assumptions line.
//   make the sub friendlier          — a direction: free text only the model
//                                      can act on.
//
// A comment that is only literal replacements is applied in code; a
// direction, alone or beside replacements, goes to the model and the
// replacements still win over the model's change.
import { draftSchema, type AssumptionField, type Assumptions, type CopyDraft, type Purpose, type Question } from './contract.js';
import { isOpenField, type OpenField } from './contract.js';
import { MENU_FIELDS, rawMenuOption } from './guide/menulabels.js';

export interface ParsedComment {
  // Copy field → the member's replacement text, applied verbatim.
  replacements: Partial<CopyDraft>;
  // Assumption field → the member's answer, applied as given.
  answers: Map<AssumptionField, string>;
  // Open detail (offer, price, period) → the member's answer. It goes to the
  // model as direction; the question leaves the pending list.
  openAnswers: Map<OpenField, string>;
  // The lines that are neither: the direction the model revises on.
  direction: string;
}

// The member names a field in plain words, English or Chinese, with a colon
// (":" or "："). The names the page shows are covered here.
const FIELD_NAMES: Readonly<Record<string, keyof CopyDraft>> = {
  headline: 'headline',
  'main title': 'headline',
  '主標題': 'headline',
  '主标': 'headline',
  '主標': 'headline',
  sub: 'sub',
  'sub headline': 'sub',
  '副標題': 'sub',
  '副标': 'sub',
  '副標': 'sub',
  body: 'body',
  '內文': 'body',
  '内文': 'body',
  '正文': 'body',
  selling_points: 'selling_points',
  'selling points': 'selling_points',
  '賣點': 'selling_points',
  '卖点': 'selling_points',
  cta: 'cta',
  'call to action': 'cta',
  '行動呼籲': 'cta',
  '行动呼吁': 'cta',
};

function setReplacement(replacements: Partial<CopyDraft>, field: keyof CopyDraft, value: string): boolean {
  if (field === 'selling_points') {
    const points = value
      .split(/[|、；;]/)
      .map((p) => p.trim())
      .filter((p) => p !== '');
    // Fewer than three points is not a valid field value — treat the line as
    // a direction so the model can act on it instead of failing the job.
    if (points.length < 3) return false;
    replacements.selling_points = points;
    return true;
  }
  replacements[field] = value;
  return true;
}

// A question that lists numbered choices is answered by a choice's number or
// by its words: "2" picks the second choice, "instagram" picks the choice with
// those letters. Any other text is the member's own answer, kept as written.
export function choiceOf(q: Question, said: string): string {
  const options = q.options ?? [];
  // A menu question shows plain labels; the answer is the internal option the label stands for.
  const value = (option: string): string => (MENU_FIELDS.includes(q.field) ? (rawMenuOption(option) ?? option) : option);
  const text = said.trim();
  if (/^\d{1,2}$/.test(text)) {
    const picked = options[Number(text) - 1];
    if (picked !== undefined) return value(picked);
  }
  const hit = options.find((o) => o.toLowerCase() === text.toLowerCase() || value(o).toLowerCase() === text.toLowerCase());
  return hit === undefined ? said : value(hit);
}

// A line "N: text", "N. text", "N) text" or "N、text" answers pending
// question N (its number on the page). Numbers outside the pending list are
// direction text, not answers. One line may hold several answers — "1: 1, 2: 2"
// answers questions 1 and 2: a separator that a numbered head follows opens a
// new entry.
const NEXT_ANSWER = /[,，;；、]\s*(?=\d{1,2}\s*[:：.)、．])/;
export function parseComment(comment: string, questions: readonly Question[]): ParsedComment {
  const replacements: Partial<CopyDraft> = {};
  const answers = new Map<AssumptionField, string>();
  const openAnswers = new Map<OpenField, string>();
  const direction: string[] = [];
  const answer = (q: Question, said: string): void => {
    const text = choiceOf(q, said);
    if (isOpenField(q.field)) {
      openAnswers.set(q.field, text);
      direction.push(`${q.field}: ${text}`);
    } else answers.set(q.field, text);
  };
  for (const line of comment.split('\n')) {
    for (const segment of line.split(NEXT_ANSWER)) {
      const trimmed = segment.trim();
      if (trimmed === '') continue;
      const colon = /^(.{1,40}?)\s*[:：]\s*(.+)$/.exec(trimmed);
      if (colon !== null) {
        const head = colon[1].trim().toLowerCase();
        const field = FIELD_NAMES[head];
        if (field !== undefined && setReplacement(replacements, field, colon[2].trim())) continue;
        if (/^\d{1,2}$/.test(head)) {
          const q = questions[Number(head) - 1];
          if (q !== undefined) {
            answer(q, colon[2].trim());
            continue;
          }
        }
        direction.push(trimmed);
        continue;
      }
      const numbered = /^(\d{1,2})\s*[.)、．]\s*(.+)$/.exec(trimmed);
      if (numbered !== null) {
        const q = questions[Number(numbered[1]) - 1];
        if (q !== undefined) {
          answer(q, numbered[2].trim());
          continue;
        }
      }
      direction.push(trimmed);
    }
  }
  return { replacements, answers, openAnswers, direction: direction.join('\n') };
}

// Words the member uses for the three purposes, mapped back to the purpose
// ids. An answer that maps to none leaves the purpose assumed — the field's
// question stays pending.
const PURPOSE_WORDS: readonly [RegExp, Purpose][] = [
  [/conversion|sell|sale|buy|buyer|order|sign[- ]?up|shop|store|導購|購|購買|販售|銷售/i, 'conversion'],
  [/social|share|feed|post|ig|instagram|社群|分享|貼文|发文/i, 'social'],
  [/brand|spirit|identity|品牌|精神|形象/i, 'brand'],
];

export function purposeOf(text: string): Purpose | undefined {
  const hit = PURPOSE_WORDS.find(([re]) => re.test(text));
  return hit?.[1];
}

// A numbered answer marks its field as given — the member's word wins. The
// field's question leaves the pending list.
export function applyAnswers(
  assumptions: Assumptions,
  answers: ReadonlyMap<AssumptionField, string>,
): Assumptions {
  const next: Assumptions = {
    purpose: { ...assumptions.purpose },
    audience: { ...assumptions.audience },
    platform: { ...assumptions.platform },
  };
  for (const [field, value] of answers) {
    if (field === 'purpose') {
      const purpose = purposeOf(value);
      if (purpose !== undefined) next.purpose = { value: purpose, given: true };
      continue;
    }
    next[field] = { value, given: true };
  }
  return next;
}

// A literal replacement sets the field verbatim. The merged draft must still
// be a valid draft (lengths, point count); an invalid result is rejected by
// the caller as invalid_request, not repaired — the member's text is not the
// model's to fix.
export function applyReplacements(previous: CopyDraft, replacements: Readonly<Partial<CopyDraft>>): CopyDraft | undefined {
  const merged = { ...previous, ...replacements };
  const parsed = draftSchema.safeParse(merged);
  return parsed.success ? parsed.data : undefined;
}
