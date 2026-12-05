// The industry vocabulary check (#275, intent rule 57): the words an industry row bars
// from delivered copy and reply. The term sets are data (guides/data/vocabulary-sets.json);
// the row names the sets it blocks (vocabulary_blocked). Code decides; no model is read here.

import type { Assumptions, Question } from './contract.js';
import { MENU_FIELDS } from './guide/menulabels.js';
import { VOCABULARY_SETS, industryRow, type IndustryRow } from './industries.js';
import { sourceOwnsTerm } from './vocabulary.js';

// The first blocked term of the row's sets that `text` holds and the member's own text
// does not. `memberSource` is what the member wrote (brief, brand text, comment, literal
// replacements), never a model draft: a term the member wrote is theirs.
export function blockedTermIn(row: IndustryRow, text: string, memberSource: string): string | undefined {
  const t = text.normalize('NFKC');
  for (const id of row.vocabulary_blocked) {
    for (const { pattern } of VOCABULARY_SETS.get(id) ?? []) {
      const hit = pattern.exec(t);
      if (hit !== null && !sourceOwnsTerm(memberSource, hit[0])) return hit[0];
    }
  }
  return undefined;
}

// One problem line per copy field that holds a blocked term. The field names are the
// model-written fields only; the caller passes the member's own text as `memberSource`.
export function industryVocabularyProblems(
  fields: readonly (readonly [string, string | undefined])[],
  industry: string | undefined,
  memberSource: string,
): string[] {
  const row = industryRow(industry);
  if (row.vocabulary_blocked.length === 0) return [];
  return fields.flatMap(([name, text]) => {
    const hit = text === undefined ? undefined : blockedTermIn(row, text, memberSource);
    return hit === undefined ? [] : [`the ${name} holds "${hit}", which does not fit this brand's industry; leave it out`];
  });
}

// The stand-in value of an assumption the engine cannot show (also the revision's default).
const NOT_SPECIFIED = 'not specified yet';

// Rule 57 on an assumption value the model wrote (audience, platform): a blocked term the
// member did not write leaves the stand-in. Code only; the term is the only ownership test.
export function ownedAssumption(
  assumption: Assumptions['audience'],
  industry: string | undefined,
  memberSource: string,
): Assumptions['audience'] {
  const row = industryRow(industry);
  return blockedTermIn(row, assumption.value, memberSource) === undefined ? assumption : { value: NOT_SPECIFIED, given: false };
}

// Rule 57 on the questions the member would read: a question whose text or any option holds a
// blocked term leaves whole, never one option (fewer than 3 audience options is a shape
// fault). A menu field's options are the guide's labels, so only its text is read.
export function questionsWithoutBlockedTerms(questions: readonly Question[], industry: string | undefined, memberSource: string): Question[] {
  const row = industryRow(industry);
  if (row.vocabulary_blocked.length === 0) return [...questions];
  return questions.filter((q) =>
    [q.text, ...(MENU_FIELDS.includes(q.field) ? [] : (q.options ?? []))].every((t) => blockedTermIn(row, t, memberSource) === undefined),
  );
}
