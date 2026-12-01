import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { FORMATS, SLUG, type PosterFormat } from './formats.js';
import { COMPOSITION_IDS, EXPERT_GUIDE } from './expertguide.js';
import { QUIET_MODULES } from './qr.js';

// Poster templates are versioned data (#136, intent rules 36-40). One JSON
// file per template in templates/ is shared by every tenant; both engines
// read it and neither changes when a template is added: the picture prompt
// takes subject, frame share, position and empty area from it, and compose
// draws zones, backings and text limits from it. A record is validated at
// load, so a malformed file fails startup (or the test that adds it), not a
// job. Coordinates are canvas fractions [x, y, w, h], one zone set per format.

const purposeSchema = z.enum(['conversion', 'social', 'brand', 'recruitment', 'notice', 'campaign']);
export const PURPOSES: readonly string[] = purposeSchema.options;
export type Purpose = z.infer<typeof purposeSchema>;
const COPY_FIELDS: readonly string[] = ['headline', 'sub', 'body', 'selling_points', 'cta'];

const EPS = 1e-6;
// A scan code is at least this share of the canvas width (template 1.4
// research: about 240 px on a 1080 px canvas) — measured on the dark symbol
// itself; the 4-module quiet zone sits outside it on the white card.
export const MIN_QR_WIDTH = 0.22;
const fraction = z.number().min(0).max(1);
const boxSchema = z
  .tuple([fraction, fraction, fraction, fraction])
  .refine(([x, y, w, h]) => w > 0 && h > 0 && x + w <= 1 + EPS && y + h <= 1 + EPS, { error: 'box leaves the canvas' });
export type Box = z.infer<typeof boxSchema>;

const zoneId = z.string().regex(SLUG).max(40);
const varName = z.string().regex(/^[a-z][a-z0-9_]*$/).max(40);

const textZoneSchema = z
  .strictObject({
    id: zoneId,
    kind: z.literal('text'),
    box: boxSchema,
    var: varName,
    // The zone's character limit: longer copy is fitted and flagged.
    max_chars: z.number().int().min(1).max(2000),
    // Font sizes are canvas pixels (1 pt = 1 canvas px). Text starts at
    // size_pt and shrinks to min_pt to fit the box; below that it is cut and
    // flagged, never drawn outside the box.
    size_pt: z.number().min(8).max(300),
    min_pt: z.number().min(8).max(300),
    weight: z.union([z.literal(400), z.literal(700)]).default(400),
    line_height: z.number().min(1).max(2).default(1.3),
    style: z.enum(['plain', 'chip']).default('plain'),
    // Where the lines sit across the box: from its left edge, or centred on
    // it (a centred layout, template 1.4 Story).
    align: z.enum(['left', 'center']).default('left'),
    // One line per row, never two (template 1.4 benefits): an over-wide row
    // shrinks to min_pt and then cuts with an ellipsis instead of wrapping.
    one_line: z.boolean().default(false),
    // The named backing of the format this text sits on, or null.
    backing: z.string().regex(SLUG).max(40).nullable().default(null),
  });

const pictureZoneSchema = z.strictObject({ id: zoneId, kind: z.literal('picture'), box: boxSchema });
const logoZoneSchema = z.strictObject({ id: zoneId, kind: z.literal('logo'), box: boxSchema, var: varName });
const imageZoneSchema = z.strictObject({ id: zoneId, kind: z.literal('image'), box: boxSchema, var: varName });

// The scan-code card (template 1.4): code draws the QR of the tenant's link
// on a white card with a 4-module quiet zone. The box is the whole card.
const qrZoneSchema = z.strictObject({ id: zoneId, kind: z.literal('qr'), box: boxSchema, var: varName });

const zoneSchema = z.discriminatedUnion('kind', [pictureZoneSchema, logoZoneSchema, imageZoneSchema, qrZoneSchema, textZoneSchema]);
export type Zone = z.infer<typeof zoneSchema>;
export type TextZone = z.infer<typeof textZoneSchema>;

