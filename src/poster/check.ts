import { draftSchema, type CopyDraft } from './contract.js';

// The check node: parse the model output into a CopyDraft, then look for facts
// the brief and the brand text do not hold. The fact check is a deterministic
// floor under the prompt rule, not a proof: it catches invented numbers,
// URLs, e-mail addresses and capitalized Latin names. It does not catch an
// invented plain-word claim.

export type CheckResult =
  | { ok: true; draft: CopyDraft }
  | { ok: false; kind: 'unreadable' | 'invented'; problems: string[] };

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;

export function parseDraft(raw: string): CopyDraft | undefined {
  const trimmed = raw.trim();
  const text = FENCE.exec(trimmed)?.[1] ?? trimmed;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = draftSchema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}

const norm = (s: string): string => s.normalize('NFKC');

function numbers(text: string): string[] {
  return (norm(text).match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ''));
}

function links(text: string): string[] {
  return (norm(text).match(/https?:\/\/[^\s)）」]+|[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? []).map((l) =>
    l.replace(/[.,;:!?]+$/, '').toLowerCase(),
  );
}

// Latin tokens with an uppercase letter that do not open a sentence.
function names(text: string): string[] {
  const out: string[] = [];
  const t = norm(text);
  const re = /[A-Za-z][A-Za-z0-9]*/g;
  for (let m = re.exec(t); m !== null; m = re.exec(t)) {
    const token = m[0];
    if (token.length < 2 || !/[A-Z]/.test(token)) continue;
    const head = t.slice(0, m.index);
    // A line start or a sentence start is capitalized by grammar, not by name.
    if (/(^|\n)[\s"'“”‘’(（「\-•*]*$/.test(head)) continue;
    const before = head.replace(/[\s"'“”‘’(（「]+$/, '');
    if (before === '' || /[.!?。！？:：]$/.test(before)) continue;
    out.push(token.toLowerCase());
  }
  return out;
}

function draftText(d: CopyDraft): string {
  return [d.headline, d.sub, d.body, ...d.selling_points, d.cta].join('\n');
}

export function checkDraft(raw: string, sources: { brief: string; brandText: string }): CheckResult {
  const draft = parseDraft(raw);
  if (draft === undefined) {
    return { ok: false, kind: 'unreadable', problems: ['the output is not the required JSON object'] };
  }
  const source = norm(`${sources.brief}\n${sources.brandText}`);
  const sourceLower = source.toLowerCase();
  const sourceNumbers = new Set(numbers(source));
  const sourceLinks = new Set(links(source));
  const text = draftText(draft);
  const problems: string[] = [];
  for (const n of new Set(numbers(text))) {
    if (!sourceNumbers.has(n)) problems.push(`the number ${n} is in neither the brief nor the brand text`);
  }
  for (const l of new Set(links(text))) {
    if (!sourceLinks.has(l)) problems.push(`the link or address ${l} is in neither the brief nor the brand text`);
  }
  for (const name of new Set(names(text))) {
    if (!sourceLower.includes(name)) problems.push(`the name ${name} is in neither the brief nor the brand text`);
  }
  return problems.length === 0 ? { ok: true, draft } : { ok: false, kind: 'invented', problems };
}
