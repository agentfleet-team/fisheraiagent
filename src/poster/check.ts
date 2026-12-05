import {
  MAX_ANGLE_CHARS,
  MAX_FEELING_CHARS,
  MAX_NOTE_CHARS,
  draftSchema,
  OPEN_FIELDS,
  purposeSchema,
  questionSchema,
  type AssumptionField,
  type BrandPosition,
  type Assumptions,
  type CopyDraft,
  type CopyVersion,
  type Purpose,
  type Question,
} from './contract.js';
import { z } from 'zod';
import { FRAME_OF, type FrameId } from './copyprompt.js';
import { industryRow } from './industries.js';
import { industryVocabularyProblems, ownedAssumption, questionsWithoutBlockedTerms } from './industryvocab.js';
import { FAB_SOURCES, FIELD_RULES, HOOKS, MAX_FAB, NINE, VARIANT_FORMULAS, fieldRuleProblems, hasCjkChar, isCjkBrief, isFragmentOf, propositionProblems, type FieldLike } from './guide/expert.js';
import { desireProblems } from './judge.js';
import { MENU_FIELDS, type MemberLanguage } from './guide/menulabels.js';
import { AUDIENCE_OPTIONS, MAX_QUESTIONS, claimHits, normalizeQuestions, withMenuOptions, type ClaimHit, type Pack } from './guide/checks.js';
import { activeChecks, checklistFor, type CodeCheck } from './guide/copychecks.js';
import type { VersionScore } from './score.js';
import { ASSETS_UNUSED_KEY, FIND_BUY_MISSING_KEY, memberHint } from './guide/memberhints.js';
import { rankClaimsIn, rejectedWordsIn } from './guide/position.js';
import { findBuyMissing, positionAdviceKeys, rivalNamedIn, versionProcedureKeys } from './guide/procedures.js';
import { hardLabelPattern, internalTermPattern, methodLabelProblem, optionLabelProblem, sourceOwnsTerm } from './vocabulary.js';
import type { RawReply } from './guide/replycheck.js';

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
  // The one learned want (1 to 9) the version added, when it added one.
  learned_want?: number;
}

// The brief the engine froze before writing (guide: brief fields): each entry
// says whether the member gave it or the engine assumed it. Internal record.
export interface FrozenBrief {
  proposition: { value: string; given: boolean };
  offer: { value: string; given: boolean };
  period: { value: string; given: boolean };
  proof: { items: string[]; given: boolean };
}

// A writer reply longer than this is not a conversational reply; it is cut at the schema.
const MAX_REPLY_CHARS = 1200;

export interface CheckPass {
  ok: true;
  // The writer's conversational reply, unchecked; the job settles it (jobs.ts).
  reply?: RawReply;
  versions: CopyVersion[];
  assumptions: Assumptions;
  questions: Question[];
  strategies: InternalStrategy[];
  brief?: FrozenBrief;
  // Versions withheld by the claims judge, a rival rule or a deterministic fact
  // check, by index.
  unsupported: number[];
  // The subset the claims judge found. Only these carry forward when a later
  // score is unreadable; deterministic checks judge the new output themselves.
  claimJudgeUnsupported: number[];
  // The subset withheld for a blocked industry term (rule 57). A draft with none
  // left ships the fixed fallback when this is not empty, not invented_fact.
  vocabularyWithheld: number[];
  // Per withheld index, the claim values its verdict named and the version
  // carries ("$249", "may 24"). The carry-forward block compares the repair
  // against them when the repair's own score is unreadable; an index not
  // listed falls back to the version's own numbers.
  unsupportedClaims: Record<number, string[]>;
  // The ids of the copy-checklist rows (section 3.1) that applied to this
  // draft's purpose and ran in code or were answered by a judge.
  rows: string[];
}

// `advisory` is the S20 hint and every quality check: the independent judge read a headline as a
// different desire than the chosen lead; a quality check (length bands, body
// sentences, CTA verb, price talk, distinct approaches) lands here too. Both are
// hints, not gates (port map CP-08: only an unsupported claim withholds), so
// the result carries the candidate that stands when the repair call does not
// fix it, with the plain hints already on its versions.
// `unsupported` is the claims judge's verdict (CP-14): the repair call gets
// one try, then the candidate stands without the withheld versions.
export type CheckResult =
  | CheckPass
  | { ok: false; kind: 'unreadable' | 'invented'; problems: string[] }
  // `required` is a hint the pipeline tries to repair once (S1/S2 of CP-24: a
  // find-and-buy line, one or two signature items) before the candidate ships.
  | { ok: false; kind: 'advisory' | 'unsupported' | 'required'; problems: string[]; candidate: CheckPass };

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;

const lifeForcesSchema = z
  .array(z.number().int().min(1).max(8))
  .min(1)
  .max(2)
  .refine((ids) => new Set(ids).size === ids.length, { error: 'life forces must be distinct' });

// The model's draft answer: the assumptions block, the numbered questions
// and exactly three strategy-differentiated versions. `life_forces` is the
// internal appeal tag; it is removed before the result reaches the member.
const consideredSchema = z
  .array(z.number().int().min(1).max(8))
  .length(3)
  .refine((ids) => new Set(ids).size === ids.length, { error: 'considered drivers must be distinct' });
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
  .strictObject({
    feature: z.string().trim().min(1).max(120),
    benefit: z.string().trim().min(1).max(160),
    source: z.enum(FAB_SOURCES),
    quote: z.string().trim().min(1).max(200),
  });