// The dark panel code draws behind text (lesson 7). `opacity` keeps light
// text at WCAG AA large-text contrast (3:1) on a white picture. `feather` is
// the fraction of the canvas height over which the panel fades out on the
// edge that does not touch the canvas edge.
// `tone` is the paint: `dark` (default) is the dark tint of the lead colour;
// `lead` is the lead colour itself, darkened only as far as the light text
// needs for 4.5:1 contrast (a brand-colour panel, template 1.4).
const backingSchema = z
  .strictObject({
    box: boxSchema,
    opacity: z.number().min(0.6).max(1),
    feather: z.number().min(0).max(0.2),
    tone: z.enum(['dark', 'lead']).default('dark'),
  });
export type Backing = z.infer<typeof backingSchema>;

const cornerId = z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']);

const formatZonesSchema = z
  .strictObject({
    zones: z.array(zoneSchema).min(1).max(24),
    backings: z.record(z.string().regex(SLUG).max(40), backingSchema).default({}),
    // Corners the logo may take (#183, IM-18): compose picks the lowest-detail
    // one among the allowed corners; absent, the logo zone's box is used.
    logo_corners: z.array(cornerId).min(1).max(4).optional(),
    // A soft, dimmed picture under the layout (template 1.4 Story): code
    // blurs the picture by `blur` (a fraction of the canvas width) and lays
    // the lead dark tint over it at `dim` opacity. Compose mode only, like the
    // backings: model mode keeps the picture as the model drew it.
    treatment: z.strictObject({ blur: z.number().min(0).max(0.05), dim: z.number().min(0.5).max(0.9) }).optional(),
  });
export type FormatZones = z.infer<typeof formatZonesSchema>;
export type LogoCorner = z.infer<typeof cornerId>;

// A composition preset id from the expert guide's list (section 2.20).
const compositionId = z.string().min(1).max(40).refine((v) => COMPOSITION_IDS.includes(v), 'unknown composition preset');

const variableSchema = z
  .strictObject({
    name: varName,
    // copy: a field of the approved copy; tenant: member data (the logo, or
    // a value the member supplies).
    source: z.enum(['copy', 'tenant']),
    // Rows: the variable is a list; at most `max` rows are drawn.
    repeat: z.strictObject({ max: z.number().int().min(1).max(12) }).optional(),
    // The words drawn when the copy leaves the field empty (the default call
    // to action): `zh-TW` when the headline holds CJK text, else `en`.
    fallback: z.strictObject({ 'zh-TW': z.string().min(1).max(40), en: z.string().min(1).max(60) }).optional(),
  });

const pictureSchema = z
  .strictObject({
    // The subject in role words, from the brief or the brand profile. Never a
    // sample product name.
    subject: z.string().min(1).max(300),
    // Share of the frame height the subject spans.
    frame_share: z.number().gt(0).lte(1),
    // Where in the frame the subject sits.
    position: z.enum(['upper', 'lower']),
    // The part of the frame left empty for type, and how much of it.
    empty_area: z.strictObject({ position: z.enum(['upper', 'lower']), share: z.number().gt(0).lt(1) }),
    light: z.string().min(1).max(300).optional(),
    text_in_picture: z.literal(false),
    // The default composition preset (guides/expert/section-2-20.md, IM-03);
    // the change menu offers another.
    composition: compositionId.optional(),
    // Which member colour leads this poster (IM-13: one brand colour
    // dominant per poster, chosen per poster).
    dominant: z.enum(['brand.primary', 'brand.secondary', 'brand.third']).optional(),
    // Per-format overrides: a story layout places the subject lower and the
    // type in the placement's safe strip, for instance.
    per_format: z
      .record(
        z.string().regex(SLUG).max(40),
        z
          .strictObject({
            frame_share: z.number().gt(0).lte(1).optional(),
            position: z.enum(['upper', 'lower']).optional(),
            empty_area: z.strictObject({ position: z.enum(['upper', 'lower']), share: z.number().gt(0).lt(1) }).optional(),
            light: z.string().min(1).max(300).optional(),
            composition: compositionId.optional(),
          }),
      )
      .optional(),
  });
export type TemplatePicture = z.infer<typeof pictureSchema>;

