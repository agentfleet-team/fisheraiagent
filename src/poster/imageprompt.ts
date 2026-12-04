import type { CopyDraft, ImageJobRequest, Provider } from './contract.js';
import { PosterError } from './errors.js';
import { selectLeadColours } from './leadcolour.js';
import { EXPERT_GUIDE, articleless, fillInstruction, hierarchyQuestion, moodsFor, type ExpertGuide } from './expertguide.js';
import { industryRow, lightFor, subjectFor } from './industries.js';
import type { PosterFormat } from './formats.js';
import type { PhotoRole } from './imagecheck.js';
import { PICTURE_GUIDE, type PictureGuide } from './pictureguide.js';
import { pictureFor, type Template } from './templates.js';

// Picture prompts: the one place that words what the image model is asked to
// draw. One scene spec (subject, frame share, text area, light, palette,
// reference roles, aspect, revision) is built from the request and the
// template, then rendered the way each provider follows best
// (agentfleet-team/fisheraiagent#182):
//   openai  a result line, then labelled sections, numbered image roles,
//           explicit negatives
//   gemini  one narrative paragraph (subject, action, setting, composition,
//           style), positive framing, a relationship clause
//   xai     at most six short sentences in a fixed order, positive phrasing
//           only, <IMAGE_n> references
// The realism, text, reference and edit rules are data (guides/picture-guide.json).
// The product photos are attached as image inputs and named as the only source
// of the object; the logo never goes to the model (code places it); the text
// area is left empty because code, or in model mode the model, sets the type.

export interface PicturePromptVersion {
  id: string;
  date: string;
  lessons: string;
}

export const PICTURE_PROMPT_VERSION: Readonly<PicturePromptVersion> = {
  id: 'photo-4',
  date: '2026-11-30',
  lessons:
    'https://github.com/fisherivco/allen-state/blob/main/research/agentfleet-poster-20261130/research-image-prompt-lessons.md',
};

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

// A placeholder left in a prompt gets drawn (a word in braces or square
// brackets). Member text may carry one; it never reaches a provider.
const PLACEHOLDER_G = /\{[^}]*\}|\[[^\]]*\]/g;
const PLACEHOLDER = /\{[^}]*\}|\[[^\]]*\]/;
const strip = (s: string): string => s.replace(PLACEHOLDER_G, '').replace(/[ \t]{2,}/g, ' ').trim();
const plain = (s: string): string => oneLine(strip(s));

const sentence = (s: string): string => {
  const t = oneLine(s);
  return /[.!?。！？]$/.test(t) ? t : `${t}.`;
};
const bare = (s: string): string => oneLine(s).replace(/[.!?。！？]+$/, '');

const copyBlock = (copy: CopyDraft): string[] => [
  '<approved_copy>',
  `headline: ${copy.headline}`,
  `sub: ${copy.sub}`,
  `body: ${copy.body}`,
  `selling_points: ${copy.selling_points.join(' | ')}`,
  `cta: ${copy.cta}`,
  '</approved_copy>',
];

// One input image as the scene spec knows it. `n` is the 1-based position in
// the order code attaches the inputs: the previous picture (revisions only),
// then every product photo.
type Ref =
  | { n: number; kind: 'previous' }
  | { n: number; kind: 'photo'; index: number; total: number; description?: string }
  | { n: number; kind: 'style'; index: number; total: number; description?: string }
  | { n: number; kind: 'paired'; product: string; items: string[]; description?: string };

const pct = (fraction: number): number => Math.round(fraction * 100);
const lowerFirst = (s: string): string => `${s.charAt(0).toLowerCase()}${s.slice(1)}`;
const upperFirst = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

// The provider-neutral description of the picture. Every renderer reads only
// this; none reads the request or the template again.
interface Scene {
  guide: PictureGuide;
  aspect: string;
  // What the picture is of: the paired product names, else the first sentence
  // of the brief, else a generic phrase.
  subjectName: string;
  // The industry row's subject line for this template (what the frame holds
  // and how it is arranged).
  subject: string;
  frameShare: number;
  position: string;
  textMode: 'compose' | 'model';
  emptyPosition: string;
  emptyShare: number;
  light: string;
  // Industry wording inserted into the shared reference and material rules.
  photoReference: string;
  surfaceCues: string;
  sizeTerm: string;
  // Brand colours as #rrggbb, main colour first; empty when the profile has none.
  palette: string[];
  // The template's dominant colour slot.
  dominant: string | undefined;
  expert: ExpertGuide;
  // The composition preset's filled instruction (IM-03), when the template
  // names one; and the purpose's mood preset (IM-04).
  composition: string | undefined;
  mood: string;
  // The three-plane depth recipe and the reference-conflict priority (IM-05,
  // IM-08); the tail is the bare role order for the short prompts.
  depth: string;
  priority: string | undefined;
  priorityTail: string | undefined;
  // The text kinds code composites after generation — never the model's job
  // (IM-07). Set in model mode; the compose layer draws nothing of them.
  overlay: string | undefined;
  // The reformat control pattern (IM-09), when the member's change asks for
  // a new format: verbatim for the phrasing-tolerant renderers, positive for xAI.
  reformat: string | undefined;
  reformatPositive: string | undefined;
  // The hierarchy line (IM-12), when a product's tiers are tenant data: the
  // loaded judge question, filled as a statement, plus the accents tail.
  hierarchy: string | undefined;
  // What the style role grants, from the reference rule (IM-05).
  styleTail: string;
  // Whether any attached image actually pictures the product; a style-only
  // set cannot ground product identity (item: honest missing-product state).
  productRefs: boolean;
  // The missing-product disclosure, verbatim from the reference rule, when
  // attached images are all style references; the positive form for xAI.
  noProduct: string | undefined;
  noProductPositive: string | undefined;
  refs: Ref[];
  // The member's change, when a previous picture is the first input.
  edit: string | undefined;
  // A change asked for while the picture is drawn again (template switch).
  redraw: string | undefined;
  hasPhotos: boolean;
  brief: string;
  brandText: string;
  copy: CopyDraft;
}

