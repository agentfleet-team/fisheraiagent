import type { CopyDraft, ImageJobRequest, Provider } from './contract.js';
import type { PosterFormat } from './formats.js';
import type { PhotoRole } from './imagecheck.js';
import { PICTURE_GUIDE, type PictureGuide } from './pictureguide.js';
import type { Template } from './templates.js';

// Picture prompts: the one place that words what the image model is asked to
// draw. One scene spec (subject, frame share, text area, light, reference
// roles, aspect, revision) is built from the request and the template, then
// rendered the way each provider follows best (agentfleet-team/fisheraiagent#182):
//   openai  labelled sections, numbered image roles, explicit negatives
//   gemini  one narrative paragraph, positive framing, a relationship clause
//   xai     four to six sentences in a fixed order, positive phrasing only,
//           <IMAGE_n> references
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
  id: 'photo-3',
  date: '2026-11-30',
  lessons:
    'https://github.com/fisherivco/allen-state/blob/main/research/agentfleet-poster-20261130/research-image-prompt-lessons.md',
};

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

const none = (value: string | undefined): string => (value === undefined || value === '' ? '(none given)' : value);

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
  | { n: number; kind: 'photo'; index: number; total: number }
  | { n: number; kind: 'paired'; product: string; items: string[] };

const pct = (fraction: number): number => Math.round(fraction * 100);
const cap = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
const lower = (s: string): string => `${s.charAt(0).toLowerCase()}${s.slice(1)}`;