// The picture spec for one format: the format's overrides win.
export function pictureFor(t: Template, formatId: string): TemplatePicture {
  const over = t.picture.per_format?.[formatId];
  if (over === undefined) return t.picture;
  return {
    ...t.picture,
    ...(over.frame_share === undefined ? {} : { frame_share: over.frame_share }),
    ...(over.position === undefined ? {} : { position: over.position }),
    ...(over.empty_area === undefined ? {} : { empty_area: over.empty_area }),
    ...(over.light === undefined ? {} : { light: over.light }),
    ...(over.composition === undefined ? {} : { composition: over.composition }),
  };
}

const localName = z.strictObject({ 'zh-TW': z.string().min(1).max(60), en: z.string().min(1).max(80) });

const templateSchema = z
  .strictObject({
    id: z.string().regex(SLUG).max(60),
    name: localName,
    category: z.string().regex(SLUG).max(40),
    purpose: purposeSchema,
    version: z.number().int().min(1),
    status: z.enum(['draft', 'active', 'retired']),
    // The template the picker preselects for its purpose (at most one per
    // purpose among active templates).
    default_for_purpose: z.boolean().default(false),
    // Code-text only (template 1.4): the layout's treatment and safe bands
    // exist only in the compose path, so model-text mode is never offered
    // for this template and the job contract refuses it.
    compose_only: z.boolean().default(false),
    formats: z.record(z.string().regex(SLUG).max(40), formatZonesSchema),
    variables: z.array(variableSchema).min(1).max(24),
    picture: pictureSchema,
    required_fields: z.array(varName).max(24),
    optional_fields: z.array(varName).max(24),
    // Hints for the copy engine: what the copy must carry and what it omits.
    copy_shape: z
      .strictObject({ include: z.array(z.string().min(1).max(40)).max(12), omit: z.array(z.string().min(1).max(40)).max(12), note: z.string().max(300).optional() }),
  });

export type Template = z.infer<typeof templateSchema>;

const overlaps = (a: Box, b: Box): boolean =>
  a[0] < b[0] + b[2] - EPS && b[0] < a[0] + a[2] - EPS && a[1] < b[1] + b[3] - EPS && b[1] < a[1] + a[3] - EPS;
const inside = (inner: Box, outer: Box): boolean =>
  inner[0] >= outer[0] - EPS &&
  inner[1] >= outer[1] - EPS &&
  inner[0] + inner[2] <= outer[0] + outer[2] + EPS &&
  inner[1] + inner[3] <= outer[1] + outer[3] + EPS;

// The region of the frame the template leaves empty for type in a format.
const emptyRegion = (t: Template, formatId: string): Box => {
  const pic = pictureFor(t, formatId);
  return pic.empty_area.position === 'upper'
    ? [0, 0, 1, pic.empty_area.share]
    : [0, 1 - pic.empty_area.share, 1, pic.empty_area.share];
};

// The placement's safe area as a canvas box (IM-11): fractions marked
// "roughly" — Meta's own word — never a pixel box.
export const safeAreaBox = (f: PosterFormat | undefined): Box | undefined =>
  f?.safe_area === undefined
    ? undefined
    : [f.safe_area.side, f.safe_area.top, 1 - 2 * f.safe_area.side, 1 - f.safe_area.top - f.safe_area.bottom];

// The rectangle a backing paints: its box plus the fade beyond the edge that
// does not touch the canvas edge.
export function backingPaint(b: Backing): Box {
  const [x, y, w, h] = b.box;
  if (b.feather === 0) return [x, y, w, h];
  if (Math.abs(y + h - 1) < EPS) return [x, Math.max(0, y - b.feather), w, h + Math.min(y, b.feather)];
  return [x, y, w, Math.min(1 - y, h + b.feather)];
}

// The corpus light recipe, applied to the light specs the prompts carry:
// every facet the recipe names (direction, quality, a named edge or surface
// effect) must be visibly present in the spec, or the picture prompt would
// promise a light it does not describe.
export function lightSpecOk(spec: string): boolean {
  const recipe = EXPERT_GUIDE.corpus.light;
  const s = spec.toLowerCase();
  if (/direction/.test(recipe) && !/\b(left|right|above|below|top|bottom|front|back|side|behind|overhead|north|south|east|west)\b/.test(s)) return false;
  if (/quality/.test(recipe) && !/\b(soft|hard|diffus\w*|warm|cool|bright|gentle|natural|golden|harsh|flat|even|directional|daylight)\w*\b/.test(s)) return false;
  if (/edge|surface/.test(recipe) && !/\b(highlight|shadow|edge|glow|sheen|reflect\w*|rim|falloff|surface)\w*\b/.test(s)) return false;
  return true;
}

