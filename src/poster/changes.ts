// A picture comment is one change per request (vendor rule: change only X,
// list what stays). Code never splits a member's words by punctuation, so a
// quoted label such as "Wash; dry flat" stays whole. Several changes are
// sent only when the member submits them as separate list items: two or more
// lines that each start with a bullet or a number. One instruction goes to the
// provider per call. A list longer than the limit is refused (see
// `tooManyChanges`), never merged into one instruction.

// A bullet or number at the start of an item: "1.", "2)", "-", "•", "①".
const MARKER = /^\s*(?:\d{1,2}[.)、]|[-*•]|[①-⑩])\s+/;

function listItems(comment: string): string[] | undefined {
  const lines = comment.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length < 2 || !lines.every((line) => MARKER.test(line))) return undefined;
  return lines.map((line) => line.replace(MARKER, '').trim()).filter((item) => item !== '');
}

export function splitChanges(comment: string): string[] {
  return listItems(comment) ?? [comment.trim()];
}

export const tooManyChanges = (comment: string, limit: number): boolean => splitChanges(comment).length > limit;
