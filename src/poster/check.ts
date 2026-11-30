import {
  MAX_ANGLE_CHARS,
  MAX_FEELING_CHARS,
  draftSchema,
  OPEN_FIELDS,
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
import { FAB_SOURCES, HOOKS, MAX_FAB, VARIANT_FORMULAS, fieldRuleProblems, isFragmentOf, propositionProblems } from './guide/expert.js';
import { desireProblems } from './judge.js';
import { AUDIENCE_OPTIONS, MENU_FOR_QUESTION, claimHits, type ClaimHit } from './guide/checks.js';
import type { VersionScore } from './score.js';
import { internalTermPattern } from './vocabulary.js';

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
  // The hook and the variant formula the version took from the guide menus.
  hook?: string;
  formula?: string;
}

// The brief the engine froze before writing (guide: brief fields): each entry
// says whether the member gave it or the engine assumed it. Internal record.
export interface FrozenBrief {
  proposition: { value: string; given: boolean };
  offer: { value: string; given: boolean };
  period: { value: string; given: boolean };
  proof: { items: string[]; given: boolean };
}

export interface CheckPass {
  ok: true;
  versions: CopyVersion[];
  assumptions: Assumptions;
  questions: Question[];
  strategies: InternalStrategy[];
  brief?: FrozenBrief;
  // Versions the claims judge found unsupported, by index. They are withheld
  // when the repair call does not fix them (guide: delivery rule).
  unsupported: number[];
}

// `misaligned` is the S20 hint: the independent judge read a headline as a
// different desire than the chosen lead. It is a hint, not a gate (port map
// CP-08: a failed judge row withholds nothing but an unsupported claim), so it
// carries the candidate that stands when the repair call does not fix it.
// `unsupported` is the claims judge's verdict (CP-14): the repair call gets
// one try, then the candidate stands without the withheld versions.
export type CheckResult =
  | CheckPass
  | { ok: false; kind: 'unreadable' | 'invented'; problems: string[] }
  | { ok: false; kind: 'misaligned' | 'unsupported'; problems: string[]; candidate: CheckPass };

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

// S20 (internal), the claims half: the drivers named in "life_forces" come
// from the three the engine considered, and the writer says the headline leads
// with the first one. Both inputs are required. The writer's word is not the
// evidence: the independent judge (judge.ts) reads the headline itself.
export function driverProblems(v: {
  life_forces: readonly number[];
  considered?: readonly number[] | undefined;
  headline_leads?: number | undefined;
}): string[] {
  const out: string[] = [];
  const lead = v.life_forces[0];
  if (v.considered === undefined) out.push('"considered" is required with "life_forces"');
  else if (v.life_forces.some((d) => !v.considered?.includes(d))) out.push('a driver is not one of the three considered');
  if (v.headline_leads === undefined) out.push('"headline_leads" is required with "life_forces"');
  else if (v.headline_leads !== lead) out.push('the headline leads with a driver other than the first one named');
  return out;
}

// A selling point (guide: FAB object): a feature quoted from the brief or the
// brand text, the benefit it gives, and where the quote came from.
const fabSchema = z
  .object({
    feature: z.string().trim().min(1).max(120),
    benefit: z.string().trim().min(1).max(160),
    source: z.enum(FAB_SOURCES),
    quote: z.string().trim().min(1).max(200),
  })
  .strict();
export type Fab = z.infer<typeof fabSchema>;
const fabListSchema = z.array(fabSchema).max(MAX_FAB);

const hookSchema = z.string().refine((h) => HOOKS.includes(h), { message: 'hook is not on the menu' });
const formulaSchema = z.string().refine((f) => VARIANT_FORMULAS.includes(f), { message: 'formula is not on the menu' });

const briefFieldSchema = z.object({ value: z.string().trim().max(240), given: z.boolean() }).strict();
const frozenBriefSchema = z
  .object({
    proposition: z.object({ value: z.string().trim().min(1).max(240), given: z.boolean() }).strict(),
    offer: briefFieldSchema,
    period: briefFieldSchema,
    proof: z.object({ items: z.array(z.string().trim().min(1).max(200)).max(6), given: z.boolean() }).strict(),
  })
  .strict();