// Cross-field rules: the template's promises (text never on the product, text
// inside the empty area, every variable declared) hold for every format.
function check(t: Template): void {
  const fail = (msg: string): never => {
    throw new Error(`template "${t.id}": ${msg}`);
  };
  const names = new Set<string>();
  for (const v of t.variables) {
    if (names.has(v.name)) fail(`variable "${v.name}" is declared twice`);
    names.add(v.name);
    if (v.source === 'copy' && !COPY_FIELDS.includes(v.name)) fail(`copy variable "${v.name}" is not a copy field`);
  }
  const listed = [...t.required_fields, ...t.optional_fields];
  if (new Set(listed).size !== listed.length) fail('a field is listed twice in required_fields and optional_fields');
  for (const f of listed) if (!names.has(f)) fail(`field "${f}" is not a declared variable`);
  for (const n of names) if (!listed.includes(n)) fail(`variable "${n}" is neither required nor optional`);
  for (const formatId of Object.keys(t.picture.per_format ?? {})) {
    const over = t.picture.per_format?.[formatId];
    if (FORMATS[formatId] === undefined) fail(`picture.per_format names unknown format "${formatId}"`);
    const pos = over?.position ?? t.picture.position;
    const emp = over?.empty_area?.position ?? t.picture.empty_area.position;
    if (pos === emp) fail(`picture.position and picture.empty_area.position must differ in format "${formatId}"`);
  }
  if (t.picture.position === t.picture.empty_area.position) fail('picture.position and picture.empty_area.position must differ');
  // Every light spec that can reach a prompt must satisfy the corpus light
  // recipe (direction, quality, a named edge or surface effect).
  if (t.picture.light !== undefined && !lightSpecOk(t.picture.light)) fail('picture.light does not satisfy the corpus light recipe');
  for (const [formatId, over] of Object.entries(t.picture.per_format ?? {})) {
    if (over?.light !== undefined && !lightSpecOk(over.light)) fail(`picture.per_format "${formatId}" light does not satisfy the corpus light recipe`);
  }
  if (t.status === 'active' && Object.keys(t.formats).length === 0) fail('an active template needs at least one format');
  for (const [formatId, fz] of Object.entries(t.formats)) {
    const at = (msg: string): never => fail(`format "${formatId}": ${msg}`);
    if (FORMATS[formatId] === undefined) at('unknown format');
    const empty = emptyRegion(t, formatId);
    const safe = safeAreaBox(FORMATS[formatId]);
    const pic = pictureFor(t, formatId);
    const ids = new Set<string>();
    for (const z of fz.zones) {
      if (ids.has(z.id)) at(`zone "${z.id}" is declared twice`);
      ids.add(z.id);
    }
    const pictures = fz.zones.filter((z) => z.kind === 'picture');
    const picture = pictures[0];
    if (pictures.length !== 1 || picture === undefined) return at('needs exactly one picture zone (the product area)');
    if (overlaps(picture.box, empty)) at('the picture box overlaps the empty area');
    if (pic.frame_share > picture.box[3] + EPS) at('picture.frame_share is taller than the picture box');
    const canvas = FORMATS[formatId]?.canvas;
    for (const [name, b] of Object.entries(fz.backings)) {
      if (b.feather > 0 && !(Math.abs(b.box[1] + b.box[3] - 1) < EPS || b.box[1] < EPS)) at(`backing "${name}" has a feather but touches neither the top nor the bottom edge`);
      if (overlaps(backingPaint(b), picture.box)) at(`backing "${name}" paints over the picture box`);
    }
    for (const z of fz.zones) {
      if (z.kind === 'picture') continue;
      const v = t.variables.find((x) => x.name === z.var);
      if (v === undefined) at(`zone "${z.id}" reads undeclared variable "${z.var}"`);
      if (z.kind === 'text') {
        if (z.min_pt > z.size_pt) at(`zone "${z.id}" min_pt is above size_pt`);
        // A chip draws the accent colour; the layout teardown's palette rule
        // names where the accent may be spent (keyword, button, offer).
        if (z.style === 'chip' && !EXPERT_GUIDE.layout.accentUses.includes(z.var)) {
          at(`chip zone "${z.id}" spends the accent on "${z.var}", which the accent-spend rule does not allow`);
        }
        if (overlaps(z.box, picture.box)) at(`text zone "${z.id}" overlaps the picture box`);
        if (!inside(z.box, empty)) at(`text zone "${z.id}" is outside the empty area`);
        if (safe !== undefined && !inside(z.box, safe)) at(`text zone "${z.id}" reaches into the placement's unsafe area`);
        if (z.backing === null) {
          // Text on the bare picture is allowed only if nothing declares a backing at all.
          if (Object.keys(fz.backings).length > 0) at(`text zone "${z.id}" names no backing`);
        } else {
          const b = fz.backings[z.backing];
          if (b === undefined) at(`text zone "${z.id}" names unknown backing "${z.backing}"`);
          else if (!inside(z.box, b.box)) at(`text zone "${z.id}" is not inside backing "${z.backing}"`);
        }
      }
      if (z.kind === 'qr' && canvas !== undefined) {
        if (v?.source !== 'tenant') at(`qr zone "${z.id}" must read a tenant variable`);
        // The card's own width is not the size rule — the dark symbol is:
        // the smallest code (21 modules) must reach MIN_QR_WIDTH of the
        // canvas width on its own, the 4-module quiet zone excluded (qr.ts
        // bumps the module when the card's fit would fall short).
        const sidePx = z.box[2] * canvas.width;
        const minSymbol = Math.ceil(MIN_QR_WIDTH * canvas.width);
        if (Math.ceil(minSymbol / 21) * (21 + 2 * QUIET_MODULES) > sidePx + EPS) {
          at(`qr zone "${z.id}" is ${(z.box[2] * 100).toFixed(1)}% of the canvas width and cannot hold a ${MIN_QR_WIDTH * 100}%-wide code plus its quiet zone`);
        }
        if (Math.abs(z.box[2] * canvas.width - z.box[3] * canvas.height) > 1) at(`qr zone "${z.id}" is not square in pixels`);
        if (overlaps(z.box, picture.box)) at(`qr zone "${z.id}" overlaps the picture box`);
        if (!inside(z.box, empty)) at(`qr zone "${z.id}" is outside the empty area`);
        if (safe !== undefined && !inside(z.box, safe)) at(`qr zone "${z.id}" reaches into the placement's unsafe area`);
        for (const other of fz.zones) {
          if (other !== z && other.kind !== 'picture' && overlaps(z.box, other.box)) at(`qr zone "${z.id}" overlaps zone "${other.id}"`);
        }
      }
      if (z.kind === 'logo' && canvas !== undefined) {
        const side = z.box[2];
        if (side < 0.05 || side > 0.25) at(`logo zone "${z.id}" is ${(side * 100).toFixed(1)}% of the canvas width (allowed 5% to 25%)`);
        if (Math.abs(z.box[2] * canvas.width - z.box[3] * canvas.height) > 1) at(`logo zone "${z.id}" is not square in pixels`);
      }
    }
    for (const f of t.required_fields) {
      const v = t.variables.find((x) => x.name === f);
      if (v?.source === 'copy' && !fz.zones.some((z) => z.kind === 'text' && z.var === f)) at(`required copy field "${f}" has no text zone`);
    }
  }
}