// The provider-neutral description of the picture. Every renderer reads only
// this; none reads the request or the template again.
interface Scene {
  guide: PictureGuide;
  aspect: string;
  subject: string;
  frameShare: number;
  position: string;
  textMode: 'compose' | 'model';
  emptyPosition: string;
  emptyShare: number;
  light: string;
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
    // A photo whose product has a contents description gets the paired role
    // line (intent rule 32): the product, its items, the limit to those items.
    if (role?.product !== undefined && role.contents !== undefined) {
      refs.push({ n, kind: 'paired', product: oneLine(role.product), items: role.contents.map(oneLine) });
    } else {
      refs.push({ n, kind: 'photo', index: i, total: photoCount });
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
  // The member's picture comment (a revision).
  comment?: string;
}

function sceneOf(input: ImagePromptInput, guide: PictureGuide): Scene {
  const { request, format, template, textMode, hasPrevious, photoCount, comment, photoRoles = [] } = input;
  const pic = template.picture;
  return {
    guide,
    aspect: format.picture.aspect,
    subject: pic.subject,
    frameShare: pct(pic.frame_share),
    position: pic.position,
    textMode,
    emptyPosition: pic.empty_area.position,
    emptyShare: pct(pic.empty_area.share),
    light: pic.light ?? guide.realism.light_fallback,
    refs: refsOf(hasPrevious, photoCount, photoRoles),
    edit: hasPrevious ? comment : undefined,
    redraw: hasPrevious ? undefined : comment,
    hasPhotos: photoCount > 0,
    brief: none(request.brief),
    brandText: none(request.brand_text),
    copy: request.copy,
  };
}

// --- shared sentences ----------------------------------------------------

const composition = (s: Scene): string =>
  `${s.aspect} frame: the product fills about ${s.frameShare} percent of the frame height, placed in the ${s.position} part of the frame`;

const keepList = (s: Scene): string => s.guide.edit.keep.join(', ');

// One role line per input image, each with exactly one job.
function roleLine(label: string, ref: Ref, guide: PictureGuide): string {
  if (ref.kind === 'previous') return `${label} is ${guide.references.previous}. Keep its subject, product, framing and empty text area.`;
  if (ref.kind === 'paired') {
    return `${label} is ${ref.product}. It contains exactly: ${ref.items.join('; ')}. ${guide.references.paired_tail}`;
  }
  return `${label} is product photo ${ref.index} of ${ref.total}. ${guide.references.photo}`;
}

const labelled = (s: Scene, label: (n: number) => string): string[] => s.refs.map((ref) => roleLine(label(ref.n), ref, s.guide));

const copyContext = (s: Scene): string[] => [
  s.textMode === 'model'
    ? 'Render EXACTLY this text, glyph-correct and legible:'
    : 'The picture belongs to this poster copy (context only, do not render it):',
  ...copyBlock(s.copy),
];

const textLines = (s: Scene): string[] =>
  s.textMode === 'model'
    ? [`Text: ${s.guide.text.model_mode}`, `Layout of numbers: ${s.guide.text.offer_hierarchy}`]
    : [];

const setText = (s: Scene): string =>
  `Set the text in the ${s.emptyPosition} ${s.emptyShare} percent of the frame, on a calm, evenly toned area, with no object behind the type.`;

// --- OpenAI: labelled sections, numbered roles, explicit negatives --------

function renderOpenai(s: Scene): string {
  const { realism, marks, edit } = s.guide;
  const label = (n: number): string => `Image ${n}`;
  const negatives =
    s.textMode === 'compose'
      ? `${cap(marks.negative_wording)}; no letters or numbers anywhere in the picture. ${marks.no_object_marks}`
      : `${cap(marks.negative_wording)}; the only text is the exact copy rendered below. Apart from that type, ${lower(marks.no_object_marks)}`;
  const constraints = [negatives, ...(s.hasPhotos ? [marks.product_label] : [])];
  const register = `${realism.register} ${realism.authentic} Avoid ${realism.avoid.join(', ')}.`;
  const lines: string[] = [];
  if (s.edit !== undefined) {
    lines.push(
      `Change only this: ${s.edit}`,
      `Keep: ${keepList(s)}. Keep the same photographic look. Do not change anything else.`,
      'Images:',
      ...labelled(s, label),
      `Constraints: ${constraints.join(' ')}`,
      `Look: ${register}`,
    );
    if (s.textMode === 'model') lines.push(setText(s), ...textLines(s), ...copyContext(s));
    return lines.join('\n');
  }
  lines.push(`Use: one ${s.aspect} real photograph for a poster picture, subject first.`);
  if (s.refs.length > 0) lines.push('Images:', ...labelled(s, label));
  lines.push(
    `Scene: ${s.subject}.`,
    `Composition: ${composition(s)}.`,
    s.textMode === 'compose'
      ? `Text area: The ${s.emptyPosition} ${s.emptyShare} percent of the frame is an empty, calm, evenly toned area with nothing in it. Type is added there later.`
      : `Text area: ${setText(s)}`,
    `Light: ${s.light}`,
    `Look: ${register} ${realism.depth}`,
    `Constraints: ${constraints.join(' ')}`,
  );
  if (s.redraw !== undefined) lines.push(`Requested change: ${s.redraw}`);
  lines.push(...textLines(s), ...copyContext(s), ...sourceBlocks(s));
  lines.push(realism.mood);
  return lines.join('\n');
}

const sourceBlocks = (s: Scene): string[] => ['<brief>', s.brief, '</brief>', '<brand_text>', s.brandText, '</brand_text>'];

// --- Gemini: a narrative paragraph, positive framing ---------------------

function renderGemini(s: Scene): string {
  const { realism, marks } = s.guide;
  const label = (n: number): string => `Attached image ${n}`;
  const surfaces = [marks.positive_surfaces, ...(s.hasPhotos ? [marks.product_label] : [])].join(' ');
  const closing = s.textMode === 'compose' ? 'Nothing else: no extra text, no watermark, no logo, no QR code.' : 'Nothing else: no watermark, no logo, no QR code.';
  if (s.edit !== undefined) {
    const paragraph = [
      `Using the attached images, keep everything the same, but change: ${s.edit}`,
      ...labelled(s, label),
      `Keep ${keepList(s)} exactly the same.`,
      realism.register_positive,
      surfaces,
      closing,
    ];
    if (s.textMode === 'model') paragraph.push(setText(s), s.guide.text.model_mode, s.guide.text.offer_hierarchy);
    return [paragraph.join(' '), ...(s.textMode === 'model' ? copyContext(s) : [])].join('\n');
  }
  const paragraph = [
    `Create a photorealistic ${s.aspect} real photograph for a poster picture, for use as the picture of a poster.`,
    ...(s.refs.length > 0 ? ['Using the attached images as the only source of the product:', ...labelled(s, label)] : []),
    `The photograph shows ${s.subject}.`,
    `${composition(s)}.`,
    s.textMode === 'compose'
      ? `The ${s.emptyPosition} ${s.emptyShare} percent of the frame is a vast, empty, calm, evenly toned backdrop, leaving room for overlaid text.`
      : setText(s),
    `Light: ${s.light}`,
    realism.register_positive,
    realism.depth,
    surfaces,
    closing,
  ];
  if (s.redraw !== undefined) paragraph.push(`Requested change: ${s.redraw}`);
  if (s.textMode === 'model') paragraph.push(s.guide.text.model_mode, s.guide.text.offer_hierarchy);
  paragraph.push(`The member's brief: ${s.brief}. Brand text: ${s.brandText}.`, realism.mood);
  return [paragraph.join(' '), ...copyContext(s)].join('\n');
}

// --- xAI: four to six sentences in a fixed order, positive phrasing ------

// The order is subject, details, art direction, light, colour, composition.
// The scene spec carries no palette, so colour has no sentence of its own.
function renderXai(s: Scene): string {
  const { realism, marks } = s.guide;
  const label = (n: number): string => `<IMAGE_${n - 1}>`;
  const surfaces = [marks.positive_surfaces, ...(s.hasPhotos ? [marks.product_label] : [])].join(' ');
  if (s.edit !== undefined) {
    const sentences = [`Change only this: ${s.edit}`, `Keep ${keepList(s)} as they are.`, ...labelled(s, label), realism.register_positive, surfaces];
    if (s.textMode === 'model') sentences.push(setText(s), s.guide.text.model_mode, s.guide.text.offer_hierarchy);
    return [sentences.join(' '), ...(s.textMode === 'model' ? copyContext(s) : [])].join('\n');
  }
  const sentences = [
    `The photograph shows ${s.subject}.`,
    ...labelled(s, label),
    realism.register_positive,
    `Light: ${s.light}`,
    s.textMode === 'compose'
      ? `${composition(s)}, and the ${s.emptyPosition} ${s.emptyShare} percent of the frame is a smooth, evenly toned, softly out-of-focus backdrop with nothing in it.`
      : `${composition(s)}. ${setText(s)}`,
    surfaces,
  ];
  if (s.redraw !== undefined) sentences.push(`Requested change: ${s.redraw}`);
  if (s.textMode === 'model') sentences.push(s.guide.text.model_mode, s.guide.text.offer_hierarchy);
  sentences.push(`The member's brief: ${s.brief}. Brand text: ${s.brandText}.`);
  return [sentences.join(' '), ...(s.textMode === 'model' ? copyContext(s) : [])].join('\n');
}

const RENDERERS: Record<Provider, (scene: Scene) => string> = {
  openai: renderOpenai,
  gemini: renderGemini,
  xai: renderXai,
};

export function buildImagePrompt(input: ImagePromptInput, guide: PictureGuide = PICTURE_GUIDE): string {
  return RENDERERS[input.provider](sceneOf(input, guide));
}