function refsOf(hasPrevious: boolean, photoCount: number, roles: readonly PhotoRole[]): Ref[] {
  const refs: Ref[] = [];
  let n = 0;
  if (hasPrevious) {
    n += 1;
    refs.push({ n, kind: 'previous' });
  }
  for (let i = 1; i <= photoCount; i += 1) {
    n += 1;
    const role = roles[i - 1];
    const description = role?.description === undefined ? {} : { description: plain(role.description) };
    // A style reference gets the style role (IM-05): lighting, framing,
    // texture and mood, never product identity.
    if (role?.role === 'style') {
      refs.push({ n, kind: 'style', index: i, total: photoCount, ...description });
      continue;
    }
    // A photo whose product has a contents description gets the paired role
    // line (intent rule 32): the product, its items, the limit to those items.
    if (role?.product !== undefined && role.contents !== undefined) {
      refs.push({ n, kind: 'paired', product: plain(role.product), items: role.contents.map(plain), ...description });
    } else {
      refs.push({ n, kind: 'photo', index: i, total: photoCount, ...description });
    }
  }
  return refs;
}

export interface ImagePromptInput {
  request: ImageJobRequest;
  provider: Provider;
  format: PosterFormat;
  template: Template;
  textMode: 'compose' | 'model';
  // Whether the previous picture is the first input image (a revision).
  hasPrevious: boolean;
  photoCount: number;
  // One role per product photo, in attach order; a missing entry is an
  // unpaired photo.
  photoRoles?: readonly PhotoRole[];
  // The member's picture comment (a revision): one change.
  comment?: string;
  // The loaded expert guide; tests pass a fixture guide to trace a section
  // value into the render.
  expert?: ExpertGuide;
}

const firstSentence = (s: string): string | undefined => {
  const one = plain(s);
  if (one === '') return undefined;
  const match = /^.*?[.!?。！？](?=\s|$)/.exec(one);
  return (match?.[0] ?? one).slice(0, 200).trim();
};

function subjectNameOf(refs: readonly Ref[], brief: string | undefined): string {
  const names: string[] = [];
  for (const ref of refs) {
    if (ref.kind === 'paired' && !names.includes(ref.product)) names.push(ref.product);
  }
  if (names.length > 0) return names.join(' and ');
  return lowerFirst(bare(brief === undefined ? 'the product shown in the photos' : (firstSentence(brief) ?? 'the product shown in the photos')));
}

// A member's change that asks for a new format or ratio gets the reformat
// control pattern: extend and rearrange, never crop the hierarchy away.
const REFORMAT_RE = /reformat|resize|aspect|ratio|\bcrop\b|9:16|4:5|1:1|3:2|16:9|landscape|portrait|story|square|尺寸|比例|橫式|直式|裁切|換算/i;

// The judge question, filled and turned from a question into a statement:
// "is the hero the front-most item, with X behind it or to the side" becomes
// "the hero is the front-most item, with X behind it or to the side".
const hierarchyStatement = (filledQuestion: string): string =>
  bare(filledQuestion).replace(/^is (.+?) the /i, '$1 is the ');