// Parses and checks one template record. Throws a readable Error.
export function parseTemplate(raw: unknown): Template {
  const t = templateSchema.parse(raw);
  check(t);
  return t;
}

export interface TemplateSet {
  templates: Record<string, Template>;
  ids: readonly string[];
}

// Loads every *.json in a folder; the file name is the template id.
export function loadTemplateDir(dir: string): TemplateSet {
  const templates: Record<string, Template> = {};
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    let t: Template;
    try {
      t = parseTemplate(JSON.parse(readFileSync(join(dir, file), 'utf8')));
    } catch (err) {
      throw new Error(`templates/${file}: ${err instanceof Error ? err.message : 'unreadable'}`);
    }
    if (basename(file, '.json') !== t.id) throw new Error(`templates/${file}: file name must equal the template id "${t.id}"`);
    templates[t.id] = t;
  }
  const defaults = new Map<string, string>();
  for (const t of Object.values(templates)) {
    if (t.status !== 'active' || !t.default_for_purpose) continue;
    const prior = defaults.get(t.purpose);
    if (prior !== undefined) throw new Error(`templates: "${prior}" and "${t.id}" are both the default for purpose ${t.purpose}`);
    defaults.set(t.purpose, t.id);
  }
  return { templates, ids: Object.keys(templates) };
}

