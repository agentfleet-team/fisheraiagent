import {
  MAX_ANGLE_CHARS,
  MAX_FEELING_CHARS,
  draftSchema,
  normalizeQuestions,
  purposeSchema,
  questionSchema,
  type AssumptionField,
  type Assumptions,
  type CopyDraft,
  type CopyVersion,
  type Purpose,
  type Question,
} from './contract.js';
import { z } from 'zod';
import { FRAME_OF, type FrameId } from './copyprompt.js';

// The check node: parse the model output into the agreed JSON object, then
// look for facts the brief and the brand text do not hold. The fact check is
// a deterministic floor under the prompt rule, not a proof: it catches
// invented numbers, URLs, e-mail addresses and capitalized Latin names. It
// does not catch an invented plain-word claim.
//
// A framework name, a Life Force code or a rubric term in a member-visible
// string is a refuse, not a warning: the labels the member sees must be
// plain words a member would write (#155). The frame and the Life Force
// numbers stay in the record and the logs only.

// The internal strategy travels to the record and the logs: the frame the
// purpose picked and the drivers the draft leaned on. It never reaches the
// member-facing result.
export interface InternalStrategy {
  frame: FrameId;
  life_forces: number[];
}

export type CheckResult =
  | {
      ok: true;
      versions: CopyVersion[];
      assumptions: Assumptions;
      questions: Question[];
      strategies: InternalStrategy[];
    }
  | { ok: false; kind: 'unreadable' | 'invented'; problems: string[] };

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;

const lifeForcesSchema = z
  .array(z.number().int().min(1).max(8))
  .min(1)
  .max(2)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'life forces must be distinct' });

// The model's draft answer: the assumptions block, the numbered questions
// and exactly three strategy-differentiated versions. `life_forces` is the
// internal appeal tag; it is removed before the result reaches the member.
const consideredSchema = z
  .array(z.number().int().min(1).max(8))
  .length(3)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'considered drivers must be distinct' });
const driverSchema = z.number().int().min(1).max(8);

// S20 (internal): the drivers named in "life_forces" come from the three the
// engine considered, and the headline leads with the first one.
export function driverProblems(v: {
  life_forces: readonly number[];
  considered?: readonly number[] | undefined;
  headline_leads?: number | undefined;
}): string[] {
  const out: string[] = [];
  const lead = v.life_forces[0];
  if (v.considered !== undefined) {
    const outside = v.life_forces.filter((d) => !v.considered?.includes(d));
    if (outside.length > 0) out.push('a driver is not one of the three considered');
  }
  if (v.headline_leads !== undefined && v.headline_leads !== lead) {
    out.push('the headline leads with a driver other than the first one named');
  }
  return out;
}

const versionInputSchema = draftSchema
  .extend({
    angle: z.string().trim().min(1).max(MAX_ANGLE_CHARS),
    feeling: z.string().trim().min(1).max(MAX_FEELING_CHARS),
    life_forces: lifeForcesSchema,
    considered: consideredSchema,
    headline_leads: driverSchema,
  })
  .strict();

const stringAssumptionSchema = z
  .object({ value: z.string().trim().min(1).max(160), given: z.boolean() })
  .strict();
const purposeInputSchema = z
  .object({ value: purposeSchema, given: z.boolean() })
  .strict();

const modelDraftSchema = z
  .object({
    purpose: purposeInputSchema,
    audience: stringAssumptionSchema,
    platform: stringAssumptionSchema,
    questions: z.array(questionSchema).max(3),
    versions: z.array(versionInputSchema).length(3),
  })
  .strict();

// The revision patch: a {"changes": {...}} object. Fields it does not name
// are not the model's to touch — the merge takes them from the previous
// version, so they stay byte-identical.
const modelReviseSchema = z
  .object({
    changes: draftSchema.partial().refine((c) => Object.keys(c).length > 0, {
      message: 'changes must name at least one field',
    }),
    angle: z.string().trim().min(1).max(MAX_ANGLE_CHARS).optional(),
    feeling: z.string().trim().min(1).max(MAX_FEELING_CHARS).optional(),
    life_forces: lifeForcesSchema.optional(),
    considered: consideredSchema.optional(),
    headline_leads: driverSchema.optional(),
    assumptions: z
      .object({
        purpose: purposeInputSchema.optional(),
        audience: stringAssumptionSchema.optional(),
        platform: stringAssumptionSchema.optional(),
      })
      .strict()
      .optional(),
    questions: z.array(questionSchema).max(3).optional(),
  })
  .strict();

export type ModelDraft = z.infer<typeof modelDraftSchema>;
export type ModelRevision = z.infer<typeof modelReviseSchema>;