function sceneOf(input: ImagePromptInput, guide: PictureGuide): Scene {
  const { request, format, template, textMode, hasPrevious, photoCount, comment, photoRoles = [] } = input;
  const pic = pictureFor(template, format.id);
  const expert = input.expert ?? EXPERT_GUIDE;
  const refs = refsOf(hasPrevious, photoCount, photoRoles);
  const brief = plain(request.brief ?? '');
  const change = comment === undefined ? undefined : plain(comment);
  const subjectName = subjectNameOf(refs, brief === '' ? undefined : brief);
  // The tier values are tenant data (IM-12): the first product that carries
  // a hierarchy names the hero, secondary items and accents.
  const hier = (request.brand_profile?.products ?? []).map((p) => p.hierarchy).find((h) => h !== undefined);
  const hero = hier?.hero ?? subjectName;
  const secondary = hier?.secondary?.join(' and ') ?? 'the supporting items';
  const accents = hier?.accent?.join(' and ') ?? 'small accents';
  const row = industryRow(request.brand_profile?.industry);
  // Fills for the [placeholders] the preset instructions carry — neutral
  // words and the scene's own names, never a food noun (rule 41).
  const fills: Record<string, string> = {
    product: articleless(subjectName),
    hero,
    'the hero': hero,
    "the hero's": `${hero}'s`,
    item: 'the item',
    items: 'items the photos show',
    'supporting items': articleless(secondary),
    'secondary items': articleless(secondary),
    secondary: articleless(secondary),
    'context object': 'the context objects the photos name',
    material: "the product's material",
    detail: 'fine surface detail',
    'hand or utensil': 'hand',
    'at the product': 'at the product',
    set: 'set the photos show',
    setting: 'the setting the brief names',
    category: row.subject_kind,
    gathering: 'gathering',
    'ingredient/material': 'material',
  };
  const compositionPreset = pic.composition === undefined ? undefined : expert.compositions.find((c) => c.id === pic.composition);
  // The guide names the neutral attribute word; the industry row swaps it
  // (food keeps the accepted word "portion").
  const sizePhrase = 'shape, colour, size and arrangement';
  const photoReference = guide.references.photo.replace(sizePhrase, `shape, colour, ${row.size_term} and arrangement`);
  const moods = moodsFor(row, expert);
  const moodPreset = moods.find((m) => m.id === (row.mood_for_purpose[template.purpose] ?? 'MATERIAL_FOCUS')) ?? moods[0];
  if (moodPreset === undefined) throw new PosterError('internal_error');
  const priority = refs.length > 0 ? expert.reference.priority : undefined;
  const reformat = change !== undefined && REFORMAT_RE.test(change);
  const productRefs = refs.some((ref) => ref.kind === 'photo' || ref.kind === 'paired');
  // The missing-product disclosure (the reference rule's own words): a set of
  // style-only inputs cannot ground product identity; the job must say so.
  const np = expert.reference.noProduct;
  const noProduct =
    refs.length > 0 && !productRefs
      ? `${upperFirst(/no trustworthy product reference exists/i.exec(np)?.[0] ?? '')}; ${/do not imply exact fidelity/i.exec(np)?.[0] ?? ''}.`
      : undefined;
  const noProductPositive = refs.length > 0 && !productRefs ? guide.references.no_product_positive : undefined;
  return {
    guide,
    aspect: format.picture.aspect,
    subjectName: subjectNameOf(refs, brief === '' ? undefined : brief),
    subject: subjectFor(row, template.id),
    frameShare: pct(pic.frame_share),
    position: pic.position,
    textMode,
    emptyPosition: pic.empty_area.position,
    emptyShare: pct(pic.empty_area.share),
    light: lightFor(row, template.id),
    photoReference,
    surfaceCues: `${guide.realism.surface_cues} (${row.surface_words.join(', ')}) ${guide.realism.surface_cues_tail}`,
    sizeTerm: row.size_term,
    palette: request.brand_profile?.colours ?? [],
    dominant: template.picture.dominant,
    expert,
    composition: compositionPreset === undefined ? undefined : fillInstruction(compositionPreset.instruction, fills),
    mood: fillInstruction(moodPreset.instruction, fills),
    depth: expert.corpus.depth,
    priority,
    priorityTail: priority === undefined ? undefined : (priority.split(':')[1] ?? '').replace(/\.$/, '').trim(),
    overlay: textMode === 'model' ? expert.overlayOnly : undefined,
    reformat: reformat ? expert.layout.reformat : undefined,
    reformatPositive: reformat ? expert.layout.reformatPositive : undefined,
    hierarchy:
      hier === undefined
        ? undefined
        : `${hierarchyStatement(hierarchyQuestion(expert, hero, hier.secondary ?? []))}, and ${accents} ${expert.hierarchy.accentsTail}`,
    styleTail: expert.reference.styleTail,
    productRefs,
    noProduct,
    noProductPositive,
    refs,
    edit: hasPrevious ? change : undefined,
    redraw: hasPrevious ? undefined : change,
    hasPhotos: photoCount > 0,
    brief: brief === '' ? '(none given)' : brief,
    brandText: strip(request.brand_text) === '' ? '(none given)' : strip(request.brand_text),
    // The approved copy reaches every renderer byte for byte.
    copy: request.copy,
  };
}

// --- shared sentences ----------------------------------------------------

const composition = (s: Scene): string =>
  `${s.aspect} frame: the product fills ${s.expert.corpus.frameShareHedge} ${s.frameShare} percent of the frame height, placed in the ${s.position} part of the frame`;

const keepList = (s: Scene): string => s.guide.edit.keep.join(', ');

const lit = (s: Scene): string => `Lit by ${lowerFirst(bare(s.light))}.`;

