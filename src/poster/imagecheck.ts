import { checkFindingSchema, type CheckFinding, type CopyDraft, type ImageJobRequest } from './contract.js';
import { EXPERT_GUIDE, hierarchyQuestion, type ExpertGuide } from './expertguide.js';

// The check node's pure parts (intent rule 32, #159): which product photo is
// paired with which contents description, the question the vision model is
// asked, the typed answer, and what code does with it. The model only
// reports; code decides whether to regenerate (any non-empty list) and how
// often (once per job, enforced in imagejobs.ts). The descriptions are
// tenant data from the brand profile; no product wording lives here.

// One product photo as the prompt and the check see it. Both fields are
// present only when the photo links to a profile product that has a
// contents description.
export interface PhotoRole {
  product?: string;
  contents?: string[];
  // What the photo shows, in the member's words (material, packaging, setting).
  description?: string;
  // 'style' marks the photo as a style reference (IM-05): it may influence
  // lighting, framing, texture and mood, never product identity.
  role?: 'product' | 'style';
}

export interface CheckTarget {
  product: string;
  contents: string[];
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

// Photos reach the job as `request.photos`; when they came from the brand
// profile each still carries its `product` link (the validate node passes the
// profile's photo objects through). A link to no product, or to a product
// with no contents, leaves the photo unpaired: the old role line applies.
export function photoRoles(request: ImageJobRequest): PhotoRole[] {
  const products = request.brand_profile?.products ?? [];
  return (request.photos ?? []).map((photo) => {
    const name = 'product' in photo && typeof photo.product === 'string' ? photo.product : undefined;
    const description = 'description' in photo && typeof photo.description === 'string' ? { description: photo.description } : {};
    const style = 'role' in photo && photo.role === 'style';
    if (style) return { role: 'style', ...description };
    if (name === undefined) return description;
    const product = products.find((p) => same(p.name, name));
    if (product === undefined || product.contents.length === 0) return description;
    return { product: product.name, contents: product.contents, ...description };
  });
}

// In model text mode the picture carries the approved words, so the same
// check reads them back: the exact lines are one more target. A line that is
// missing or spelled differently is "missing", other visible text is "extra".
export const POSTER_TEXT = 'poster text';

export function textTarget(copy: CopyDraft): CheckTarget | undefined {
  const contents = [copy.headline, copy.sub, copy.body, ...copy.selling_points, copy.cta].filter((l) => l.trim() !== '');
  return contents.length === 0 ? undefined : { product: POSTER_TEXT, contents };
}

// The products the check compares the picture with: each paired product once.
export function checkTargets(roles: readonly PhotoRole[]): CheckTarget[] {
  const targets: CheckTarget[] = [];
  for (const role of roles) {
    if (role.product === undefined || role.contents === undefined) continue;
    if (targets.some((t) => same(t.product, role.product ?? ''))) continue;
    targets.push({ product: role.product, contents: role.contents });
  }
  return targets;
}

// Visible text or a mark on an object is a mismatch too (#168): the judge
// reports it as an "extra" entry that starts with this phrase, so the typed
// finding and the one self-correction stay as they are.
export const MARK_PREFIX = 'visible text or mark';

export const JUDGE_SYSTEM =
  'You compare one picture with written contents descriptions and report differences. You answer with one JSON object and nothing else.';

// The hierarchy finding's prefix (IM-21): the judge reports a supporting
// item that blocks or out-sizes the hero as an "extra" entry on the hero's
// product, phrased like the mark prefix.
export const HERO_PREFIX = 'hero blocked';

// `productLabels`: the job sent product photos, so the lettering a product's
// own label already carries is allowed (the picture prompt says the same).
// `hierarchy`: the product's named tiers (IM-12); the judge answers the
// question that worked: is the hero the front-most item, with the secondary
// behind it or to the side.
export function buildJudgePrompt(
  targets: readonly CheckTarget[],
  textMode: 'compose' | 'model' = 'compose',
  referenceCount = 0,
  hierarchy?: { hero: string; secondary: string[]; product?: string },
  guide: ExpertGuide = EXPERT_GUIDE,
): string {
  const productLabels = referenceCount > 0;
  const typed = textMode === 'model' && targets.some((t) => t.product === POSTER_TEXT);
  const lines = [
    `Look at the first attached picture${productLabels ? `; the ${referenceCount} attached image${referenceCount === 1 ? '' : 's'} after it ${referenceCount === 1 ? 'is a reference photo' : 'are reference photos'} of the real product, not part of the picture to judge` : ''}. For each product below, the contents description lists exactly what the product holds or shows.`,
    'Report, per product: "missing" (listed items that are not visible), "extra" (visible items that are on or in the product but are not listed), "count_issues" (an item shown with a different number than listed).',
    'Judge only the listed products. Ignore the background, the surface and props that are not part of a product. Use empty lists when nothing differs. Each entry is a short plain phrase.',
    ...(hierarchy === undefined
      ? []
      : [
          `Judge the visual hierarchy too: ${hierarchyQuestion(guide, hierarchy.hero, hierarchy.secondary)}? A supporting item that covers or out-sizes ${hierarchy.hero} goes in "extra" on ${hierarchy.product === undefined ? 'its product' : `the product "${hierarchy.product}"`}, written "${HERO_PREFIX}: <what>".`,
        ]),
    `Also report any visible letters, numbers, stamps, embossing, labels, logos or brand marks on any object in the picture, including every product and its packaging. Add each as an "extra" entry of the product it is on, or of the first product when it is on no listed product, written "${MARK_PREFIX}: <what and where>". This rule overrides the limit above: it covers every object, the background and props too.${productLabels ? ' The one exception is lettering a product carries on its own label or packaging in the reference photos: when the picture shows that label unchanged, it is not a mark. A label that differs from the reference photo, or any stamp, embossing or added lettering on that product, is a mark and goes in "extra".' : ''}${typed ? ` The one exception is the type of the product named "${POSTER_TEXT}": those lines are meant to be in the picture.` : ''}`,
    ...(typed
      ? [
          `The product named "${POSTER_TEXT}" lists lines of type the picture must show exactly, character for character. A listed line that is absent, or shown with any different spelling, goes in "missing" (write the listed line). Any other visible type, including the wrong spelling you saw, goes in "extra"${productLabels ? ', except a product label shown unchanged from the reference photos' : ''}.`,
          `Judge the language of the type on its own: "language_matches" is true when the type in the picture is written in the same language as the listed lines (a misspelled word in that language does not change the answer), false when it is written in another language, and null when the picture shows no type.`,
        ]
      : []),
    typed
      ? 'Answer as JSON: {"products":[{"product":"<name>","missing":[],"extra":[],"count_issues":[]}],"language_matches":true}'
      : 'Answer as JSON: {"products":[{"product":"<name>","missing":[],"extra":[],"count_issues":[]}]}',
    '<products>',
  ];
  for (const t of targets) lines.push(`- ${t.product}: ${t.contents.join('; ')}`);
  lines.push('</products>');
  return lines.join('\n');
}

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;

const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === 'string')
    .map(clean)
    .filter((v) => v !== '')
    .map((v) => v.slice(0, 200));
}

