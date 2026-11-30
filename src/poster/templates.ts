import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { FORMATS, SLUG } from './formats.js';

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
const fraction = z.number().min(0).max(1);
const boxSchema = z
  .tuple([fraction, fraction, fraction, fraction])
  .refine(([x, y, w, h]) => w > 0 && h > 0 && x + w <= 1 + EPS && y + h <= 1 + EPS, { message: 'box leaves the canvas' });
export type Box = z.infer<typeof boxSchema>;

const zoneId = z.string().regex(SLUG).max(40);
const varName = z.string().regex(/^[a-z][a-z0-9_]*$/).max(40);

const textZoneSchema = z
  .object({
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
    // The named backing of the format this text sits on, or null.
    backing: z.string().regex(SLUG).max(40).nullable().default(null),
  })
  .strict();

const pictureZoneSchema = z.object({ id: zoneId, kind: z.literal('picture'), box: boxSchema }).strict();
const logoZoneSchema = z.object({ id: zoneId, kind: z.literal('logo'), box: boxSchema, var: varName }).strict();
const imageZoneSchema = z.object({ id: zoneId, kind: z.literal('image'), box: boxSchema, var: varName }).strict();

const zoneSchema = z.discriminatedUnion('kind', [pictureZoneSchema, logoZoneSchema, imageZoneSchema, textZoneSchema]);
export type Zone = z.infer<typeof zoneSchema>;
export type TextZone = z.infer<typeof textZoneSchema>;

// The dark panel code draws behind text (lesson 7). `opacity` keeps light
// text at WCAG AA large-text contrast (3:1) on a white picture. `feather` is
// the fraction of the canvas height over which the panel fades out on the
// edge that does not touch the canvas edge.
const backingSchema = z
  .object({ box: boxSchema, opacity: z.number().min(0.6).max(1), feather: z.number().min(0).max(0.2) })
  .strict();
export type Backing = z.infer<typeof backingSchema>;

const formatZonesSchema = z
  .object({
    zones: z.array(zoneSchema).min(1).max(24),
    backings: z.record(z.string().regex(SLUG).max(40), backingSchema).default({}),
  })
  .strict();
export type FormatZones = z.infer<typeof formatZonesSchema>;

const variableSchema = z
  .object({
    name: varName,
    // copy: a field of the approved copy; tenant: member data (the logo, or
    // a value the member supplies).
    source: z.enum(['copy', 'tenant']),
    // Rows: the variable is a list; at most `max` rows are drawn.
    repeat: z.object({ max: z.number().int().min(1).max(12) }).strict().optional(),
  })
  .strict();

const pictureSchema = z
  .object({
    // The subject in role words, from the brief or the brand profile. Never a
    // sample product name.
    subject: z.string().min(1).max(300),
    // Share of the frame height the subject spans.
    frame_share: z.number().gt(0).lte(1),
    // Where in the frame the subject sits.
    position: z.enum(['upper', 'lower']),
    // The part of the frame left empty for type, and how much of it.
    empty_area: z.object({ position: z.enum(['upper', 'lower']), share: z.number().gt(0).lt(1) }).strict(),
    light: z.string().min(1).max(300).optional(),
    text_in_picture: z.literal(false),
  })
  .strict();
export type TemplatePicture = z.infer<typeof pictureSchema>;

const localName = z.object({ 'zh-TW': z.string().min(1).max(60), en: z.string().min(1).max(80) }).strict();

const templateSchema = z
  .object({
    id: z.string().regex(SLUG).max(60),
    name: localName,
    category: z.string().regex(SLUG).max(40),
    purpose: purposeSchema,
    version: z.number().int().min(1),
    status: z.enum(['draft', 'active', 'retired']),
    // The template the picker preselects for its purpose (at most one per
    // purpose among active templates).
    default_for_purpose: z.boolean().default(false),
    formats: z.record(z.string().regex(SLUG).max(40), formatZonesSchema),
    variables: z.array(variableSchema).min(1).max(24),
    picture: pictureSchema,
    required_fields: z.array(varName).max(24),
    optional_fields: z.array(varName).max(24),
    // Hints for the copy engine: what the copy must carry and what it omits.
    copy_shape: z
      .object({ include: z.array(z.string().min(1).max(40)).max(12), omit: z.array(z.string().min(1).max(40)).max(12), note: z.string().max(300).optional() })
      .strict(),
  })
  .strict();

export type Template = z.infer<typeof templateSchema>;

const overlaps = (a: Box, b: Box): boolean =>
  a[0] < b[0] + b[2] - EPS && b[0] < a[0] + a[2] - EPS && a[1] < b[1] + b[3] - EPS && b[1] < a[1] + a[3] - EPS;
const inside = (inner: Box, outer: Box): boolean =>
  inner[0] >= outer[0] - EPS &&
  inner[1] >= outer[1] - EPS &&
  inner[0] + inner[2] <= outer[0] + outer[2] + EPS &&
  inner[1] + inner[3] <= outer[1] + outer[3] + EPS;

// The region of the frame the template leaves empty for type.
const emptyRegion = (t: Template): Box =>
  t.picture.empty_area.position === 'upper'
    ? [0, 0, 1, t.picture.empty_area.share]
    : [0, 1 - t.picture.empty_area.share, 1, t.picture.empty_area.share];

// The rectangle a backing paints: its box plus the fade beyond the edge that
// does not touch the canvas edge.
export function backingPaint(b: Backing): Box {
  const [x, y, w, h] = b.box;
  if (b.feather === 0) return [x, y, w, h];
  if (Math.abs(y + h - 1) < EPS) return [x, Math.max(0, y - b.feather), w, h + Math.min(y, b.feather)];
  return [x, y, w, Math.min(1 - y, h + b.feather)];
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
  if (t.picture.position === t.picture.empty_area.position) fail('picture.position and picture.empty_area.position must differ');
  if (t.status === 'active' && Object.keys(t.formats).length === 0) fail('an active template needs at least one format');
  const empty = emptyRegion(t);
  for (const [formatId, fz] of Object.entries(t.formats)) {
    const at = (msg: string): never => fail(`format "${formatId}": ${msg}`);
    if (FORMATS[formatId] === undefined) at('unknown format');
    const ids = new Set<string>();
    for (const z of fz.zones) {
      if (ids.has(z.id)) at(`zone "${z.id}" is declared twice`);
      ids.add(z.id);
    }
    const pictures = fz.zones.filter((z) => z.kind === 'picture');
    const picture = pictures[0];
    if (pictures.length !== 1 || picture === undefined) return at('needs exactly one picture zone (the product area)');
    if (overlaps(picture.box, empty)) at('the picture box overlaps the empty area');
    if (t.picture.frame_share > picture.box[3] + EPS) at('picture.frame_share is taller than the picture box');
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
        if (overlaps(z.box, picture.box)) at(`text zone "${z.id}" overlaps the picture box`);
        if (!inside(z.box, empty)) at(`text zone "${z.id}" is outside the empty area`);
        if (z.backing === null) {
          // Text on the bare picture is allowed only if nothing declares a backing at all.
          if (Object.keys(fz.backings).length > 0) at(`text zone "${z.id}" names no backing`);
        } else {
          const b = fz.backings[z.backing];
          if (b === undefined) at(`text zone "${z.id}" names unknown backing "${z.backing}"`);
          else if (!inside(z.box, b.box)) at(`text zone "${z.id}" is not inside backing "${z.backing}"`);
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
    required_fields: t.required_fields,
    optional_fields: t.optional_fields,
    ...(thumb === undefined ? {} : { thumb }),
  };
}