export type Fab = z.infer<typeof fabSchema>;
const fabListSchema = z.array(fabSchema).max(MAX_FAB);

const hookSchema = z.string().refine((h) => HOOKS.includes(h), { error: 'hook is not on the menu' });
const formulaSchema = z.string().refine((f) => VARIANT_FORMULAS.includes(f), { error: 'formula is not on the menu' });

const briefFieldSchema = z.strictObject({ value: z.string().trim().max(240), given: z.boolean() });
const frozenBriefSchema = z
  .strictObject({
    proposition: z.strictObject({ value: z.string().trim().min(1).max(240), given: z.boolean() }),
    offer: briefFieldSchema,
    period: briefFieldSchema,
    proof: z.strictObject({ items: z.array(z.string().trim().min(1).max(200)).max(6), given: z.boolean() }),
  });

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
    // The one learned want the version adds, 1 to 9 (guide section 2.33); internal record only.
    learned_want: z.number().int().min(1).max(9).optional(),
    // The optional note of the output template (guide: template field order).
    note: z.string().trim().min(1).max(MAX_NOTE_CHARS).optional(),
  })

const stringAssumptionSchema = z
  .strictObject({ value: z.string().trim().min(1).max(160), given: z.boolean() });
const purposeInputSchema = z
  .strictObject({ value: purposeSchema, given: z.boolean() });

const openQuestionSchema = z
  .strictObject({ field: z.enum(OPEN_FIELDS), text: z.string().trim().min(1).max(240) });

const replyPartInputSchema = z.string().trim().max(400);
const replyObjectInputSchema = z
  .strictObject({
    reflect: replyPartInputSchema.optional(),
    insight: replyPartInputSchema.optional(),
    action: replyPartInputSchema.optional(),
    next: replyPartInputSchema.optional(),
  })
  .refine((r) => r.reflect !== undefined || r.insight !== undefined || r.action !== undefined || r.next !== undefined, {
    error: 'reply object must hold at least one part',
  });
const replyInputSchema = z.union([replyObjectInputSchema, z.string().trim().min(1).max(MAX_REPLY_CHARS)]).optional().catch(undefined);

const modelDraftSchema = z
  .strictObject({
    purpose: purposeInputSchema,
    audience: stringAssumptionSchema,
    platform: stringAssumptionSchema,
    brief: frozenBriefSchema,
    questions: z.array(questionSchema).max(MAX_QUESTIONS),
    // Consultant duty 2: offer details, price and period the sources lack are
    // asked, never invented. They reach the member as plain questions.
    open_questions: z.array(openQuestionSchema).max(MAX_QUESTIONS).optional(),
    versions: z.array(versionInputSchema).length(3),
    // The conversational reply (CP-25). Optional here: a missing reply never fails the copy.
    reply: replyInputSchema,
  });

// The revision patch: a {"changes": {...}} object. Fields it does not name
// are not the model's to touch — the merge takes them from the previous
// version, so they stay byte-identical.
const modelReviseSchema = z
  .strictObject({
    changes: draftSchema
      .omit({ selling_points: true })
      .extend({ selling_points: fabListSchema })
      .partial()
      .refine((c) => Object.keys(c).length > 0, {
      error: 'changes must name at least one field',
    }),
    angle: z.string().trim().min(1).max(MAX_ANGLE_CHARS).optional(),
    feeling: z.string().trim().min(1).max(MAX_FEELING_CHARS).optional(),
    life_forces: lifeForcesSchema.optional(),
    considered: consideredSchema.optional(),
    headline_leads: driverSchema.optional(),
    // The same internal field as a draft's: the guide block tells both writers to send it.
    learned_want: z.number().int().min(1).max(9).optional(),
    assumptions: z
      .strictObject({
        purpose: purposeInputSchema.optional(),
        audience: stringAssumptionSchema.optional(),
        platform: stringAssumptionSchema.optional(),
      })
      .optional(),
    questions: z.array(questionSchema).max(MAX_QUESTIONS).optional(),
    reply: replyInputSchema,
  });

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

// The language the member reads the menu choices in: a brief that holds one
// CJK character is Chinese; Latin names in it (a platform's own name) never
// tip it.
const memberLanguage = (brief: string): MemberLanguage => (hasCjkChar(brief) ? 'zh' : 'en');

const norm = (s: string): string => s.normalize('NFKC');

// Words a member never sees: framework names, Life Force names and codes and
// rubric terms. The list is built from the guide data (vocabulary.ts). A
// member-visible string that holds one is refused.
export function memberTextProblem(text: string): string | undefined {
  const match = internalTermPattern().exec(norm(text));
  return match === null ? methodLabelProblem(text) : `"${match[0]}" is internal vocabulary — use plain words`;
}

// Generated text (headline, sub, body, points, cta, the assumptions the page
// shows) must not carry internal vocabulary either. A term the member wrote in
// the brief, the brand text, the comment or a literal replacement is the
// member's own word and stays.
export function copyTextProblem(text: string, memberSource: string): string | undefined {
  const hard = hardLabelPattern().exec(norm(text));
  if (hard !== null) return `"${hard[0]}" is internal vocabulary — use plain words`;
  for (const m of norm(text).matchAll(internalTermPattern('giu'))) {
    if (!sourceOwnsTerm(memberSource, m[0])) return `"${m[0]}" is internal vocabulary — use plain words`;
  }
  const label = methodLabelProblem(text);
  return label !== undefined && !sourceOwnsTerm(memberSource, norm(text).trim()) ? label : undefined;
}