function decodeReply(text: string): unknown {
  const trimmed = text.trim();
  const fenced = FENCE.exec(trimmed);
  try {
    return JSON.parse(fenced?.[1] ?? trimmed);
  } catch {
    return undefined;
  }
}

// What one judge reply says: the typed result per product (a product the
// reply leaves out has no entry, so `answered` tells a clean answer from a
// missing one) and the separate language answer of the poster text.
export interface Judgement {
  findings: CheckFinding[];
  answered: string[];
  language?: boolean;
}

// The typed result per product, or undefined when the reply is not the
// agreed shape. A product the check did not ask about is dropped; a product
// the reply leaves out has no finding. Entries are cleaned to one line and
// capped, then the whole finding is validated against the strict schema.
export function judgeReply(text: string, targets: readonly CheckTarget[], heroProduct?: string): Judgement | undefined {
  const raw = decodeReply(text);
  const list: unknown = Array.isArray(raw) ? raw : typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'products') : undefined;
  if (!Array.isArray(list)) return undefined;
  const findings: CheckFinding[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) return undefined;
    const name = Reflect.get(item, 'product');
    if (typeof name !== 'string') return undefined;
    const target = targets.find((t) => same(t.product, name));
    if (target === undefined) {
      // A hero product with no contents description is not a target, yet its
      // hierarchy finding is still the judge's answer to the job (IM-21).
      if (heroProduct !== undefined && same(heroProduct, name)) {
        const hero = strings(Reflect.get(item, 'extra')).filter((e) => e.toLowerCase().startsWith(HERO_PREFIX));
        if (hero.length > 0) {
          const parsedHero = checkFindingSchema.safeParse({ product: heroProduct, missing: [], extra: hero.slice(0, 20), count_issues: [] });
          if (!parsedHero.success) return undefined;
          findings.push(parsedHero.data);
        }
      }
      continue;
    }
    const parsed = checkFindingSchema.safeParse({
      product: target.product,
      missing: strings(Reflect.get(item, 'missing')).slice(0, 20),
      extra: strings(Reflect.get(item, 'extra')).slice(0, 20),
      count_issues: strings(Reflect.get(item, 'count_issues')).slice(0, 20),
    });
    if (!parsed.success) return undefined;
    findings.push(parsed.data);
  }
  const language = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? Reflect.get(raw, 'language_matches') : undefined;
  return {
    findings,
    answered: findings.map((f) => f.product),
    ...(typeof language === 'boolean' ? { language } : {}),
  };
}