const TEMPLATE_DIR = fileURLToPath(new URL('../../templates/', import.meta.url));
const loaded = loadTemplateDir(TEMPLATE_DIR);

export const TEMPLATES: Readonly<Record<string, Template>> = loaded.templates;

export const activeTemplates = (set: Readonly<Record<string, Template>> = TEMPLATES): Template[] =>
  Object.values(set).filter((t) => t.status === 'active');

// The template used when a job names none: the legacy full-bleed band layout
// that the poster page drew before templates (stage 2b versions carry no
// template id).
export const LEGACY_TEMPLATE_ID = 'full-bleed-bottom-band';
if (TEMPLATES[LEGACY_TEMPLATE_ID] === undefined) throw new Error(`templates: "${LEGACY_TEMPLATE_ID}" is missing`);

export const isActiveTemplateId = (id: string): boolean => TEMPLATES[id]?.status === 'active';

export function getTemplate(id: string | undefined): Template | undefined {
  return id === undefined ? undefined : TEMPLATES[id];
}

// The default template for a purpose: the one marked for it, else the first
// active one with that purpose (by id), else the legacy template.
export function defaultTemplateFor(purpose: Purpose, set: Readonly<Record<string, Template>> = TEMPLATES): Template {
  const active = activeTemplates(set).filter((t) => t.purpose === purpose).sort((a, b) => a.id.localeCompare(b.id));
  const found = active.find((t) => t.default_for_purpose) ?? active[0];
  return found ?? set[LEGACY_TEMPLATE_ID] ?? Object.values(set)[0] ?? failNoTemplates();
}

function failNoTemplates(): never {
  throw new Error('templates: no template is loaded');
}

export interface JobLayoutInput {
  template?: string | undefined;
  format?: string | undefined;
  previous?: { template?: string | undefined; format: string } | undefined;
}

export interface JobLayout {
  template: Template;
  formatId: string;
  // The member picked another template or format than the previous version
  // used: the picture is drawn again, not cropped.
  switched: boolean;
}

// One resolution shared by the service (key check) and the job (picture
// call): a revision inherits the previous version's template and format.
export function resolveJobLayout(request: JobLayoutInput, defaultFormatId: string): JobLayout {
  const prior = request.previous === undefined ? undefined : (getTemplate(request.previous.template ?? LEGACY_TEMPLATE_ID) ?? getTemplate(LEGACY_TEMPLATE_ID));
  const template = getTemplate(request.template) ?? prior ?? defaultTemplateFor('conversion');
  const formatId = request.format ?? request.previous?.format ?? defaultFormatId;
  const switched = request.previous !== undefined && (template.id !== prior?.id || formatId !== request.previous.format);
  return { template, formatId, switched };
}

// What GET /v1/config lists for the picker: one entry per active template
// with a schematic of its first format's zones for the thumbnail.
export function pickerView(t: Template): Record<string, unknown> {
  const formatIds = Object.keys(t.formats);
  const firstId = t.formats['ig-4x5'] === undefined ? formatIds[0] : 'ig-4x5';
  const first = firstId === undefined ? undefined : t.formats[firstId];
  const thumb =
    first === undefined || firstId === undefined
      ? undefined
      : {
          format: firstId,
          canvas: FORMATS[firstId]?.canvas,
          zones: first.zones.map((z) => ({ kind: z.kind, box: z.box })),
          backings: Object.values(first.backings).map((b) => ({ box: b.box, opacity: b.opacity })),
        };
  return {
    id: t.id,
    name: t.name,
    category: t.category,
    purpose: t.purpose,
    version: t.version,
    formats: formatIds,
    default_for_purpose: t.default_for_purpose,
    compose_only: t.compose_only,
    required_fields: t.required_fields,
    optional_fields: t.optional_fields,
    ...(thumb === undefined ? {} : { thumb }),
  };
}