// The same check on each generated member-visible field by itself: a field
// that is exactly a method label ("Positioning") is refused where a joined
// text would hide it.
const copyFieldsProblem = (fields: readonly (string | undefined)[], memberSource: string): string | undefined => {
  for (const f of fields) {
    const bad = f === undefined || f.trim() === '' ? undefined : copyTextProblem(f, memberSource);
    if (bad !== undefined) return bad;
  }
  return undefined;
};

export function numbers(text: string): string[] {
  return (norm(text).match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ''));
}

// A claim the verdict names travels as a value, not a bare number: the
// currency mark, month name or unit word that makes it a price, a date or a
// quantity stays attached ("$249", "may 24", "holds 12 tea"), normalised as
// `numbers` normalises. A currency-marked value is complete on its own, so
// the word after it ("$249 for") is not part of the claim. The carry-forward
// block compares these, so a count the verdict did not name can neither
// release nor keep a blocked claim.
const CLAIM_VALUE = /[\p{Sc}]\s*\d+(?:[.,]\d+)*\s*[\p{Sc}%]?|(?:[\p{L}]+\s)?\d+(?:[.,]\d+)*(?:\s*[\p{Sc}%]|\s[\p{L}%]+)?/gu;
export function claimValues(text: string): string[] {
  const t = norm(text).replace(/\s+/g, ' ');
  return [...t.matchAll(CLAIM_VALUE)].map((m) => m[0].trim().replace(/\s*([\p{Sc}%])\s*/gu, '$1').replace(/,/g, '').toLowerCase());
}

// The scorer reads the five copy fields plus the angle, the feeling and the
// note (score.ts `present`); a carry-forward comparison measures a repair
// against the same text.
export function versionClaimText(v: CopyDraft & { angle: string; feeling?: string | undefined; note?: string | undefined }): string {
  return [draftText(v), v.note ?? '', v.angle, v.feeling ?? ''].join('\n');
}

// The claim values a readable 'unsupported' verdict named that the version
// itself carries: the verdict's words filtered by the version's own text, so
// a value the verdict quoted from the sources does not follow the claim.
function namedClaims(reason: string, versionText: string): string[] {
  const held = new Set(claimValues(versionText));
  return [...new Set(claimValues(reason))].filter((v) => held.has(v));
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

const draftFields = (d: CopyDraft): string[] => [d.headline, d.sub, d.body, ...d.selling_points, d.cta];
const draftText = (d: CopyDraft): string => draftFields(d).join('\n');
// The five copy fields by name, for the industry vocabulary check (rule 57).
const industryCopyFields = (d: CopyDraft): [string, string][] => [
  ['headline', d.headline],
  ['sub', d.sub],
  ['body', d.body],
  ['selling_points', d.selling_points.join('\n')],
  ['cta', d.cta],
];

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

// The frozen brief: the proof items and the offer and period facts are copied from the sources, never improved.
function briefProblems(brief: FrozenBrief, sourceText: string): string[] {
  const out: string[] = [];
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
  // The prohibited-claim pack the tenant's brand profile selects. Absent, the
  // job has no pack and no pack check runs.
  pack?: Pack | undefined;
  // The member's position block (CP-23): its proof items back a rank claim
  // and its rejected words stay out of the copy.
  position?: BrandPosition | undefined;
  // The names of the audience segments of the brand profile (CP-24): the red
  // flags and the stop condition read them.
  audience?: readonly string[] | undefined;
  // The brand profile's industry id: its row holds the CTA verbs and the menu labels (#241).
  industry?: string | undefined;
  // What the member wrote, for the industry vocabulary check only (rule 57). Absent, the brief
  // and the brand text. A redraft passes the original brief and the member's answers here:
  // the pending question text it echoes into the brief is model text, not member text.
  vocabularySource?: string | undefined;
}

// The vocabulary half of the label check: a label that holds internal
// vocabulary is refused. (The labels differ in approach: see labelAdvice.)
function labelVocabulary(versions: readonly { angle: string; feeling?: string | undefined }[]): string[] {
  const problems: string[] = [];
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
  });
  return problems;
}

// The quality half of the label check (rows G2): the three labels differ and
// the three versions take three different formulas and hooks.
function labelAdvice(versions: readonly { angle: string; formula?: string; hook?: string }[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of versions) {
    const key = v.angle.trim().toLowerCase();
    if (seen.has(key)) out.push('the angle labels must differ — each version is a different approach');
    seen.add(key);
  }
  const slots = versions.flatMap((v) => (v.formula === undefined || v.hook === undefined ? [] : [{ formula: v.formula, hook: v.hook }]));
  if (slots.length === versions.length) out.push(...slotProblems(slots));
  return [...new Set(out)];
}

