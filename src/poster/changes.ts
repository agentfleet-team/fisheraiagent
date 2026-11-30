// A picture comment can name several changes. A provider edit takes one at a
// time (vendor rule: change only X, list what stays), so the comment is split
// into its changes and each runs as its own edit. Splitting is lexical, never
// semantic: lines, numbered items, semicolons and sentences. More changes than
// the limit fold into the last one, so nothing the member wrote is dropped.

// A bullet or number at the start of an item: "1.", "2)", "-", "•", "①".
const MARKER = /^\s*(?:\d{1,2}[.)、]|[-*•]|[①-⑩])\s*/;

export function splitChanges(comment: string, limit: number): string[] {
  const items: string[] = [];
  for (const line of comment.split(/\r?\n/)) {
    for (const part of line.split(/[;；]|(?<=[。！？])|(?<=[.!?])\s+/)) {
      const text = part.replace(MARKER, '').trim();
      if (text !== '') items.push(text);
    }
  }
  if (items.length <= limit) return items.length === 0 ? [comment.trim()] : items;
  const head = items.slice(0, limit - 1);
  return [...head, items.slice(limit - 1).join(' ')];
}
