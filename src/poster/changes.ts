// A picture comment is one change per round unless the member lists several
// explicitly (vendor rule: change only X, list what stays). An explicit list is
// lexical, never semantic: separate lines, numbered or bulleted items, a
// semicolon, or a further instruction joined by "and" or a full stop. A
// segment starts a new change only when it opens with an edit verb, so a
// phrase like "salt and pepper" stays one change. More changes than the limit
// fold into the last one, so nothing the member wrote is dropped.

// A bullet or number at the start of an item: "1.", "2)", "-", "•", "①".
const MARKER = /^\s*(?:\d{1,2}[.)、]|[-*•]|[①-⑩])\s*/;

const EDIT_VERB =
  /^(?:then\s+|also\s+|and\s+)?(?:make|remove|add|change|turn|lift|move|replace|brighten|darken|warm|cool|soften|sharpen|crop|shift|swap|delete|fix|increase|decrease|reduce|raise|lower|rotate|enlarge|shrink|clean|blur|tilt|set|put|keep|use|show|place)\b/i;

// Split points that only count when an instruction follows.
const SOFT = /(?<=[.!?。！？])\s+|\s+(?:and|then|also)\s+(?=\S)/i;

function split(line: string): string[] {
  const out: string[] = [];
  let rest = line;
  for (;;) {
    const m = SOFT.exec(rest);
    if (m === null) break;
    const next = rest.slice(m.index + m[0].length);
    if (!EDIT_VERB.test(next)) {
      // Not an instruction: look past this point.
      const after = split(next);
      return [...out, [rest.slice(0, m.index + m[0].length), after[0] ?? ''].join('').trim(), ...after.slice(1)];
    }
    out.push(rest.slice(0, m.index).replace(/[,，]$/, '').trim());
    rest = next.replace(/^(?:and|then|also)\s+/i, '');
  }
  out.push(rest.trim());
  return out;
}

export function splitChanges(comment: string, limit: number): string[] {
  const items: string[] = [];
  for (const line of comment.split(/\r?\n/)) {
    for (const hard of line.split(/[;；]/)) {
      const text = hard.replace(MARKER, '').trim();
      if (text === '') continue;
      for (const part of split(text)) if (part !== '') items.push(part);
    }
  }
  if (items.length <= limit) return items.length === 0 ? [comment.trim()] : items;
  const head = items.slice(0, limit - 1);
  return [...head, items.slice(limit - 1).join(' ')];
}