// One main colour with its tints plus at most one accent (the lead-colour
// rule): the colours the member's profile names, read from the scene only.
function paletteClause(s: Scene): string | undefined {
  // The colours the poster will carry: the template's dominant colour leads
  // and the compositor's one permitted accent follows (IM-13).
  const picked = selectLeadColours(s.palette, s.dominant);
  if (picked === undefined) return undefined;
  const main = picked.lead;
  const accent = picked.accent;
  const { lead, tints, accent: accentLead } = s.guide.palette;
  return `${lead} ${main} ${tints}${accent === undefined ? '' : ` ${accentLead} ${accent}`}`;
}
const paletteSentence = (s: Scene): string | undefined => {
  const c = paletteClause(s);
  return c === undefined ? undefined : `${c}.`;
};

// One role line per input image, each with exactly one job. A style reference
// gets what the loaded reference rule grants it — nothing more.
function roleLine(label: string, ref: Ref, s: Scene): string {
  if (ref.kind === 'previous') return `${label} is ${s.guide.references.previous}.`;
  if (ref.kind === 'style') return `${label} is a style reference and ${s.styleTail}`;
  if (ref.kind === 'paired') {
    return `${label} is ${ref.product}. It contains exactly: ${ref.items.join('; ')}. ${s.guide.references.paired_tail}`;
  }
  return `${label} is product photo ${ref.index} of ${ref.total}. ${s.photoReference}`;
}

const labelled = (s: Scene, label: (n: number) => string): string[] => s.refs.map((ref) => roleLine(label(ref.n), ref, s));

// What each photo shows, in the member's words: material, packaging, setting.
const detailLines = (s: Scene): string[] =>
  s.refs.flatMap((ref) => {
    if (ref.kind === 'previous') return [];
    const name = ref.kind === 'paired' ? ref.product : ref.kind === 'style' ? 'the style reference' : `product photo ${ref.index}`;
    return ref.description === undefined ? [] : [`${upperFirst(name)}: ${bare(ref.description)}.`];
  });