export function questionProblems(questions: readonly Question[], requireAudienceOptions = true): string[] {
  const out: string[] = [];
  for (const q of questions) {
    const bad = memberTextProblem(q.text);
    if (bad) out.push(`a question ${bad}`);
    for (const o of q.options ?? []) {
      const badOption = memberTextProblem(o);
      if (badOption) out.push(`a question option ${badOption}`);
      // A menu field's choices come from the guide labels (withMenuOptions);
      // the check covers the option lists the model wrote that reach the
      // member as written (audience, offer, price, period).
      const rawOption = MENU_FIELDS.includes(q.field) ? undefined : optionLabelProblem(o);
      if (rawOption) out.push(`a question option ${rawOption}`);
    }
    // Reply rule: audience options are proposed for this product, 3 to 4. The
    // question carries them: a missing list is a shape fault (a revision that
    // keeps the pending questions has them already).
    if (q.field === 'audience') {
      const n = q.options?.length;
      if (n === undefined ? requireAudienceOptions : n < AUDIENCE_OPTIONS.min || n > AUDIENCE_OPTIONS.max) {
        out.push(`the audience question needs ${AUDIENCE_OPTIONS.min} to ${AUDIENCE_OPTIONS.max} options, not ${n ?? 0}`);
      }
    }
  }
  return out;
}

// The prohibited-claim rows of the tenant's pack against the member-visible
// copy of one version. A term the member did not write is an unsupported
// claim; a term the member wrote that the law still refuses is a plain hint.
function claimProblems(pack: Pack | undefined, text: string, memberText: string): { unsupported: string[]; hints: string[] } {
  const seen = new Set<string>();
  const unsupported: string[] = [];
  const hints: string[] = [];
  if (pack === undefined) return { unsupported, hints };
  for (const h of claimHits(pack, text, memberText)) {
    if (seen.has(h.term)) continue;
    seen.add(h.term);
    if (!h.memberWrote) unsupported.push(`"${h.term}" is a claim the sources do not hold (${h.law})`);
    else if (!h.sourceAllowed) hints.push(claimHint(h));
  }
  return { unsupported, hints };
}

const claimHint = (h: ClaimHit): string => `"${h.term}" can break advertising rules (${h.law}). You may want to reword it.`;

// Rows C1 and B1: a social or a brand post carries no price, discount or coupon.
const PRICE_TALK = /\d\s*(?:%|％|元|塊|折)|折扣|優惠券|[$＄]\s*\d|\b(?:discount|coupon|sale|off)\b/iu;
function priceTalkProblems(d: FieldLike, purpose: Purpose): string[] {
  if (purpose === 'conversion') return [];
  const fields: readonly (keyof FieldLike)[] = ['headline', 'sub', 'body', 'cta'];
  const hit = fields.find((f) => PRICE_TALK.test(norm(d[f])));
  return hit === undefined ? [] : [`the ${hit} mentions a price or a discount, which a ${purpose} post leaves out`];
}

// The words the industry row bars from a call to action (cta_blocked, #241). Unlike a verb
// hint, this is a gate: a CTA that holds one never ships (the draft is repaired once, then
// the fixed fallback stands). The food row blocks none.
export function ctaBlockedProblems(d: FieldLike, industry?: string): string[] {
  const cta = norm(d.cta);
  const word = industryRow(industry).cta_blocked.find((w) => cta.includes(w));
  return word === undefined ? [] : [`the call to action holds "${word}", which does not fit this brand's industry`];
}

// Rows S15, C2 and B3: the CTA starts with a verb of the purpose's CTA menu
// (the CJK verbs of the guide rows; a Latin brief has none to compare).
export function ctaVerbProblems(d: FieldLike, purpose: Purpose, brief: string, industry?: string): string[] {
  if (!isCjkBrief(brief)) return [];
  const whole = norm(d.cta).trim();
  let cta = whole;
  for (const prefix of [...NINE.ctaPrefixes].sort((a, b) => b.length - a.length)) {
    if (prefix !== '' && cta.startsWith(prefix)) {
      cta = cta.slice(prefix.length);
      break;
    }
  }
  return industryRow(industry).cta_verbs[purpose].some((v) => cta.startsWith(v) || whole.startsWith(v)) ? [] : [`the call to action does not start with an action that fits a ${purpose} post`];
};

const PROPOSITION_HINT = 'The main promise reads as more than one offer. You may want to keep it to one.';

