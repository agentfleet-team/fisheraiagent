import { draftSchema, revisionPatchSchema, strategySchema, type CopyDraft, type RevisionPatch, type Strategy } from './contract.js';

// The check node: parse the model output into a CopyDraft, then look for facts
// the brief and the brand text do not hold. The fact check is a deterministic
// floor under the prompt rule, not a proof: it catches invented numbers,
// URLs, e-mail addresses and capitalized Latin names. It does not catch an
// invented plain-word claim.

export type CheckResult =
  | { ok: true; draft: CopyDraft; strategy: Strategy }
  | { ok: false; kind: 'unreadable' | 'invented'; problems: string[] };

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;

// The model's draft answer: the five copy fields plus the strategy.
const modelDraftSchema = draftSchema.extend({ strategy: strategySchema }).strict();

export function parseDraft(raw: string): { draft: CopyDraft; strategy: Strategy } | undefined {
  const trimmed = raw.trim();
  const text = FENCE.exec(trimmed)?.[1] ?? trimmed;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = modelDraftSchema.safeParse(json);
  if (!parsed.success) return undefined;
  const { strategy, ...draft } = parsed.data;
  return { draft, strategy };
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

// The rationale is member-facing text, so it gets the same fact scan as the
// copy: a life-force claim cannot carry a fact the sources lack. The names of
// the framework and the drive set are not facts; they are removed first.
const FRAMEWORK_TERMS = /\bAIDA\b|\bLife Force 8\b|\bLF8\b|\bCashvertising\b/g;
const rationaleText = (s: Strategy): string => s.rationale.replace(FRAMEWORK_TERMS, '');

function factProblems(draft: CopyDraft, strategy: Strategy | undefined, sourceRaw: string, sourcePhrase: string): string[] {
  const source = norm(sourceRaw);
  const sourceLower = source.toLowerCase();
  const sourceNumbers = new Set(numbers(source));
  const sourceLinks = new Set(links(source));
  const text = strategy === undefined ? draftText(draft) : `${draftText(draft)}\n${rationaleText(strategy)}`;
  const problems: string[] = [];
  for (const n of new Set(numbers(text))) {
    if (!sourceNumbers.has(n)) problems.push(`the number ${n} is in ${sourcePhrase}`);
  }
  for (const l of new Set(links(text))) {
    if (!sourceLinks.has(l)) problems.push(`the link or address ${l} is in ${sourcePhrase}`);
  }
  for (const name of new Set(names(text))) {
    if (!sourceLower.includes(name)) problems.push(`the name ${name} is in ${sourcePhrase}`);
  }
  return problems;
}

export function checkDraft(raw: string, sources: { brief: string; brandText: string }): CheckResult {
  const parsed = parseDraft(raw);
  if (parsed === undefined) {
    return { ok: false, kind: 'unreadable', problems: ['the output is not the required JSON object'] };
  }
  const { draft, strategy } = parsed;
  const problems = factProblems(draft, strategy, `${sources.brief}\n${sources.brandText}`, 'neither the brief nor the brand text');
  return problems.length === 0 ? { ok: true, draft, strategy } : { ok: false, kind: 'invented', problems };
}

export interface ReviseSources {
  brief: string;
  brandText: string;
  comment: string;
  previous: CopyDraft;
  // The strategy of `previous`; absent for a version made before stage 3.
  previousStrategy?: Strategy | undefined;
}

// The revision patch: a {"changes": {...}} object. Fields it does not name are
// not the model's to touch — the merge takes them from the previous version,
// so they stay byte-identical.
export function parseRevision(raw: string): RevisionPatch | undefined {
  const trimmed = raw.trim();
  const text = FENCE.exec(trimmed)?.[1] ?? trimmed;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = revisionPatchSchema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}

// The fact sources of a revision add the comment and the previous draft: the
// comment is a member-given fact source, and every fact the previous draft
// holds already passed its own check (possibly against an earlier comment).
export function checkRevision(raw: string, sources: ReviseSources): CheckResult {
  const patch = parseRevision(raw);
  if (patch === undefined) {
    return {
      ok: false,
      kind: 'unreadable',
      problems: ['the output is not a {"changes": {...}} object that names at least one field to change'],
    };
  }
  // The strategy carries over unless the patch replaces it. A version without
  // one must get one from the patch.
  const strategy = patch.strategy ?? sources.previousStrategy;
  if (strategy === undefined) {
    return { ok: false, kind: 'unreadable', problems: ['the output has no "strategy" object and the previous version has none'] };
  }
  const draft: CopyDraft = { ...sources.previous, ...patch.changes };
  const previousRationale = sources.previousStrategy === undefined ? '' : `\n${rationaleText(sources.previousStrategy)}`;
  const source = `${sources.brief}\n${sources.brandText}\n${sources.comment}\n${draftText(sources.previous)}${previousRationale}`;
  // A kept strategy already passed its check; only a new one is scanned.
  const problems = factProblems(
    draft,
    patch.strategy,
    source,
    'none of the brief, the brand text, the comment or the previous draft',
  );
  return problems.length === 0 ? { ok: true, draft, strategy } : { ok: false, kind: 'invented', problems };
}
