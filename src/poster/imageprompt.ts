import type { CopyDraft, ImageJobRequest, Provider } from './contract.js';
import { PosterError } from './errors.js';
import { EXPERT_GUIDE, MOOD_FOR_PURPOSE, fillInstruction, type ExpertGuide } from './expertguide.js';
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
  // The template's subject line (what the frame holds and how it is arranged).
  subject: string;
  frameShare: number;
  position: string;
  textMode: 'compose' | 'model';
  emptyPosition: string;
  emptyShare: number;
  light: string;
  // Brand colours as #rrggbb, main colour first; empty when the profile has none.
  palette: string[];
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
  // The hierarchy line (IM-12), when a product's tiers are tenant data.
  hierarchy: string | undefined;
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

// The xAI phrasing of the reformat rule: positive only.
const REFORMAT_POSITIVE = 'reformat by extending and rearranging, keeping the hierarchy intact';

function sceneOf(input: ImagePromptInput, guide: PictureGuide): Scene {
  const { request, format, template, textMode, hasPrevious, photoCount, comment, photoRoles = [] } = input;
  const pic = pictureFor(template, format.id);
  const expert = EXPERT_GUIDE;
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
  // Fills for the [placeholders] the preset instructions carry — neutral
  // words and the scene's own names, never a food noun (rule 41).
  const fills: Record<string, string> = {
    product: subjectName,
    hero,
    'the hero': hero,
    "the hero's": `${hero}'s`,
    item: 'the item',
    items: 'the items the photos show',
    'supporting items': secondary,
    'secondary items': secondary,
    secondary,
    'context object': 'the context objects the photos name',
    material: "the product's material",
    detail: 'fine surface detail',
    'hand or utensil': 'a hand',
    'at the product': 'at the product',
    set: 'the set the photos show',
    setting: 'the setting the brief names',
    category: 'product',
    gathering: 'gathering',
    'ingredient/material': 'material',
  };
  const compositionPreset = pic.composition === undefined ? undefined : expert.compositions.find((c) => c.id === pic.composition);
  const moodPreset = expert.moods.find((m) => m.id === (MOOD_FOR_PURPOSE[template.purpose] ?? 'MATERIAL_FOCUS')) ?? expert.moods[0];
  if (moodPreset === undefined) throw new PosterError('internal_error');
  const priority = refs.length > 0 ? expert.reference.priority : undefined;
  const reformat = change !== undefined && REFORMAT_RE.test(change);
  return {
    guide,
    aspect: format.picture.aspect,
    subjectName: subjectNameOf(refs, brief === '' ? undefined : brief),
    subject: pic.subject,
    frameShare: pct(pic.frame_share),
    position: pic.position,
    textMode,
    emptyPosition: pic.empty_area.position,
    emptyShare: pct(pic.empty_area.share),
    light: pic.light ?? guide.realism.light_fallback,
    palette: request.brand_profile?.colours ?? [],
    expert,
    composition: compositionPreset === undefined ? undefined : fillInstruction(compositionPreset.instruction, fills),
    mood: fillInstruction(moodPreset.instruction, fills),
    depth: expert.corpus.depth,
    priority,
    priorityTail: priority === undefined ? undefined : (priority.split(':')[1] ?? '').replace(/\.$/, '').trim(),
    overlay: textMode === 'model' ? expert.overlayOnly : undefined,
    reformat: reformat ? expert.layout.reformat : undefined,
    reformatPositive: reformat ? REFORMAT_POSITIVE : undefined,
    hierarchy:
      hier === undefined
        ? undefined
        : `${hero} is the front-most item, with ${secondary} behind it or to the side, and ${accents} as small touches`,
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
  `${s.aspect} frame: the product fills about ${s.frameShare} percent of the frame height, placed in the ${s.position} part of the frame`;

const keepList = (s: Scene): string => s.guide.edit.keep.join(', ');

const lit = (s: Scene): string => `Lit by ${lowerFirst(bare(s.light))}.`;

// One main colour with its tints plus at most one accent (the lead-colour
// rule): the colours the member's profile names, read from the scene only.
function paletteClause(s: Scene): string | undefined {
  const [main, accent] = s.palette;
  if (main === undefined) return undefined;
  const { lead, tints, accent: accentLead } = s.guide.palette;
  return `${lead} ${main} ${tints}${accent === undefined ? '' : ` ${accentLead} ${accent}`}`;
}
const paletteSentence = (s: Scene): string | undefined => {
  const c = paletteClause(s);
  return c === undefined ? undefined : `${c}.`;
};

// One role line per input image, each with exactly one job.
function roleLine(label: string, ref: Ref, guide: PictureGuide): string {
  if (ref.kind === 'previous') return `${label} is ${guide.references.previous}.`;
  if (ref.kind === 'style') return `${label} is a style reference: it guides the lighting, framing, texture, and mood; the product's identity stays with the product photos.`;
  if (ref.kind === 'paired') {
    return `${label} is ${ref.product}. It contains exactly: ${ref.items.join('; ')}. ${guide.references.paired_tail}`;
  }
  return `${label} is product photo ${ref.index} of ${ref.total}. ${guide.references.photo}`;
}

const labelled = (s: Scene, label: (n: number) => string): string[] => s.refs.map((ref) => roleLine(label(ref.n), ref, s.guide));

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
  // surface stays plain. The negative list and the language rule close it.
  const noText = `${upperFirst(marks.negatives.join(', '))}, ${marks.english_clause}.`;
  const surfaces = s.hasPhotos ? `${marks.product_label} ${marks.no_object_marks_with_label}` : marks.no_object_marks;
  const constraints = [
    s.textMode === 'compose' ? noText : `${noText} The only type is the exact copy rendered below.`,
    surfaces,
    marks.qr_blank,
    ...(s.hasPhotos ? [references.preserve_openai] : []),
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
      `Constraints: ${constraints.join(' ')}`,
      `Look: ${register}`,
    );
    if (s.textMode === 'model') lines.push(setText(s), ...textLines(s), ...copyContext(s));
    return lines.join('\n');
  }
  lines.push(
    `Result: one ${s.aspect} real photograph of ${s.subjectName}, the product filling about ${s.frameShare} percent of the frame height in the ${s.position} part, with the ${s.emptyPosition} ${s.emptyShare} percent of the frame left empty for type added later.`,
    'Use: the picture of a poster; the type is added over the empty area.',
  );
  if (s.refs.length > 0) lines.push('Images:', ...labelled(s, label), ...(s.priority === undefined ? [] : [s.priority]));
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
    ref.kind === 'paired' ? `${label(ref.n)} is ${ref.product}, containing exactly ${ref.items.join(' and ')}.` : roleLine(label(ref.n), ref, s.guide),
  );
  const priority = s.priority === undefined ? [] : [s.priority];
  const onlyListed = s.refs.some((ref) => ref.kind === 'paired') ? ['Show only the listed items, in these proportions, and add nothing else.'] : [];
  const shows = detailLines(s).map((line) => line.replace(/^([^:]+): (.*)$/, (_m, name: string, rest: string) => `${name} shows ${lowerFirst(rest)}`));
  const surfaces = [
    s.hasPhotos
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
      `Keep ${keepList(s)} exactly the same.`,
      realism.register_positive,
      surfaces,
      ...(s.textMode === 'model' ? [setText(s)] : []),
      ...(typed === undefined ? [] : [typed]),
      closing,
    ].join(' ');
  }
  const colour = paletteSentence(s);
  return [
    `Create a photorealistic ${s.aspect} photograph of ${s.subjectName}, for use as the picture of a poster.`,
    ...(s.refs.length > 0 ? ['Using the attached images as the only source of the product:', ...roles, ...onlyListed, ...priority, references.preserve_gemini] : []),
    ...shows,
    `The photograph shows ${s.subject}.`,
    `The action and the place come from the member's brief: ${bare(s.brief)}. The brand's own words, for context, are: ${bare(s.brandText)}.`,
    `${upperFirst(realism.backdrop_context)}.`,
    `${s.composition === undefined ? '' : `${s.composition} `}${composition(s)}.`,
    ...(s.hierarchy === undefined ? [] : [`${s.hierarchy}.`]),
    s.textMode === 'compose'
      ? `The ${s.emptyPosition} ${s.emptyShare} percent of the frame is a vast, empty, calm, evenly toned backdrop, leaving room for overlaid text.`
      : setText(s),
    ...(typed === undefined ? [] : [typed]),
    lit(s),
    ...(colour === undefined ? [] : [colour]),
    realism.register_positive,
    realism.camera_appearance,
    s.depth,
    realism.surface_cues,
    surfaces,
    ...(s.redraw === undefined ? [] : [`Requested change: ${sentence(s.redraw)}`]),
    ...(s.overlay === undefined ? [] : [s.overlay]),
    `${s.mood}.`,
    closing,
  ].join(' ');
}