// The words that are hard to spell are written letter by letter.
function unusualWords(copy: CopyDraft): string[] {
  const text = [copy.headline, copy.sub, copy.body, ...copy.selling_points, copy.cta].join(' ');
  const words = text.match(/[A-Za-z][A-Za-z0-9'’-]*/g) ?? [];
  const unusual = words.filter(
    (w) => w.length >= 9 || /[a-z][A-Z]/.test(w) || (/\d/.test(w) && /[A-Za-z]/.test(w)) || (w.length >= 4 && w === w.toUpperCase() && /[A-Z]{4}/.test(w)),
  );
  return [...new Set(unusual)].slice(0, 5);
}

// The approved words go in unchanged, between straight quotes; an embedded
// quote stays as typed, so no character of the approved text is rewritten.
const quoted = (value: string): string => `"${value}"`;

// The copy as typed slots, in the order the type reads. Each carries the
// approved string verbatim; the renderers choose only the words around it.
interface TextSlot {
  label: string;
  value: string;
}
function textSlots(copy: CopyDraft): TextSlot[] {
  const slots: TextSlot[] = [];
  if (copy.headline !== '') slots.push({ label: 'headline', value: copy.headline });
  if (copy.sub !== '') slots.push({ label: 'sub', value: copy.sub });
  if (copy.body !== '') slots.push({ label: 'body', value: copy.body });
  for (const point of copy.selling_points) slots.push({ label: 'point', value: point });
  if (copy.cta !== '') slots.push({ label: 'action line', value: copy.cta });
  return slots;
}

// One inline run of the slots for the narrative and the short prompts: the
// exact strings, then the hard words spelt out.
function inlineText(s: Scene): string {
  const slots = textSlots(s.copy).map((slot) => `${slot.label} ${quoted(slot.value)}`);
  const spelt = unusualWords(s.copy).map((word) => `spell ${quoted(word)} as ${[...word].join('-')}`);
  return [...slots, ...spelt].join('; ');
}

// Sentence-final marks of a member's own words become semicolons so a long
// brief reads as one clause of a one-sentence slot.
const clause = (value: string): string => oneLine(value).replace(/[.!?。！？]+(?=["'”’」』)\]]*(?:\s|$))/g, ';').replace(/;(["'”’」』)\]]*)\s*$/, '$1');

// The approved words, one per line: compose mode shows them as context only;
// model mode quotes every field exactly, in the order the type reads.
function copyContext(s: Scene): string[] {
  if (s.textMode === 'compose') return ['The picture belongs to this poster copy (context only, do not render it):', ...copyBlock(s.copy)];
  const { copy } = s;
  const lines = ['Render exactly this text, character for character, glyph-correct and legible, in this reading order:'];
  if (copy.headline !== '') lines.push(`Headline: ${quoted(copy.headline)}`);
  if (copy.sub !== '') lines.push(`Sub: ${quoted(copy.sub)}`);
  if (copy.body !== '') lines.push(`Body: ${quoted(copy.body)}`);
  if (copy.selling_points.length > 0) lines.push(`Points: ${copy.selling_points.map(quoted).join(' | ')}`);
  if (copy.cta !== '') lines.push(`Action line: ${quoted(copy.cta)}`);
  for (const word of unusualWords(copy)) lines.push(`Spell ${quoted(word)} letter by letter: ${[...word].join('-')}.`);
  return lines;
}

const textLines = (s: Scene): string[] =>
  s.textMode === 'model'
    ? [`Text: ${s.guide.text.model_mode}`, `Layout of numbers: ${s.guide.text.offer_hierarchy}`]
    : [];

const setText = (s: Scene): string =>
  `Set the text in the ${s.emptyPosition} ${s.emptyShare} percent of the frame, on a calm, evenly toned area, with no object behind the type.`;

const sourceBlocks = (s: Scene): string[] => ['<brief>', s.brief, '</brief>', '<brand_text>', s.brandText, '</brand_text>'];

// --- OpenAI: a result line, labelled sections, numbered roles, negatives --

function renderOpenai(s: Scene): string {
  const { realism, marks, references } = s.guide;
  const label = (n: number): string => `Image ${n}`;
  // One exception for the product's own label, stated once; every other
  // surface stays plain. The negative list, the corpus's negative clause and
  // the language rule close it (compose mode only: the model draws the type
  // in model mode, so an "ignore all text" clause cannot appear there).
  // One exclusion per thing, never two: the corpus clause ("ignore all text,
  // brand and watermark") applies only to a thing the guide's own negative
  // list leaves uncovered, so a list that already says no extra text, no
  // watermark and no logo is the single exclusion.
  const listText = marks.negatives.join(' ').toLowerCase();
  const clauseThings = s.expert.corpus.negativeClause
    .toLowerCase()
    .replace(/^ignore all /, '')
    .split(/,\s*|\s+and\s+/)
    .filter((t) => t !== '');
  const uncovered = clauseThings.filter((t) => !listText.includes(t) && !(t === 'brand' && listText.includes('logo')));
  const clause = s.textMode === 'compose' && uncovered.length > 0 ? ` ${upperFirst(s.expert.corpus.negativeClause)}.` : '';
  const noText = `${upperFirst(marks.negatives.join(', '))}, ${marks.english_clause}.${clause}`;
  const surfaces = s.productRefs ? `${marks.product_label} ${marks.no_object_marks_with_label}` : marks.no_object_marks;
  const constraints = [
    s.textMode === 'compose' ? noText : `${noText} The only type is the exact copy rendered below.`,
    surfaces,
    marks.qr_blank,
    ...(s.productRefs ? [references.preserve_openai] : []),
  ];
  const register = `${realism.register} ${realism.authentic} Avoid ${realism.avoid.join(', ')}.`;
  const lines: string[] = [];
  if (s.edit !== undefined) {
    lines.push(
      `Change only this: ${sentence(s.edit)}`,
      `Keep: ${keepList(s)}. Keep the same photographic look. Do not change anything else.`,
      ...(s.reformat === undefined ? [] : [sentence(s.reformat)]),
      'Images:',
      ...labelled(s, label),
      ...(s.priority === undefined ? [] : [s.priority]),
      ...(s.noProduct === undefined ? [] : [upperFirst(s.noProduct)]),
      `Constraints: ${constraints.join(' ')}`,
      `Look: ${register}`,
    );
    if (s.textMode === 'model') lines.push(`Overlay: ${s.overlay}`, setText(s), ...textLines(s), ...copyContext(s));
    return lines.join('\n');
  }
  lines.push(
    `Result: one ${s.aspect} real photograph of ${s.subjectName}, the product filling ${s.expert.corpus.frameShareHedge} ${s.frameShare} percent of the frame height in the ${s.position} part, with the ${s.emptyPosition} ${s.emptyShare} percent of the frame left empty for type added later.`,
    'Use: the picture of a poster; the type is added over the empty area.',
  );
  if (s.refs.length > 0) lines.push('Images:', ...labelled(s, label), ...(s.priority === undefined ? [] : [s.priority]), ...(s.noProduct === undefined ? [] : [upperFirst(s.noProduct)]));
  const details = detailLines(s);
  const colour = paletteSentence(s);
  lines.push(
    `Scene: ${upperFirst(s.guide.realism.backdrop_context)}, using the member's brief below.`,
    `Subject: ${s.subject}.`,
    ...(details.length > 0 ? [`Details: ${details.join(' ')}`] : []),
    `Composition: ${s.composition === undefined ? '' : `${s.composition} `}${composition(s)}.`,
    ...(s.hierarchy === undefined ? [] : [`Hierarchy: ${s.hierarchy}.`]),
    s.textMode === 'compose'
      ? `Text area: The ${s.emptyPosition} ${s.emptyShare} percent of the frame is an empty, calm, evenly toned area with nothing in it. Type is added there later.`
      : `Text area: ${setText(s)}`,
    `Light: ${s.light}`,
    ...(colour === undefined ? [] : [`Colour: ${colour}`]),
    `Look: ${register} ${s.depth}`,
    `Constraints: ${constraints.join(' ')}`,
  );
  if (s.redraw !== undefined) lines.push(`Requested change: ${s.redraw}`);
  if (s.textMode === 'model' && s.overlay !== undefined) lines.push(`Overlay: ${s.overlay}`);
  lines.push(...textLines(s), ...copyContext(s), ...sourceBlocks(s));
  lines.push(`Mood: ${s.mood}`);
  return lines.join('\n');
}

// --- Gemini: one narrative paragraph, positive framing --------------------

// One imperative paragraph in the researched order: subject, action, place,
// composition, style. The approved type, when the model draws it, is a clause
// of the same paragraph; a short exclusion closes it.
function renderGemini(s: Scene): string {
  const { realism, marks, references, text } = s.guide;
  const label = (n: number): string => `Attached image ${n}`;
  // Each attached image in the narrative's own voice: its role, and for a
  // paired product its exact contents; one exclusion for all of them.
  const roles = s.refs.map((ref) =>
    ref.kind === 'paired' ? `${label(ref.n)} is ${ref.product}, containing exactly ${ref.items.join(' and ')}.` : roleLine(label(ref.n), ref, s),
  );
  const priority = s.priority === undefined ? [] : [s.priority];
  const onlyListed = s.refs.some((ref) => ref.kind === 'paired') ? ['Show only the listed items, in these proportions, and add nothing else.'] : [];
  const shows = detailLines(s).map((line) => line.replace(/^([^:]+): (.*)$/, (_m, name: string, rest: string) => `${name} shows ${lowerFirst(rest)}`));
  const surfaces = [
    s.productRefs
      ? `${marks.positive_surfaces}, ${marks.surfaces_tail_label}, and ${marks.product_label_positive}.`
      : `${marks.positive_surfaces}, ${marks.surfaces_tail}.`,
    marks.qr_blank_positive,
  ].join(' ');
  const typed = s.textMode === 'model' ? `${text.inline_lead}: ${inlineText(s)}, with ${text.compact_model}.` : undefined;
  const closing = `Nothing else: ${marks.negatives.filter((n) => s.textMode === 'compose' || n !== 'no extra text').join(', ')}, ${marks.english_clause}.`;
  if (s.edit !== undefined) {
    return [
      `Using the attached images, keep everything the same, but change: ${sentence(s.edit)}`,
      ...(s.reformat === undefined ? [] : [sentence(s.reformat)]),
      ...roles,
      ...onlyListed,
      ...priority,
      ...(s.noProduct === undefined ? [] : [upperFirst(s.noProduct)]),
      `Keep ${keepList(s)} exactly the same.`,
      realism.register_positive,
      surfaces,
      ...(s.textMode === 'model' ? [setText(s)] : []),
      ...(typed === undefined ? [] : [typed]),
      ...(s.overlay === undefined ? [] : [s.overlay]),
      closing,
    ].join(' ');
  }
  const colour = paletteSentence(s);
  // The clauses in the corpus's canonical order (subject -> scene -> pose ->
  // composition -> light -> depth -> negative -> mood); a stage the chain does
  // not name keeps its written position.
  const stages = s.expert.corpus.clauseStages;
  const order = (stage: string): number => {
    const i = stages.indexOf(stage);
    return i === -1 ? stages.length : i;
  };
  const parts: { stage: string; text: string }[] = [
    { stage: 'subject', text: `Create a photorealistic ${s.aspect} photograph of ${s.subjectName}, for use as the picture of a poster.` },
    ...(s.refs.length > 0
      ? [
          {
            stage: 'subject',
            text: [
              s.productRefs ? 'Using the attached images as the only source of the product:' : 'Using the attached images:',
              ...roles,
              ...onlyListed,
              ...priority,
              ...(s.productRefs ? [references.preserve_gemini] : []),
              ...(s.noProduct === undefined ? [] : [upperFirst(s.noProduct)]),
            ].join(' '),
          },
        ]
      : []),
    ...shows.map((t) => ({ stage: 'scene', text: t })),
    { stage: 'scene', text: `The photograph shows ${s.subject}.` },
    { stage: 'scene', text: `The action and the place come from the member's brief: ${bare(s.brief)}. The brand's own words, for context, are: ${bare(s.brandText)}.` },
    { stage: 'scene', text: `${upperFirst(realism.backdrop_context)}.` },
    { stage: 'composition', text: `${s.composition === undefined ? '' : `${s.composition} `}${composition(s)}.` },
    ...(s.hierarchy === undefined ? [] : [{ stage: 'composition', text: `${s.hierarchy}.` }]),
    {
      stage: 'composition',
      text:
        s.textMode === 'compose'
          ? `The ${s.emptyPosition} ${s.emptyShare} percent of the frame is a vast, empty, calm, evenly toned backdrop, leaving room for overlaid text.`
          : setText(s),
    },
    ...(typed === undefined ? [] : [{ stage: 'composition', text: typed }]),
    { stage: 'light', text: lit(s) },
    ...(colour === undefined ? [] : [{ stage: 'light', text: colour }]),
    { stage: 'depth', text: realism.register_positive },
    { stage: 'depth', text: realism.camera_appearance },
    { stage: 'depth', text: s.depth },
    { stage: 'depth', text: s.surfaceCues },
    { stage: 'negative', text: surfaces },
    ...(s.redraw === undefined ? [] : [{ stage: 'negative', text: `Requested change: ${sentence(s.redraw)}` }]),
    ...(s.overlay === undefined ? [] : [{ stage: 'negative', text: s.overlay }]),
    { stage: 'negative', text: closing },
    { stage: 'mood', text: `${bare(s.mood)}.` },
  ];
  return parts
    .map((part, index) => ({ ...part, index }))
    .sort((a, b) => order(a.stage) - order(b.stage) || a.index - b.index)
    .map((part) => part.text)
    .join(' ');
}

// --- xAI: four to six short sentences in a fixed order, positive phrasing --

// The order is subject, details, art direction, light, colour, composition
// (the type, in model mode, is the last sentence). The whole prompt is the
// prose: the brief and brand text are folded into the subject sentence, the
// approved copy is a clause of the last sentence in model mode and absent in
// compose mode. Never more than six sentences.
const SEGMENTER = new Intl.Segmenter('en', { granularity: 'sentence' });
// Sentences of the complete rendered prompt, counted the way the check does:
// every segment, so member punctuation inside the quoted approved copy is
// measured, not guessed at.
const sentenceCount = (prompt: string): number => [...SEGMENTER.segment(prompt)].filter((seg) => seg.segment.trim() !== '').length;

const XAI_MAX_SENTENCES = 6;
const XAI_MIN_SENTENCES = 4;

// Optional slots, dropped in this order while the prompt is over budget.
type XaiSlot = 'brand' | 'descriptions' | 'brief';
const XAI_DROP_ORDER: readonly XaiSlot[] = ['brand', 'descriptions', 'brief'];

// Optional positive slots, added in this order while the prompt is under the
// floor: the mood as its own sentence, then the backdrop setting as its own.
// Both come from the loaded guide; neither is a negative clause.
type XaiExtra = 'light' | 'setting';
const XAI_EXTRA_ORDER: readonly XaiExtra[] = ['light', 'setting'];

function renderXai(s: Scene): string {
  const budget = XAI_MAX_SENTENCES;
  const dropped = new Set<XaiSlot>();
  const extras = new Set<XaiExtra>();
  let prompt = renderXaiWith(s, dropped, extras);
  for (const slot of XAI_EXTRA_ORDER) {
    if (sentenceCount(prompt) >= XAI_MIN_SENTENCES) break;
    extras.add(slot);
    prompt = renderXaiWith(s, dropped, extras);
  }
  for (const slot of XAI_DROP_ORDER) {
    if (sentenceCount(prompt) <= budget) break;
    dropped.add(slot);
    prompt = renderXaiWith(s, dropped, extras);
  }
  return prompt;
}

function renderXaiWith(s: Scene, dropped: ReadonlySet<XaiSlot>, extras: ReadonlySet<XaiExtra>): string {
  const { realism, marks, text } = s.guide;
  const label = (n: number): string => `<IMAGE_${n - 1}>`;
  const marksPositive = `${marks.positive_surfaces}${s.productRefs ? `, and ${marks.product_label_positive}` : ''}, and ${lowerFirst(bare(marks.qr_blank_positive))}`;
  const typed = s.textMode === 'model' ? `${text.inline_lead}: ${inlineText(s)}, with ${text.compact_model}.` : undefined;
  if (s.edit !== undefined) {
    const sources = s.refs.map((ref) =>
      ref.kind === 'previous'
        ? `${label(ref.n)} is ${s.guide.references.previous}`
        : ref.kind === 'style'
          ? `${label(ref.n)} is a style reference and ${bare(s.styleTail)}`
          : ref.kind === 'paired'
            ? `${label(ref.n)} is ${clause(ref.product)}, containing exactly ${ref.items.map(clause).join(' and ')}`
            : `${label(ref.n)} is product photo ${ref.index} of ${ref.total}`,
    );
    const keep = `Keep ${keepList(s)} exactly as they are${s.reformatPositive === undefined ? '' : `, and ${s.reformatPositive}`}, as ${lowerFirst(realism.register_positive)}`;
    const disclosure = s.noProductPositive === undefined ? [] : [bare(s.noProductPositive)];
    const priority = s.priorityTail === undefined ? [] : [`priority ${s.priorityTail}`];
    if (s.textMode === 'model') {
      // Sentence budget: keep+sources share one sentence; marks, the text
      // area and the overlay rule share another, so the typed line has room.
      return [
        sentence(`Change only this: ${bare(s.edit)}`),
        `${[keep, ...sources, ...disclosure, ...priority].filter((c) => c !== '').join('; ')}.`,
        `${upperFirst(marksPositive)}, with the text set in the ${s.emptyPosition} ${s.emptyShare} percent of the frame on a calm, evenly toned area${s.overlay === undefined ? '' : `, and ${bare(s.overlay)}`}.`,
        ...(typed === undefined ? [] : [typed]),
      ].join(' ');
    }
    return [
      sentence(`Change only this: ${bare(s.edit)}`),
      `${keep}.`,
      `${upperFirst([...sources, ...disclosure, ...priority].filter((c) => c !== '').join('; '))}.`,
      `${upperFirst(lowerFirst(marksPositive))}.`,
    ].join(' ');
  }
  const colour = paletteClause(s);
  // Each photo in one clause: its role, its contents (paired) or its
  // description, then the one exclusion.
  // Interpolated member text (descriptions, product names, contents) joins as
  // one clause, so it cannot add sentences.
  const describe = (ref: { description?: string }): string =>
    ref.description === undefined || dropped.has('descriptions') ? '' : `, ${lowerFirst(clause(ref.description))}`;
  const sources = s.refs.flatMap((ref) => {
    if (ref.kind === 'photo') return [`${label(ref.n)} is product photo ${ref.index} of ${ref.total}${describe(ref)}`];
    if (ref.kind === 'style') {
      return [`${label(ref.n)} is a style reference and ${bare(s.styleTail)}${describe(ref)}`];
    }
    if (ref.kind === 'paired') {
      return [`${label(ref.n)} is ${clause(ref.product)}, containing exactly ${ref.items.map(clause).join(' and ')}${describe(ref)}`];
    }
    return [];
  });
  const paired = s.refs.some((ref) => ref.kind === 'paired');
  const priorityTail = s.priorityTail === undefined ? '' : `; priority ${s.priorityTail}`;
  const sourcesTail = s.productRefs
    ? `they are the only source of the product, in its exact shape, colour, ${s.sizeTerm} and count${paired ? ', and add nothing else' : ''}${priorityTail}`
    : `${bare(s.noProductPositive ?? '')}${priorityTail}`;
  const sourcesText = sources.length === 0 ? '' : `${upperFirst(sources.join('; '))}; ${sourcesTail}.`;
  const brief = s.brief === '(none given)' || dropped.has('brief') ? '' : `; the brief says ${clause(s.brief)}`;
  const brand = s.brandText === '(none given)' || dropped.has('brand') ? '' : `; brand text ${clause(s.brandText)}`;
  const redraw = s.redraw === undefined ? '' : `; requested change ${clause(s.redraw)}`;
  const lightCore = `Lit by ${lowerFirst(bare(s.light))}${colour === undefined ? '' : `, and ${lowerFirst(colour)}`}, with ${lowerFirst(bare(s.mood))}`;
  const setting = extras.has('setting');
  const look = `${bare(realism.register_positive)}, with ${lowerFirst(realism.grain_lead)}${setting ? '' : `, and ${realism.backdrop_context}`}; ${lowerFirst(marksPositive)}.`;
  const settingSentence = setting ? [sentence(upperFirst(bare(realism.backdrop_context)))] : [];
  const moodSplit = extras.has('light');
  const lightText = moodSplit
    ? `Lit by ${lowerFirst(bare(s.light))}${colour === undefined ? '' : `, and ${lowerFirst(colour)}`}. ${sentence(upperFirst(bare(s.mood)))}`
    : `${lightCore}.`;
  if (s.textMode === 'model') {
    // Sentence budget: the sources fold into the subject sentence; light,
    // mood, composition, the text area and the overlay rule share one
    // sentence, so the typed line has room.
    return [
      `A real photograph of ${clause(s.subjectName)}, ${s.subject}${brief}${brand}${redraw}${sources.length === 0 ? '' : `; ${sources.join('; ')}; ${sourcesTail}`}.`,
      look,
      `${lightCore}; ${composition(s)}${s.composition === undefined ? '' : `, ${lowerFirst(bare(s.composition))}`}${s.hierarchy === undefined ? '' : `, ${lowerFirst(bare(s.hierarchy))}`}, with the text set in the ${s.emptyPosition} ${s.emptyShare} percent of the frame on a calm, evenly toned area${s.overlay === undefined ? '' : `; ${bare(s.overlay)}`}.`,
      ...(typed === undefined ? [] : [typed]),
    ].join(' ');
  }
  return [
    `A real photograph of ${clause(s.subjectName)}, ${s.subject}${brief}${brand}${redraw}.`,
    ...(sourcesText === '' ? [] : [sourcesText]),
    look,
    ...settingSentence,
    lightText,
    `${composition(s)}${s.composition === undefined ? '' : `, ${lowerFirst(bare(s.composition))}`}${s.hierarchy === undefined ? '' : `, ${lowerFirst(bare(s.hierarchy))}`}, and the ${s.emptyPosition} ${s.emptyShare} percent of the frame is a smooth, evenly toned, softly out-of-focus backdrop.`,
  ].join(' ');
}

const RENDERERS: Record<Provider, (scene: Scene) => string> = {
  openai: renderOpenai,
  gemini: renderGemini,
  xai: renderXai,
};

export function buildImagePrompt(input: ImagePromptInput, guide: PictureGuide = PICTURE_GUIDE): string {
  const scene = sceneOf(input, guide);
  const prompt = RENDERERS[input.provider](scene);
  // A placeholder in the final prompt gets drawn: stop before the provider
  // call. The approved copy is exempt: it is the member's exact text.
  const approved = [scene.copy.headline, scene.copy.sub, scene.copy.body, ...scene.copy.selling_points, scene.copy.cta].filter((v) => v !== '');
  const probe = approved.reduce((text, value) => text.split(value).join(''), prompt);
  if (PLACEHOLDER.test(probe)) throw new PosterError('internal_error');
  return prompt;
}