const versionInputSchema = draftSchema
  .omit({ selling_points: true })
  .extend({
    selling_points: fabListSchema,
    hook: hookSchema,
    formula: formulaSchema,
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

const openQuestionSchema = z
  .object({ field: z.enum(OPEN_FIELDS), text: z.string().trim().min(1).max(240) })
  .strict();

const modelDraftSchema = z
  .object({
    purpose: purposeInputSchema,
    audience: stringAssumptionSchema,
    platform: stringAssumptionSchema,
    brief: frozenBriefSchema,
    questions: z.array(questionSchema).max(3),
    // Consultant duty 2: offer details, price and period the sources lack are
    // asked, never invented. They reach the member as plain questions.
    open_questions: z.array(openQuestionSchema).max(3).optional(),
    versions: z.array(versionInputSchema).length(3),
  })
  .strict();

// The revision patch: a {"changes": {...}} object. Fields it does not name
// are not the model's to touch — the merge takes them from the previous
// version, so they stay byte-identical.
const modelReviseSchema = z
  .object({
    changes: draftSchema
      .omit({ selling_points: true })
      .extend({ selling_points: fabListSchema })
      .partial()
      .refine((c) => Object.keys(c).length > 0, {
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

// Words a member never sees: framework names, Life Force names and codes and
// rubric terms. The list is built from the guide data (vocabulary.ts). A
// member-visible string that holds one is refused.
export function memberTextProblem(text: string): string | undefined {
  const match = internalTermPattern().exec(norm(text));
  return match === null ? undefined : `"${match[0]}" is internal vocabulary — use plain words`;
}

// Generated text (headline, sub, body, points, cta, the assumptions the page
// shows) must not carry internal vocabulary either. A term the member wrote in
// the brief, the brand text, the comment or a literal replacement is the
// member's own word and stays.
export function copyTextProblem(text: string, memberSource: string): string | undefined {
  const own = norm(memberSource).toLowerCase();
  for (const m of norm(text).matchAll(internalTermPattern('giu'))) {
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

// The selling points as the member-visible strings the poster carries.
export const sellingPointText = (f: Fab): string => `${f.feature}: ${f.benefit}`;

// Selling points (guide: FAB object): the quote is a verbatim fragment of the
// source it names, and the feature is a verbatim fragment of the quote.
function fabProblems(points: readonly Fab[], requestText: string, brandText: string): string[] {
  const out: string[] = [];
  points.forEach((f, i) => {
    const source = f.source === 'REQUEST' ? requestText : brandText;
    if (!isFragmentOf(f.quote, source)) out.push(`selling point ${i + 1}: the quote is not a verbatim fragment of the ${f.source === 'REQUEST' ? 'brief' : 'brand text'}`);
    if (!isFragmentOf(f.feature, f.quote)) out.push(`selling point ${i + 1}: the feature is not a verbatim fragment of its quote`);
  });
  return out;
}

// The frozen brief: the proposition is one offer, the proof items and the
// offer and period facts are copied from the sources, never improved.
function briefProblems(brief: FrozenBrief, sourceText: string): string[] {
  const out = propositionProblems(brief.proposition).map((p) => `brief: ${p}`);
  for (const item of brief.proof.items) {
    if (!isFragmentOf(item, sourceText)) out.push(`brief: the proof "${item}" is not a verbatim fragment of the sources`);
  }
  const briefFacts: ('offer' | 'period')[] = ['offer', 'period'];
  for (const name of briefFacts) {
    const value = brief[name].value;
    if (value !== '' && !isFragmentOf(value, sourceText)) out.push(`brief: the ${name} is not a verbatim fragment of the sources`);
  }
  return out;
}

// The three versions take three different formulas and three different hooks
// (variant slots).
function slotProblems(versions: readonly { formula: string; hook: string }[]): string[] {
  const out: string[] = [];
  if (new Set(versions.map((v) => v.formula)).size !== versions.length) out.push('the three versions must take three different formulas');
  if (new Set(versions.map((v) => v.hook)).size !== versions.length) out.push('the three versions must take three different hooks');
  return out;
}

export interface DraftSources {
  brief: string;
  brandText: string;
  // The purpose the member gave with the request; absent, the model's
  // inferred value stands (marked assumed).
  givenPurpose?: Purpose | undefined;
  // The desire the independent judge read in each version's headline (0 =
  // none), in version order. Absent, S20's judged half has not run.
  headlineDesires?: readonly number[] | undefined;
  // The scorer's verdict per version, in version order. Absent, the rubric and
  // the claims judge have not run.
  scores?: readonly VersionScore[] | undefined;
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
    for (const o of q.options ?? []) {
      const badOption = memberTextProblem(o);
      if (badOption) out.push(`a question option ${badOption}`);
    }
    // Reply rule: audience options are proposed for this product, 3 to 4.
    if (q.field === 'audience' && q.options !== undefined && (q.options.length < AUDIENCE_OPTIONS.min || q.options.length > AUDIENCE_OPTIONS.max)) {
      out.push(`the audience question needs ${AUDIENCE_OPTIONS.min} to ${AUDIENCE_OPTIONS.max} options, not ${q.options.length}`);
    }
  }
  return out;
}

// A decision menu's choices ride on the question of its field as plain
// options; a model-proposed option list (audience) stays.
export const withMenuOptions = (questions: readonly Question[]): Question[] =>
  questions.map((q) => {
    const menu = MENU_FOR_QUESTION[q.field];
    return q.options !== undefined || menu === undefined ? q : { ...q, options: [...menu.options] };
  });

// The prohibited-claim rows (guide: jurisdiction pack) against the member-
// visible copy of one version. A term the member did not write is an unsupported
// claim; a term the member wrote that the law still refuses is a plain hint.
function claimProblems(text: string, memberText: string): { unsupported: string[]; hints: string[] } {
  const seen = new Set<string>();
  const unsupported: string[] = [];
  const hints: string[] = [];
  for (const h of claimHits(text, memberText)) {
    if (seen.has(h.term)) continue;
    seen.add(h.term);
    if (!h.memberWrote) unsupported.push(`"${h.term}" is a claim the sources do not hold (${h.law})`);
    else if (!h.sourceAllowed) hints.push(claimHint(h));
  }
  return { unsupported, hints };
}

const claimHint = (h: ClaimHit): string => `"${h.term}" can break advertising rules (${h.law}). You may want to reword it.`;

// The hints of one version: the failed rows of the scorer in plain words (a
// reason that holds internal vocabulary is dropped), then the code hints.
function versionHints(score: VersionScore | undefined, code: readonly string[]): string[] {
  const rows = (score?.failed ?? []).filter((r) => memberTextProblem(r) === undefined);
  return [...new Set([...rows, ...code])].slice(0, 12);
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
  // An offer or period the member gave needs no question.
  const open = (parsed.open_questions ?? []).filter((q) => !(q.field === 'offer' && parsed.brief.offer.given) && !(q.field === 'period' && parsed.brief.period.given));
  const questions = normalizeQuestions([...parsed.questions, ...open], assumptions);
  const problems = [...labelProblems(parsed.versions), ...questionProblems(questions)];
  const own = `${sources.brief}\n${sources.brandText}`;
  problems.push(...briefProblems(parsed.brief, own), ...slotProblems(parsed.versions));
  const shown: [string, string][] = [
    ['audience', assumptions.audience.value],
    ['platform', assumptions.platform.value],
  ];
  for (const [name, value] of shown) {
    const bad = copyTextProblem(value, own);
    if (bad) problems.push(`the ${name} assumption ${bad}`);
  }
  const drafts = parsed.versions.map((v) => ({ ...v, selling_points: v.selling_points.map(sellingPointText) }));
  parsed.versions.forEach((v, i) => {
    const d = drafts[i];
    if (d === undefined) return;
    const bad = copyTextProblem(draftText(d), own);
    if (bad) problems.push(`version ${i + 1}: the copy ${bad}`);
    for (const x of driverProblems(v)) problems.push(`version ${i + 1}: ${x}`);
    for (const x of fabProblems(v.selling_points, sources.brief, sources.brandText)) problems.push(`version ${i + 1}: ${x}`);
    for (const x of fieldRuleProblems(d, assumptions.purpose.value, sources.brief)) problems.push(`version ${i + 1}: ${x}`);
  });
  const briefText = [parsed.brief.proposition.value, parsed.brief.offer.value, parsed.brief.period.value].join('\n');
  const memberText = [briefText, ...drafts.map((d) => `${draftText(d)}\n${d.angle}\n${d.feeling ?? ''}`)].join('\n');
  const facts = factProblems(memberText, own, 'neither the brief nor the brand text');
  const codeHints: string[][] = drafts.map((d, i) => {
    const c = claimProblems(`${draftText(d)}\n${d.angle}\n${d.feeling ?? ''}`, own);
    facts.push(...c.unsupported.map((u) => `version ${i + 1}: ${u}`));
    return c.hints;
  });
  // A vocabulary or shape problem is a bad output, not a dishonest draft —
  // 'unreadable' names it; the problems still list any fact issue beside it.
  if (problems.length > 0) return { ok: false, kind: 'unreadable', problems: [...problems, ...facts] };
  if (facts.length > 0) return { ok: false, kind: 'invented', problems: facts };
  const versions: CopyVersion[] = drafts.map(
    ({ life_forces: _life, considered: _considered, headline_leads: _leads, hook: _hook, formula: _formula, ...v }, i) => {
      const hints = versionHints(sources.scores?.[i], codeHints[i] ?? []);
      return hints.length === 0 ? v : { ...v, hints };
    },
  );
  const strategies: InternalStrategy[] = parsed.versions.map((v) => ({
    frame: FRAME_OF[assumptions.purpose.value],
    life_forces: v.life_forces,
    hook: v.hook,
    formula: v.formula,
  }));
  const unsupported = (sources.scores ?? []).flatMap((s, i) => (s.unsupported ? [i] : []));
  const pass: CheckPass = { ok: true, versions, assumptions, questions: withMenuOptions(questions), strategies, brief: parsed.brief, unsupported };
  const judged = sources.headlineDesires;
  const s20 = judged === undefined ? [] : desireProblems(parsed.versions.map((v) => v.life_forces[0] ?? 0), judged);
  const claims = unsupported.map((i) => `version ${i + 1}: ${sources.scores?.[i]?.claimsReason ?? 'a claim the sources do not hold'}`);
  if (claims.length > 0) return { ok: false, kind: 'unsupported', problems: [...claims, ...s20], candidate: pass };
  if (s20.length > 0) return { ok: false, kind: 'misaligned', problems: s20, candidate: pass };
  return pass;
}

// A rule problem names its field first ("the headline ..."). A revision is
// held to the rules only for the fields the model just wrote; a field the
// member replaced word for word is the member's text.
function changedFieldProblems(problems: string[], written: ReadonlySet<string>): string[] {
  return problems.filter((p) => {
    if (p.startsWith('the body holds')) return written.has('body') || written.has('cta');
    return [...written].some((f) => p.startsWith(`the ${f} `));
  });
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
  // The desire the independent judge read in the revised headline (0 = none).
  headlineDesire?: number | undefined;
  // The scorer's verdict on the revised version.
  score?: VersionScore | undefined;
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
  const { selling_points: patchedPoints, ...patchedText } = patch.changes;
  const draft: CopyDraft = {
    ...sources.previous,
    ...patchedText,
    ...(patchedPoints === undefined ? {} : { selling_points: patchedPoints.map(sellingPointText) }),
    ...sources.replacements,
  };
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
  const patchedShown: [string, string | undefined][] = [
    ['audience', patched.audience?.value],
    ['platform', patched.platform?.value],
  ];
  for (const [name, value] of patchedShown) {
    const bad = value === undefined ? undefined : copyTextProblem(value, own);
    if (bad) problems.push(`the ${name} assumption ${bad}`);
  }
  // The member's comment is a request source for a quote; the replaced fields
  // are the member's own text and are not held to the guide's length rules.
  if (patchedPoints !== undefined) problems.push(...fabProblems(patchedPoints, `${sources.brief}\n${sources.comment}`, sources.brandText));
  const replaced = new Set(Object.keys(sources.replacements));
  const written = new Set(Object.keys(patchedText).filter((f) => !replaced.has(f)));
  problems.push(...changedFieldProblems(fieldRuleProblems(draft, assumptions.purpose.value, sources.brief), written));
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
  const claimed = claimProblems(`${memberText}`, source);
  facts.push(...claimed.unsupported);
  if (problems.length > 0) return { ok: false, kind: 'unreadable', problems: [...problems, ...facts] };
  if (facts.length > 0) return { ok: false, kind: 'invented', problems: facts };
  const lead = patch.life_forces?.[0];
  const hints = versionHints(sources.score, claimed.hints);
  const unsupported = sources.score?.unsupported === true ? [0] : [];
  const pass: CheckPass = {
    ok: true,
    versions: [hints.length === 0 ? version : { ...version, hints }],
    assumptions,
    questions: withMenuOptions(questions),
    strategies: [{ frame: FRAME_OF[assumptions.purpose.value], life_forces: patch.life_forces ?? [] }],
    unsupported,
  };
  if (sources.score?.unsupported === true) {
    const s20 = lead === undefined || sources.headlineDesire === undefined ? [] : desireProblems([lead], [sources.headlineDesire]);
    return { ok: false, kind: 'unsupported', problems: [sources.score.claimsReason, ...s20], candidate: pass };
  }
  if (lead !== undefined && sources.headlineDesire !== undefined) {
    const s20 = desireProblems([lead], [sources.headlineDesire]);
    if (s20.length > 0) return { ok: false, kind: 'misaligned', problems: s20, candidate: pass };
  }
  return pass;
}