const capital = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`;

// Two lines are the same hint when their letters and digits match, or when one
// covers the other ("add a photo" and "add a photo of the product"): the member
// reads each hint once.
const hintKey = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function dedupeHints(lines: readonly string[]): string[] {
  const kept: string[] = [];
  const keys: string[] = [];
  for (const line of lines) {
    const key = hintKey(line);
    if (key === '' || keys.some((k) => k === key || k.includes(key) || key.includes(k))) continue;
    keys.push(key);
    kept.push(line);
  }
  return kept;
}

// The hints of one version: one fixed member hint for each failed scorer row
// (the scorer's own reason text never reaches the member), the quality checks,
// then the code hints. Each hint reaches the member once. G2 compares the
// three versions, so it stays off a result that ships fewer than three (#291).
const VERSIONS_COMPARED = 3;
function versionHints(score: VersionScore | undefined, quality: readonly string[], code: readonly string[], language: MemberLanguage, shipping: number, industry?: string): string[] {
  const rows = (score?.failedRows ?? []).filter((key) => key !== 'G2' || shipping >= VERSIONS_COMPARED).flatMap((key) => memberHint(key, language, industry) ?? []);
  const own = quality.map(capital).filter((r) => memberTextProblem(r) === undefined);
  return dedupeHints([...rows, ...own, ...code]).slice(0, 12);
}

const languageOf = (brief: string): MemberLanguage => (isCjkBrief(brief) ? 'zh' : 'en');

// Rule 57: a blocked industry term in any model-written field of a version withholds that
// version only (the one repair runs; the judge and the scorer still read every version).
// The problem lines are per version, indexed like `parsed.versions`.
function versionVocabularyProblems(parsed: ModelDraft, industry: string | undefined, memberSource: string): string[][] {
  return parsed.versions.map((v, i) =>
    industryVocabularyProblems(
      [...industryCopyFields({ ...v, selling_points: v.selling_points.map(sellingPointText) }), ['note', v.note], ['angle', v.angle], ['feeling', v.feeling]],
      industry,
      memberSource,
    ).map((x) => `version ${i + 1}: ${x}`),
  );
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
  const vocabularySource = sources.vocabularySource ?? `${sources.brief}\n${sources.brandText}`;
  const assumptions: Assumptions = {
    purpose:
      sources.givenPurpose === undefined ? parsed.purpose : { value: sources.givenPurpose, given: true },
    audience: ownedAssumption(parsed.audience, sources.industry, vocabularySource),
    platform: ownedAssumption(parsed.platform, sources.industry, vocabularySource),
  };
  const purpose = assumptions.purpose.value;
  // The copy-checklist rows of this purpose own the code checks that run.
  const active = activeChecks(purpose);
  const on = (c: CodeCheck): boolean => active.has(c);
  // An offer, a period or a proof the member gave needs no question.
  const open = (parsed.open_questions ?? []).filter(
    (q) => !(q.field === 'offer' && parsed.brief.offer.given) && !(q.field === 'period' && parsed.brief.period.given) && !(q.field === 'proof' && parsed.brief.proof.given),
  );
  const questions = questionsWithoutBlockedTerms(normalizeQuestions([...parsed.questions, ...open], assumptions), sources.industry, vocabularySource);
  const problems: string[] = [];
  const advice: string[] = [];
  const own = `${sources.brief}\n${sources.brandText}`;
  if (on('vocabulary')) problems.push(...labelVocabulary(parsed.versions), ...questionProblems(questions));
  if (on('brief')) problems.push(...briefProblems(parsed.brief, own));
  // S5 is one advisory path: the repair names it, and a draft that keeps it ships with a plain hint.
  const propositionAdvice = on('proposition') ? propositionProblems(parsed.brief.proposition).map((p) => `brief: ${p}`) : [];
  advice.push(...propositionAdvice);
  if (on('labels')) advice.push(...labelAdvice(parsed.versions));
  const shown: [string, string][] = [
    ['audience', assumptions.audience.value],
    ['platform', assumptions.platform.value],
  ];
  for (const [name, value] of shown) {
    const bad = copyTextProblem(value, own);
    if (bad) problems.push(`the ${name} assumption ${bad}`);
  }
  const vocabulary = versionVocabularyProblems(parsed, sources.industry, vocabularySource);
  const vocabularyVersions = vocabulary.flatMap((p, i) => (p.length > 0 ? [i] : []));
  const drafts = parsed.versions.map((v) => ({ ...v, selling_points: v.selling_points.map(sellingPointText) }));
  const quality: string[][] = drafts.map(() => []);
  const facts: string[] = [];
  const versionFacts: string[][] = drafts.map(() => []);
  const rivals: string[][] = drafts.map(() => []);
  parsed.versions.forEach((v, i) => {
    const d = drafts[i];
    if (d === undefined) return;
    const bad = copyFieldsProblem([...draftFields(d), d.note], own);
    if (bad) problems.push(`version ${i + 1}: the copy ${bad}`);
    if (on('shape')) for (const x of driverProblems(v)) problems.push(`version ${i + 1}: ${x}`);
    if (on('quote')) for (const x of fabProblems(v.selling_points, sources.brief, sources.brandText)) problems.push(`version ${i + 1}: ${x}`);
    if (on('note') && d.note !== undefined && !(FIELD_RULES.notePattern.test(norm(d.note)) && isFragmentOf(d.note, own))) {
      versionFacts[i]?.push('the note is not a booking path, map link, URL or phone number the sources hold');
    }
    for (const x of ctaBlockedProblems(d, sources.industry)) problems.push(`version ${i + 1}: ${x}`);
    const q = quality[i];
    if (on('fields')) q?.push(...fieldRuleProblems(d, purpose, sources.brief, sources.industry));
    if (on('ctaVerb')) q?.push(...ctaVerbProblems(d, purpose, sources.brief, sources.industry));
    if (on('priceTalk')) q?.push(...priceTalkProblems(d, purpose));
    q?.push(...rejectedProblems(d, sources.position?.rejected));
    rivals[i] = rivalProblems([...rivalFields(d), ['angle', v.angle], ['feeling', v.feeling]], sources.position);
  });
  const briefText = [parsed.brief.proposition.value, parsed.brief.offer.value, parsed.brief.period.value].join('\n');
  if (on('facts')) {
    facts.push(...factProblems(briefText, own, 'neither the brief nor the brand text'));
    drafts.forEach((d, i) => {
      const text = `${draftText(d)}\n${d.note ?? ''}\n${d.angle}\n${d.feeling ?? ''}`;
      versionFacts[i]?.push(...factProblems(text, own, 'neither the brief nor the brand text'));
    });
  }
  const pack = on('pack') ? sources.pack : undefined;
  // A rank claim needs a proof item: the brief's proof list or the position's own.
  const proof = [...parsed.brief.proof.items, ...(sources.position?.proof ?? [])];
  const versionClaims = drafts.map((d, i) => {
    const text = `${draftText(d)}\n${d.note ?? ''}\n${d.angle}\n${d.feeling ?? ''}`;
    const c = claimProblems(pack, text, own);
    return {
      hints: c.hints,
      facts: [...c.unsupported, ...rankProblems(text, proof, sources.scores?.[i])],
    };
  });
  versionClaims.forEach((c, i) => versionFacts[i]?.push(...c.facts));
  const versionFactProblems = versionFacts.flatMap((problemsOf, i) => problemsOf.map((problem) => `version ${i + 1}: ${problem}`));
  // S1: the find-and-buy line is required in at least one version; S2: every version reuses one or two signature items.
  // Both are counted over the versions that ship: the withholding rules apply first.
  const judgedUnsupported = (sources.scores ?? []).flatMap((s, i) => (s.unsupported ? [i] : []));
  const rivalVersions = rivals.flatMap((r, i) => (r.length > 0 ? [i] : []));
  const factVersions = versionFacts.flatMap((problemsOf, i) => (problemsOf.length > 0 ? [i] : []));
  const withheld = new Set([...judgedUnsupported, ...rivalVersions, ...factVersions, ...vocabularyVersions]);
  const shipping = drafts.filter((_, i) => !withheld.has(i));
  const noFindBuy = shipping.length > 0 && shipping.every((d) => findBuyMissing(`${draftText(d)}\n${d.note ?? ''}`, sources.position));
  const required: string[] = [
    ...(noFindBuy ? ['no version carries a find-and-buy line: put the address, the opening hours or the way to order from the position lines, word for word, in at least one version'] : []),
    ...drafts.flatMap((d, i) =>
      withheld.has(i) ? [] : versionProcedureKeys(`${draftText(d)}\n${d.note ?? ''}`, sources.position).includes(ASSETS_UNUSED_KEY)
        ? [`version ${i + 1}: reuse one or two of the signature phrase and signature marks, never none and never more than two, word for word`]
        : [],
    ),
  ];
  const codeHints: string[][] = drafts.map((d, i) => [
    ...(versionClaims[i]?.hints ?? []),
    ...procedureHints(`${draftText(d)}\n${d.note ?? ''}`, sources.position, noFindBuy, languageOf(sources.brief), sources.industry),
  ]);
  const advice24 = adviceHints(sources, languageOf(sources.brief), sources.industry);
  // A vocabulary or shape problem is a bad output, not a dishonest draft —
  // 'unreadable' names it; the problems still list any fact issue beside it.
  if (problems.length > 0) return { ok: false, kind: 'unreadable', problems: [...problems, ...facts, ...versionFactProblems] };
  if (facts.length > 0) return { ok: false, kind: 'invented', problems: [...facts, ...versionFactProblems] };
  const versions: CopyVersion[] = drafts.map(
    ({ life_forces: _life, considered: _considered, headline_leads: _leads, learned_want: _learned, hook: _hook, formula: _formula, ...v }, i) => {
      const hints = versionHints(sources.scores?.[i], quality[i] ?? [], [...(codeHints[i] ?? []), ...(propositionAdvice.length > 0 ? [PROPOSITION_HINT] : []), ...advice24], languageOf(sources.brief), shipping.length, sources.industry);
      return hints.length === 0 ? v : { ...v, hints };
    },
  );
  const strategies: InternalStrategy[] = parsed.versions.map((v) => ({
    frame: FRAME_OF[purpose],
    life_forces: v.life_forces,
    hook: v.hook,
    formula: v.formula,
    ...(v.learned_want === undefined ? {} : { learned_want: v.learned_want }),
  }));
  // P8 and deterministic fact findings withhold only the version they name.
  const unsupported = [...new Set([...judgedUnsupported, ...rivalVersions, ...factVersions, ...vocabularyVersions])].sort((a, b) => a - b);
  const unsupportedClaims: Record<number, string[]> = {};
  for (const i of judgedUnsupported) {
    const s = sources.scores?.[i];
    const d = drafts[i];
    if (s === undefined || d === undefined) continue;
    const values = namedClaims(s.claimsReason, versionClaimText(d));
    if (values.length > 0) unsupportedClaims[i] = values;
  }
  const pass: CheckPass = {
    ok: true,
    versions,
    assumptions,
    questions: withMenuOptions(questions, purpose, memberLanguage(sources.brief), sources.industry),
    strategies,
    brief: parsed.brief,
    ...(parsed.reply === undefined ? {} : { reply: parsed.reply }),
    unsupported,
    claimJudgeUnsupported: judgedUnsupported,
    vocabularyWithheld: vocabularyVersions,
    unsupportedClaims,
    rows: ranRows(purpose, sources.scores !== undefined),
  };
  const judged = sources.headlineDesires;
  const s20 = judged === undefined ? [] : desireProblems(parsed.versions.map((v) => v.life_forces[0] ?? 0), judged);
  const claims = [
    ...judgedUnsupported.map((i) => `version ${i + 1}: ${sources.scores?.[i]?.claimsReason ?? 'a claim the sources do not hold'}`),
    ...rivals.flatMap((r, i) => r.map((p) => `version ${i + 1}: ${p}`)),
    ...versionFactProblems,
    ...vocabulary.flat(),
  ];
  const advisory = [...advice, ...quality.flatMap((q, i) => q.map((p) => `version ${i + 1}: ${p}`)), ...s20];
  if (claims.length > 0) return { ok: false, kind: 'unsupported', problems: [...claims, ...required, ...advisory], candidate: pass };
  if (required.length > 0) return { ok: false, kind: 'required', problems: [...required, ...advisory], candidate: pass };
  if (advisory.length > 0) return { ok: false, kind: 'advisory', problems: advisory, candidate: pass };
  return pass;
}

// The checklist rows of a purpose that ran: every row with a code check, and
// every judge row when the scorer ran.
function ranRows(purpose: Purpose, judged: boolean): string[] {
  return checklistFor(purpose)
    .filter((r) => r.code.length > 0 || (judged && r.judge !== undefined))
    .map((r) => r.id);
}

// A rule problem names its field first ("the headline ..."). A revision is
// held to the rules only for the fields the model just wrote; a field the
// member replaced word for word is the member's text.
function changedFieldProblems(problems: string[], written: ReadonlySet<string>): string[] {
  return problems.filter((p) => {
    if (p.startsWith('the body holds')) return written.has('body') || written.has('cta');
    if (p.startsWith('the call to action')) return written.has('cta');
    return [...written].some((f) => p.startsWith(`the ${f} `));
  });
}

export interface ReviseSources {
  brief: string;
  brandText: string;
  comment: string;
  previous: CopyDraft;
  // The brand profile's industry id (#241): its row holds the CTA verbs.
  industry?: string | undefined;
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
  // The prohibited-claim pack the tenant's brand profile selects, if any.
  pack?: Pack | undefined;
  // The member's position block (see DraftSources).
  position?: BrandPosition | undefined;
}

// A rank claim ("first", "only", "best", "No. 1") needs a proof item: the
// claim is a fact problem when no proof text makes it, and the repair names
// the category instead.
// A rank claim needs a proof item. With no proof item the claim is refused. With
// proof items, the claims judge (the scorer's verdict on the version) decides
// whether they support the claim; an unsupported verdict withholds the version
// through the unsupported path, and a version the judge could not read is
// refused. `own` holds text whose rank words the member already owns.
const rankProblems = (text: string, proof: readonly string[], judged: VersionScore | undefined, own = ''): string[] => {
  const held = norm(own).toLowerCase();
  const hits = rankClaimsIn(text).filter((h) => !held.includes(norm(h).toLowerCase()));
  if (hits.length === 0) return [];
  if (proof.length === 0) return hits.map((c) => `"${c}" is a rank claim and no proof item holds it; state the category and not a rank`);
  return judged === undefined ? hits.map((c) => `"${c}" is a rank claim and no judge could check it against the proof items; state the category and not a rank`) : [];
};

// A rejected word the copy still uses is a plain hint on the field that holds it.
const REJECT_FIELDS: readonly ('headline' | 'sub' | 'body' | 'cta')[] = ['headline', 'sub', 'body', 'cta'];
const rejectedProblems = (d: FieldLike, rejected: readonly string[] | undefined): string[] =>
  REJECT_FIELDS.flatMap((f) => rejectedWordsIn(norm(d[f]), rejected).map((w) => `the ${f} uses "${w}", an idea you asked us to leave out`));

// A contrast never names a rival (CP-24, P8): a rival the member named that a
// copy field still holds is a plain problem on that field.
const rivalProblems = (fields: readonly (readonly [string, string | undefined])[], position: BrandPosition | undefined): string[] =>
  fields.flatMap(([f, text]) => rivalNamedIn(norm(text ?? ''), position).map((w) => `the ${f} names "${w}", which the member listed as a rival; compare through one verifiable fact about the usual choice and never name a rival, a brand or a shop`));

// Every copy field of a draft a rival name can hide in.
const rivalFields = (d: FieldLike & { note?: string | undefined; selling_points: readonly string[] }): [string, string | undefined][] => [
  ...REJECT_FIELDS.map((f): [string, string | undefined] => [f, d[f]]),
  ['note', d.note],
  ['selling_points', d.selling_points.join('\n')],
];

// The fixed hints of the positioning procedures a version earns (find-and-buy
// line, signature items), in the member's language.
const procedureHints = (text: string, position: BrandPosition | undefined, findBuy: boolean, language: MemberLanguage, industry?: string): string[] =>
  versionProcedureKeys(text, position)
    .filter((k) => findBuy || k !== FIND_BUY_MISSING_KEY)
    .flatMap((k) => memberHint(k, language, industry) ?? []);

// The advice on the position block (red flags, stop condition), once per draft.
const adviceHints = (sources: Pick<DraftSources, 'position' | 'audience'>, language: MemberLanguage, industry?: string): string[] =>
  positionAdviceKeys({ position: sources.position, audience: sources.audience ?? [] }).flatMap((k) => memberHint(k, language, industry) ?? []);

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
  // Rule 57 on the model-written patch fields: the member's own text is the brief, the brand
  // text, the comment and the literal replacements, never the previous model draft. A blocked
  // patched assumption keeps the prior value; blocked patched questions keep the prior ones.
  const vocabularySource = [sources.brief, sources.brandText, sources.comment, ...Object.values(sources.replacements)].flat().join('\n');
  const rawPatched = patch.assumptions ?? {};
  const keepOwned = <T extends Assumptions['audience']>(a: T | undefined): T | undefined =>
    a === undefined || ownedAssumption(a, sources.industry, vocabularySource) === a ? a : undefined;
  const patched = { ...rawPatched, audience: keepOwned(rawPatched.audience), platform: keepOwned(rawPatched.platform) };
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
  const purpose = assumptions.purpose.value;
  const active = activeChecks(purpose);
  const on = (c: CodeCheck): boolean => active.has(c);
  const patchedQuestions = patch.questions === undefined ? undefined : normalizeQuestions(patch.questions, assumptions);
  const keptQuestions =
    patchedQuestions !== undefined && questionsWithoutBlockedTerms(patchedQuestions, sources.industry, vocabularySource).length === patchedQuestions.length ? patch.questions : undefined;
  const questions = normalizeQuestions(keptQuestions ?? sources.questions, assumptions);
  const problems = [...labelVocabulary([version]), ...questionProblems(questions, keptQuestions !== undefined)];
  const own = [sources.brief, sources.brandText, sources.comment, draftText(sources.previous), ...Object.values(sources.replacements)]
    .flat()
    .join('\n');
  const badCopy = copyFieldsProblem(draftFields(draft), own);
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
  const written = new Set([...Object.keys(patchedText), ...(patchedPoints === undefined ? [] : ['selling_points'])].filter((f) => !replaced.has(f)));
  if (written.has('cta')) problems.push(...ctaBlockedProblems(draft, sources.industry));
  // Rule 57 on the fields the model just wrote. The member's own text is the brief, the brand
  // text, the comment and the literal replacements, never the previous model draft.
  problems.push(
    ...industryVocabularyProblems(
      [
        ...industryCopyFields(draft).filter(([f]) => written.has(f)),
        ['angle', patch.angle],
        ['feeling', patch.feeling],
      ],
      sources.industry,
      vocabularySource,
    ),
  );
  const quality = changedFieldProblems(
    [
      ...(on('fields') ? fieldRuleProblems(draft, purpose, sources.brief, sources.industry) : []),
      ...(on('ctaVerb') ? ctaVerbProblems(draft, purpose, sources.brief, sources.industry) : []),
      ...(on('priceTalk') ? priceTalkProblems(draft, purpose) : []),
      ...rejectedProblems(draft, sources.position?.rejected),
    ],
    written,
  );
  // P8: a rival the member listed, newly written, withholds the revision.
  const rivalHits = [
    ...changedFieldProblems(rivalProblems(rivalFields(draft), sources.position), written),
    ...rivalProblems([['angle', patch.angle], ['feeling', patch.feeling]], sources.position),
  ];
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
  const claimed = claimProblems(on('pack') ? sources.pack : undefined, `${memberText}`, source);
  facts.push(...claimed.unsupported);
  // A claim the previous draft already made stands; a new rank claim needs a proof item (a comment that asks for it is direction, not proof).
  facts.push(...rankProblems(memberText, sources.position?.proof ?? [], sources.score, [previousText, ...Object.values(sources.replacements).flat()].join('\n')));
  if (problems.length > 0) return { ok: false, kind: 'unreadable', problems: [...problems, ...facts] };
  if (facts.length > 0) return { ok: false, kind: 'invented', problems: facts };
  const lead = patch.life_forces?.[0];
  const hints = versionHints(sources.score, quality, [...claimed.hints, ...procedureHints(`${draftText(draft)}\n${version.note ?? ''}`, sources.position, false, languageOf(sources.brief), sources.industry)], languageOf(sources.brief), 1, sources.industry);
  const unsupported = sources.score?.unsupported === true || rivalHits.length > 0 ? [0] : [];
  const named = sources.score?.unsupported === true ? namedClaims(sources.score.claimsReason, memberText) : [];
  const pass: CheckPass = {
    ok: true,
    versions: [hints.length === 0 ? version : { ...version, hints }],
    assumptions,
    questions: withMenuOptions(questions, purpose, memberLanguage(sources.brief), sources.industry),
    strategies: [{ frame: FRAME_OF[purpose], life_forces: patch.life_forces ?? [], ...(patch.learned_want === undefined ? {} : { learned_want: patch.learned_want }) }],
    ...(patch.reply === undefined ? {} : { reply: patch.reply }),
    unsupported,
    claimJudgeUnsupported: sources.score?.unsupported === true ? [0] : [],
    vocabularyWithheld: [],
    unsupportedClaims: named.length === 0 ? {} : { 0: named },
    rows: ranRows(purpose, sources.score !== undefined),
  };
  const s20 = lead === undefined || sources.headlineDesire === undefined ? [] : desireProblems([lead], [sources.headlineDesire]);
  const advisory = [...quality, ...s20];
  if (rivalHits.length > 0) return { ok: false, kind: 'unsupported', problems: [...(sources.score?.unsupported === true ? [sources.score.claimsReason] : []), ...rivalHits, ...advisory], candidate: pass };
  if (sources.score?.unsupported === true) return { ok: false, kind: 'unsupported', problems: [sources.score.claimsReason, ...advisory], candidate: pass };
  if (advisory.length > 0) return { ok: false, kind: 'advisory', problems: advisory, candidate: pass };
  return pass;
}