// --- xAI: four to six short sentences in a fixed order, positive phrasing --

// The order is subject, details, art direction, light, colour, composition
// (the type, in model mode, is the last sentence). The whole prompt is the
// prose: the brief and brand text are folded into the subject sentence, the
// approved copy is a clause of the last sentence in model mode and absent in
// compose mode. Never more than six sentences.
const SENTENCE_END = /[.!?。！？]+(?=\s|$)/g;
// Sentences of a prompt; the approved text between straight quotes is exact
// member text and does not count.
const sentenceCount = (prompt: string): number => (prompt.replace(/"[^"]*"/g, '""').match(SENTENCE_END) ?? []).length;

const XAI_MAX_SENTENCES = 6;

// Optional slots, dropped in this order while the prompt is over budget.
type XaiSlot = 'brand' | 'descriptions' | 'brief';
const XAI_DROP_ORDER: readonly XaiSlot[] = ['brand', 'descriptions', 'brief'];

function renderXai(s: Scene): string {
  const budget = XAI_MAX_SENTENCES;
  const dropped = new Set<XaiSlot>();
  let prompt = renderXaiWith(s, dropped);
  for (const slot of XAI_DROP_ORDER) {
    if (sentenceCount(prompt) <= budget) break;
    dropped.add(slot);
    prompt = renderXaiWith(s, dropped);
  }
  return prompt;
}

function renderXaiWith(s: Scene, dropped: ReadonlySet<XaiSlot>): string {
  const { realism, marks, text } = s.guide;
  const label = (n: number): string => `<IMAGE_${n - 1}>`;
  const marksPositive = `${marks.positive_surfaces}${s.hasPhotos ? `, and ${marks.product_label_positive}` : ''}, and ${lowerFirst(bare(marks.qr_blank_positive))}`;
  const typed = s.textMode === 'model' ? `${text.inline_lead}: ${inlineText(s)}, with ${text.compact_model}.` : undefined;
  if (s.edit !== undefined) {
    const sources = s.refs.map((ref) =>
      ref.kind === 'previous'
        ? `${label(ref.n)} is ${s.guide.references.previous}`
        : ref.kind === 'paired'
          ? `${label(ref.n)} is ${clause(ref.product)}, containing exactly ${ref.items.map(clause).join(' and ')}`
          : `${label(ref.n)} is product photo ${ref.index} of ${ref.total}`,
    );
    return [
      sentence(`Change only this: ${bare(s.edit)}`),
      `Keep ${keepList(s)} exactly as they are${s.reformatPositive === undefined ? '' : `, and ${s.reformatPositive}`}, as ${lowerFirst(realism.register_positive)}`,
      `${upperFirst(sources.join('; '))}.`,
      `${upperFirst(lowerFirst(marksPositive))}.`,
      ...(s.textMode === 'model' ? [setText(s)] : []),
      ...(typed === undefined ? [] : [typed]),
    ].join(' ');
  }
  const colour = paletteClause(s);
  // Each photo in one sentence: its role, its contents (paired) or its
  // description, then the one exclusion.
  // Interpolated member text (descriptions, product names, contents) joins as
  // one clause, so it cannot add sentences.
  const describe = (ref: { description?: string }): string =>
    ref.description === undefined || dropped.has('descriptions') ? '' : `, ${lowerFirst(clause(ref.description))}`;
  const sources = s.refs.flatMap((ref) => {
    if (ref.kind === 'photo') return [`${label(ref.n)} is product photo ${ref.index} of ${ref.total}${describe(ref)}`];
    if (ref.kind === 'style') {
      return [`${label(ref.n)} is a style reference that guides lighting, framing, texture and mood${describe(ref)}`];
    }
    if (ref.kind === 'paired') {
      return [`${label(ref.n)} is ${clause(ref.product)}, containing exactly ${ref.items.map(clause).join(' and ')}${describe(ref)}`];
    }
    return [];
  });
  const paired = s.refs.some((ref) => ref.kind === 'paired');
  const brief = s.brief === '(none given)' || dropped.has('brief') ? '' : `; the brief says ${clause(s.brief)}`;
  const brand = s.brandText === '(none given)' || dropped.has('brand') ? '' : `; brand text ${clause(s.brandText)}`;
  const redraw = s.redraw === undefined ? '' : `; requested change ${clause(s.redraw)}`;
  const light = `${lit(s).replace(/\.$/, '')}${colour === undefined ? '' : `, and ${lowerFirst(colour)}`}, with ${lowerFirst(bare(s.mood))}.`;
  return [
    `A real photograph of ${clause(s.subjectName)}, ${s.subject}${brief}${brand}${redraw}.`,
    ...(sources.length > 0
      ? [`${upperFirst(sources.join('; '))}; they are the only source of the product, in its exact shape, colour, portion and count${paired ? ', and add nothing else' : ''}${s.priorityTail === undefined ? '' : `; priority ${s.priorityTail}`}.`]
      : []),
    `${bare(realism.register_positive)}, with ${lowerFirst(realism.grain_lead)}, and ${realism.backdrop_context}; ${lowerFirst(marksPositive)}.`,
    light,
    s.textMode === 'compose'
      ? `${composition(s)}${s.composition === undefined ? '' : `, ${lowerFirst(bare(s.composition))}`}, and the ${s.emptyPosition} ${s.emptyShare} percent of the frame is a smooth, evenly toned, softly out-of-focus backdrop.`
      : `${composition(s)}${s.composition === undefined ? '' : `, ${lowerFirst(bare(s.composition))}`}, with the text set in the ${s.emptyPosition} ${s.emptyShare} percent of the frame on a calm, evenly toned area, and the exact brand marks — logos, QR codes, prices, contact details — left for code.`,
    ...(typed === undefined ? [] : [typed]),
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