function parseJson<T>(raw: string, schema: z.ZodType<T>): T | undefined {
  const trimmed = raw.trim();
  const text = FENCE.exec(trimmed)?.[1] ?? trimmed;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}

export function parseDraft(raw: string): ModelDraft | undefined {
  return parseJson(raw, modelDraftSchema);
}

export function parseRevision(raw: string): ModelRevision | undefined {
  return parseJson(raw, modelReviseSchema);
}

const norm = (s: string): string => s.normalize('NFKC');

// Words a member never sees: framework names, Life Force codes and rubric
// terms. A member-visible string that holds one is refused.
const FORBIDDEN_MEMBER_TERMS =
  /\b(aida|aidca|aidma|aisas|bab|4p'?s|4u|pas|vpc|fab|rfm|decax|storybrand|jtbd|tofu|mofu|bofu|hormozi|cialdini|schwartz|messy\s+middle|learned\s+wants?|blind\s*spots?|life\s*force\s*-?\s*(?:8|eight)?|lf\s*-?\s*\d|cashvertising|rubric|framework)\b/iu;

export function memberTextProblem(text: string): string | undefined {
  const match = FORBIDDEN_MEMBER_TERMS.exec(norm(text));
  return match === null ? undefined : `"${match[0]}" is internal vocabulary — use plain words`;
}

// Generated copy (headline, sub, body, points, cta) must not carry internal
// vocabulary either. A term the member wrote in the brief, the brand text, the
// comment or a literal replacement is the member's own word and stays.
export function copyTextProblem(text: string, memberSource: string): string | undefined {
  const re = new RegExp(FORBIDDEN_MEMBER_TERMS.source, 'giu');
  const own = norm(memberSource).toLowerCase();
  for (const m of norm(text).matchAll(re)) {
    if (!own.includes(m[0].toLowerCase())) return `"${m[0]}" is internal vocabulary — use plain words`;
  }
  return undefined;
}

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

const draftText = (d: CopyDraft): string => [d.headline, d.sub, d.body, ...d.selling_points, d.cta].join('\n');

// The fact scan covers every member-visible string the model wrote: the
// five copy fields, the angle label and the feeling phrase. Questions and
// assumption values are the member's own context, not copy claims.
function factProblems(text: string, sourceRaw: string, sourcePhrase: string): string[] {
  const source = norm(sourceRaw);
  const sourceLower = source.toLowerCase();
  const sourceNumbers = new Set(numbers(source));
  const sourceLinks = new Set(links(source));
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

export interface DraftSources {
  brief: string;
  brandText: string;
  // The purpose the member gave with the request; absent, the model's
  // inferred value stands (marked assumed).
  givenPurpose?: Purpose | undefined;
}

// The angle labels and feeling phrases are member-visible: refuse a label
// that holds internal vocabulary, and require the three labels to differ —
// the versions differ in approach, not in wording.
function labelProblems(versions: readonly { angle: string; feeling?: string | undefined }[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  versions.forEach((v, i) => {
    const labelled: [string, string | undefined][] = [
      ['angle', v.angle],
      ['feeling', v.feeling],
    ];
    for (const [name, text] of labelled) {
      if (text === undefined) continue;
      const bad = memberTextProblem(text);
      if (bad) problems.push(`version ${i + 1}: the ${name} ${bad}`);
    }
    const key = v.angle.trim().toLowerCase();
    if (seen.has(key)) problems.push('the angle labels must differ — each version is a different approach');
    seen.add(key);
  });
  return problems;
}

function questionProblems(questions: readonly Question[]): string[] {
  const out: string[] = [];
  for (const q of questions) {
    const bad = memberTextProblem(q.text);
    if (bad) out.push(`a question ${bad}`);
  }
  return out;
}

export function checkDraft(raw: string, sources: DraftSources): CheckResult {
  const parsed = parseDraft(raw);
  if (parsed === undefined) {
    return {
      ok: false,
      kind: 'unreadable',
      problems: ['the output is not the required JSON object (purpose, audience, platform, questions, versions)'],
    };
  }
  const assumptions: Assumptions = {
    purpose:
      sources.givenPurpose === undefined ? parsed.purpose : { value: sources.givenPurpose, given: true },
    audience: parsed.audience,
    platform: parsed.platform,
  };
  const questions = normalizeQuestions(parsed.questions, assumptions);
  const problems = [...labelProblems(parsed.versions), ...questionProblems(questions)];
  parsed.versions.forEach((v, i) => {
    const bad = copyTextProblem(draftText(v), `${sources.brief}\n${sources.brandText}`);
    if (bad) problems.push(`version ${i + 1}: the copy ${bad}`);
    for (const d of driverProblems(v)) problems.push(`version ${i + 1}: ${d}`);
  });
  const memberText = parsed.versions.map((v) => `${draftText(v)}\n${v.angle}\n${v.feeling}`).join('\n');
  const facts = factProblems(memberText, `${sources.brief}\n${sources.brandText}`, 'neither the brief nor the brand text');
  // A vocabulary or shape problem is a bad output, not a dishonest draft —
  // 'unreadable' names it; the problems still list any fact issue beside it.
  if (problems.length > 0) return { ok: false, kind: 'unreadable', problems: [...problems, ...facts] };
  if (facts.length > 0) return { ok: false, kind: 'invented', problems: facts };
  const versions: CopyVersion[] = parsed.versions.map(({ life_forces: _life, considered: _considered, headline_leads: _leads, ...v }) => v);
  const strategies: InternalStrategy[] = parsed.versions.map((v) => ({
    frame: FRAME_OF[assumptions.purpose.value],
    life_forces: v.life_forces,
  }));
  return { ok: true, versions, assumptions, questions, strategies };
}

export interface ReviseSources {
  brief: string;
  brandText: string;
  comment: string;
  previous: CopyDraft;
  // The previous version's labels; kept when the model does not change them.
  angle?: string | undefined;
  feeling?: string | undefined;
  // The assumptions line and the pending questions after the comment's
  // numbered answers were applied.
  assumptions: Assumptions;
  questions: Question[];
  // Fields the comment just answered — the member's word wins over the
  // model's assumptions patch.
  lockedFields: ReadonlySet<AssumptionField>;
  // Literal replacements the comment named ("headline: X"): applied
  // verbatim after the model's changes; the member's text wins.
  replacements: Readonly<Partial<CopyDraft>>;
  givenPurpose?: Purpose | undefined;
}

export function checkRevision(raw: string, sources: ReviseSources): CheckResult {
  const patch = parseRevision(raw);
  if (patch === undefined) {
    return {
      ok: false,
      kind: 'unreadable',
      problems: ['the output is not a {"changes": {...}} object that names at least one field to change'],
    };
  }
  const draft: CopyDraft = { ...sources.previous, ...patch.changes, ...sources.replacements };
  const version: CopyVersion = {
    ...draft,
    angle: patch.angle ?? sources.angle ?? 'updated draft',
    ...(patch.feeling !== undefined || sources.feeling !== undefined
      ? { feeling: patch.feeling ?? sources.feeling }
      : {}),
  };
  const base = sources.assumptions;
  const patched = patch.assumptions ?? {};
  const assumptions: Assumptions = {
    purpose:
      sources.givenPurpose !== undefined
        ? { value: sources.givenPurpose, given: true }
        : sources.lockedFields.has('purpose')
          ? base.purpose
          : (patched.purpose ?? base.purpose),
    audience: sources.lockedFields.has('audience') ? base.audience : (patched.audience ?? base.audience),
    platform: sources.lockedFields.has('platform') ? base.platform : (patched.platform ?? base.platform),
  };
  const questions = normalizeQuestions(patch.questions ?? sources.questions, assumptions);
  const problems = [...labelProblems([version]), ...questionProblems(questions)];
  const own = [sources.brief, sources.brandText, sources.comment, draftText(sources.previous), ...Object.values(sources.replacements)]
    .flat()
    .join('\n');
  const badCopy = copyTextProblem(draftText(draft), own);
  if (badCopy) problems.push(`the copy ${badCopy}`);
  if (patch.life_forces !== undefined) {
    for (const d of driverProblems({
      life_forces: patch.life_forces,
      considered: patch.considered,
      headline_leads: patch.headline_leads,
    })) {
      problems.push(d);
    }
  }
  // The fact sources of a revision add the comment and the previous draft:
  // the comment is a member-given fact source, and every fact the previous
  // draft holds already passed its own check.
  const previousText = [draftText(sources.previous), sources.angle, sources.feeling]
    .filter((s): s is string => s !== undefined)
    .join('\n');
  const memberText = [draftText(draft), version.angle, version.feeling].filter((s): s is string => s !== undefined).join('\n');
  const source = `${sources.brief}\n${sources.brandText}\n${sources.comment}\n${previousText}`;
  const facts = factProblems(memberText, source, 'none of the brief, the brand text, the comment or the previous draft');
  if (problems.length > 0) return { ok: false, kind: 'unreadable', problems: [...problems, ...facts] };
  if (facts.length > 0) return { ok: false, kind: 'invented', problems: facts };
  return {
    ok: true,
    versions: [version],
    assumptions,
    questions,
    strategies: [{ frame: FRAME_OF[assumptions.purpose.value], life_forces: patch.life_forces ?? [] }],
  };
}
