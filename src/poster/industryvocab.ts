// The industry vocabulary check (#275, intent rule 57): the words an industry row bars
// from delivered copy and reply. The term sets are data (guides/data/vocabulary-sets.json);
// the row names the sets it blocks (vocabulary_blocked). Code decides; no model is read here.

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
