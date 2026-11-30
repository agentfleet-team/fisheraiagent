import type { CopyDraft, ImageJobRequest } from './contract.js';
import type { PosterFormat } from './formats.js';
import type { PhotoRole } from './imagecheck.js';

// Picture prompts: the one place that words what the image model is asked to
// draw. Shape follows the image-prompt lessons (the link below): a short,
// concrete photographic sentence, no style adjectives; the product photos are
// attached as image inputs and named as the only source of the object; the
// logo never goes to the model (code places it); the text area is left empty
// because code, or in model mode the model, sets the type there.

export interface PicturePromptVersion {
  id: string;
  date: string;
  lessons: string;
}

export const PICTURE_PROMPT_VERSION: Readonly<PicturePromptVersion> = {
  id: 'photo-2',
  date: '2026-11-30',
  lessons:
    'https://github.com/fisherivco/allen-state/blob/main/research/agentfleet-poster-20261130/research-image-prompt-lessons.md',
};

// Frame share left to the product, in percent, after the text area and a
// fixed margin above it.
const SUBJECT_MARGIN_PCT = 8;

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

const sources = (request: ImageJobRequest): string[] => [
  '<brief>',
  none(request.brief),
  '</brief>',
  '<brand_text>',
  none(request.brand_text),
  '</brand_text>',
];

// The image inputs, in the order code attaches them: the previous picture
// (revisions only), then every product photo. Each gets one role line.
// A photo whose product has a contents description gets the paired role line
// (intent rule 32): the product, its items, and the limit to those items. A
// photo without one keeps the generic line.
function referenceLines(hasPrevious: boolean, photoCount: number, roles: readonly PhotoRole[]): string[] {
  const lines: string[] = [];
  let n = 0;
  if (hasPrevious) {
    n += 1;
    lines.push(`Input image ${n} is the previous picture. Keep its subject, product, framing and empty text area.`);
  }
  for (let i = 1; i <= photoCount; i += 1) {
    n += 1;
    const role = roles[i - 1];
    if (role?.product !== undefined && role.contents !== undefined) {
      lines.push(
        `Reference ${n} is ${oneLine(role.product)}. It contains exactly: ${role.contents.map(oneLine).join('; ')}. Show only these items, in these proportions; add nothing else.`,
      );
      continue;
    }
    lines.push(
      `Input image ${n} is product photo ${i} of ${photoCount}. It is the only source of the product's shape, colour, portion and arrangement. Draw the product exactly as this photo shows it. Add no object the photo, the brief or the brand text does not show.`,
    );
  }
  return lines;
}

interface Geometry {
  textPct: number;
  subjectPct: number;
  position: string;
}

function geometry(format: PosterFormat): Geometry {
  const textPct = Math.round(format.text_zone * 100);
  return { textPct, subjectPct: Math.max(10, 100 - textPct - SUBJECT_MARGIN_PCT), position: format.picture.text_area };
}

const LIGHT =
  'Light: soft window light from the upper left, diffused, with a gentle highlight on the product surface and a soft shadow falling to the lower right.';
const REGISTER =
  'Photographic, editorial product photography, natural texture, no over-retouched stock-photo look. Shallow depth of field, the background softly out of focus.';
// The model never draws text or brand marks on an object (intent rules 26-27,
// lesson 7): the risk is named, food and packaging included, because a model
// stamps or embosses a brand-like mark on a tofu block when only told "no logos".
const NO_OBJECT_MARKS =
  'No letters, numbers, stamps, embossing, engraving, labels or brand marks on any object, including food and packaging; every surface stays plain.';
const NEGATIVE_COMPOSE = `No text, letters, numbers, logos or watermarks anywhere in the picture. ${NO_OBJECT_MARKS}`;
const NEGATIVE_MODEL = `No logos or watermarks anywhere in the picture. Apart from the type rendered below, ${NO_OBJECT_MARKS.charAt(0).toLowerCase()}${NO_OBJECT_MARKS.slice(1)}`;

export interface ImagePromptInput {
  request: ImageJobRequest;
  format: PosterFormat;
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

export function buildImagePrompt(input: ImagePromptInput): string {
  const { request, format, textMode, hasPrevious, photoCount, comment, photoRoles = [] } = input;
  const g = geometry(format);
  const aspect = format.picture.aspect;
  const revising = comment !== undefined;
  const lines: string[] = [];
  if (revising) {
    lines.push(`Change only this: ${comment}`);
    lines.push('Keep the subject, product, framing and empty text area. Keep the same photographic look.');
  } else {
    lines.push(`Make one ${aspect} photograph.`);
  }
  lines.push(...referenceLines(hasPrevious, photoCount, photoRoles));
  // subject, scene, composition, light, depth, negative, mood
  lines.push(
    'Subject and arrangement: the product the brief and the brand text describe, one hero subject, on a plain surface with at most one supporting prop that the sources name.',
    `Composition: ${aspect} frame. The product fills about ${g.subjectPct} percent of the frame, centred in the area above the text area.`,
  );
  if (textMode === 'compose') {
    lines.push(
      `The ${g.position} ${g.textPct} percent of the frame is an empty, calm, evenly toned area with nothing in it. Type is added there later.`,
    );
  } else {
    lines.push(
      `Set the text in the ${g.position} ${g.textPct} percent of the frame, on a calm, evenly toned area, with no object behind the type.`,
    );
  }
  lines.push(LIGHT, REGISTER, textMode === 'compose' ? NEGATIVE_COMPOSE : NEGATIVE_MODEL);
  if (textMode === 'model') {
    lines.push('Render EXACTLY this text, glyph-correct and legible:', ...copyBlock(request.copy));
  } else {
    lines.push('The picture belongs to this poster copy (context only, do not render it):', ...copyBlock(request.copy));
  }
  lines.push(...sources(request));
  lines.push('Mood: calm, warm, true to life.');
  return lines.join('\n');
}