export function parseJudgement(text: string, targets: readonly CheckTarget[]): CheckFinding[] | undefined {
  return judgeReply(text, targets)?.findings;
}

export const mismatchCount = (findings: readonly CheckFinding[]): number =>
  findings.reduce((n, f) => n + f.missing.length + f.extra.length + f.count_issues.length, 0);

// Findings with something in them, one record per product.
export const withIssues = (findings: readonly CheckFinding[]): CheckFinding[] =>
  findings.filter((f) => f.missing.length + f.extra.length + f.count_issues.length > 0);

const isMark = (entry: string): boolean => entry.toLowerCase().startsWith(MARK_PREFIX);
const markDetail = (entry: string): string => entry.slice(MARK_PREFIX.length).replace(/^\s*:\s*/, '') || 'unspecified';

// The sentence the one self-correction puts in the picture prompt: it names
// the mismatch and limits the change to it.
export function correctionComment(findings: readonly CheckFinding[]): string {
  const parts: string[] = [];
  for (const f of withIssues(findings)) {
    if (f.product === POSTER_TEXT) {
      const wrong = f.extra.filter((e) => !isMark(e));
      parts.push(
        `the type of the previous picture was wrong${wrong.length > 0 ? ` (it showed ${wrong.join(', ')})` : ''}; ${f.missing.length > 0 ? `every approved line of type in this prompt must appear exactly as written there, character for character, with its spacing and quotation marks unchanged` : 'remove every other line of type'}`,
      );
      continue;
    }
    const bits: string[] = [];
    const marks = f.extra.filter(isMark);
    const extra = f.extra.filter((e) => !isMark(e));
    if (extra.length > 0) bits.push(`added ${extra.join(', ')}`);
    if (marks.length > 0) bits.push(`showed text or a brand mark that must be removed, every surface plain (${marks.map(markDetail).join(', ')})`);
    if (f.missing.length > 0) bits.push(`left out ${f.missing.join(', ')}`);
    if (f.count_issues.length > 0) bits.push(`showed a wrong count (${f.count_issues.join(', ')})`);
    parts.push(`on ${f.product} the previous picture ${bits.join(' and ')}`);
  }
  return `${parts.join('; ')}; fix only that and keep everything else as it is.`;
}
