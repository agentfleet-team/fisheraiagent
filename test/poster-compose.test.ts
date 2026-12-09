import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { writeSection } from './expert-fixture-helpers.js';
import { EXPERT_GUIDE, loadExpertGuide } from '../src/poster/expertguide.js';
import { BACKING, decodeRaster, posterSvg, renderPoster, TEXT_FILL, wrapText } from '../src/poster/compose.js';
import { getFormat, type PosterFormat } from '../src/poster/formats.js';
import { activeTemplates, LEGACY_TEMPLATE_ID, parseTemplate, TEMPLATES, type Template } from '../src/poster/templates.js';
import { TEST_DRAFT, TEST_LOGO } from './poster-image-helpers.js';

// Image zone T2 (#153): the text sits on a dark backing drawn by code, CJK
// wrapping keeps numbers with their words, the logo box and the body come
// from layout data.

// A bright, busy picture: white with high-contrast yellow and cyan stripes
// and dots, the worst case for light text.
const BRIGHT = Buffer.from(
  new Resvg(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="#ffffff"/>' +
      Array.from({ length: 50 }, (_, i) => `<rect x="${i * 8}" y="0" width="4" height="500" fill="${i % 2 ? '#ffff00' : '#00ffff'}"/>`).join('') +
      Array.from({ length: 40 }, (_, i) => `<circle cx="${(i * 37) % 400}" cy="${(i * 91) % 500}" r="14" fill="#ffffff"/>`).join('') +
      '</svg>',
  )
    .render()
    .asPng(),
);

const fmt = (id: string): PosterFormat => {
  const f = getFormat(id);
  assert.ok(f, id);
  return f;
};
const LEGACY = TEMPLATES[LEGACY_TEMPLATE_ID] as Template;

const channel = (c: number): number => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (r: number, g: number, b: number): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const TEXT_LUM = luminance(parseInt(TEXT_FILL.slice(1, 3), 16), parseInt(TEXT_FILL.slice(3, 5), 16), parseInt(TEXT_FILL.slice(5, 7), 16));
const contrast = (bg: number): number => (TEXT_LUM + 0.05) / (bg + 0.05);

// Worst (brightest) backing pixel in a column of the band's left margin, where
// no glyph is drawn: only the backing shows over the bright picture.
function worstBacking(png: Buffer, t: Template, f: PosterFormat, skipTop: number): number {
  const out = decodeRaster(png, 'image/png');
  const zones = t.formats[f.id];
  assert.ok(zones);
  const band = Object.values(zones.backings)[0];
  assert.ok(band);
  const top = Math.ceil(band.box[1] * f.canvas.height) + skipTop;
  const bottom = Math.floor((band.box[1] + band.box[3]) * f.canvas.height);
  let worst = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = 0; x < 40; x++) {
      const i = (y * out.width + x) * 4;
      worst = Math.max(worst, luminance(out.pixels[i] ?? 0, out.pixels[i + 1] ?? 0, out.pixels[i + 2] ?? 0));
    }
  }
  return worst;
}

const BACKING_NAME = (t: Template, id: string) => `backing (${t.id} ${id}): pixels behind the text keep WCAG AA large-text contrast on a bright busy picture`;
for (const t of activeTemplates()) {
  // A treated format (blurred, dimmed picture, no backing) has its own
  // contrast test in the template's file; here it only pins that it draws no backing.
  for (const id of Object.keys(t.formats).filter((k) => t.formats[k]?.treatment !== undefined)) {
    test(BACKING_NAME(t, id), () => {
      assert.notEqual(t.formats[id]?.treatment, undefined);
      assert.deepEqual(Object.keys(t.formats[id]?.backings ?? {}), [], `${t.id} ${id}: a treated format draws no backing`);
    });
  }
  for (const id of Object.keys(t.formats).filter((k) => t.formats[k]?.treatment === undefined)) {
    test(BACKING_NAME(t, id), () => {
      const f = fmt(id);
      const input = { picture: { data: BRIGHT, mime_type: 'image/png' as const }, copy: TEST_DRAFT, text_mode: 'compose' as const, format: f, template: t };
      // Skip the logo corner and the logo-free margin has no glyphs; the band's own left margin is pure backing.
      const worst = worstBacking(renderPoster(input).png, t, f, 0);
      assert.ok(contrast(worst) >= 3, `contrast ${contrast(worst).toFixed(2)} below 3:1 (backing luminance ${worst.toFixed(3)})`);
      // The leak check must be able to fail: the same picture without a
      // backing has bright pixels there. A code-text-only template (1.4)
      // draws no model layer, so its bare baseline is the same layout with
      // the backings removed rather than the model mode.
      let bareInput: Record<string, unknown> = { ...input, text_mode: 'model' };
      if (t.compose_only) {
        const stripped: any = structuredClone(t);
        stripped.formats[id].backings = {};
        bareInput = { ...input, template: stripped };
      }
      const bare = worstBacking(renderPoster(bareInput).png, t, f, 0);
      assert.ok(contrast(bare) < 3, 'the bright fixture is not bright enough to prove the check');
    });
  }
}

test('backing: a bottom band fades in above its flat layer and the flat layer starts at the box', () => {
  const f = fmt('ig-4x5');
  const svg = posterSvg({ picture: { data: BRIGHT, mime_type: 'image/png' }, copy: TEST_DRAFT, text_mode: 'compose', format: f, template: LEGACY });
  const band = LEGACY.formats['ig-4x5']?.backings.band;
  assert.ok(band);
  const fade = /<rect x="0" y="([\d.]+)" width="\d+" height="([\d.]+)" fill="url\(#scrim-band\)"/.exec(svg);
  const flat = new RegExp(`<rect x="0" y="([\\d.]+)" width="\\d+" height="[\\d.]+" fill="${BACKING}" fill-opacity="([\\d.]+)"`).exec(svg);
  const firstText = /<text x="[\d.]+" y="([\d.]+)"/.exec(svg);
  assert.ok(fade && flat && firstText);
  assert.ok(Number(fade[1]) + Number(fade[2]) <= Number(flat[1]) + 0.001);
  assert.equal(Number(flat[1]), band.box[1] * f.canvas.height);
  assert.ok(Number(flat[1]) < Number(firstText[1]));
  assert.equal(Number(flat[2]), band.opacity);
});

const isNumberOrLatin = (ch: string | undefined): boolean => ch !== undefined && /[A-Za-z0-9]/.test(ch);
const isCjk = (ch: string | undefined): boolean => ch !== undefined && (ch.codePointAt(0) ?? 0) >= 0x1100;

test('wrap: a number followed by CJK does not end a line early', () => {
  const text = '我們提供 14 種肉品，每週新鮮直送到店，另有 3 款套餐與 100% 可退換保證';
  for (let w = 160; w <= 900; w += 7) {
    const lines = wrapText(text, 34, w);
    assert.equal(lines.join('').replace(/ /g, ''), text.replace(/ /g, ''), `text changed at width ${w}`);
    lines.slice(0, -1).forEach((line, i) => {
      const last = line.trimEnd().slice(-1);
      const next = lines[i + 1]?.[0];
      assert.ok(!(isNumberOrLatin(last) && isCjk(next)), `width ${w}: line "${line}" ends before CJK "${lines[i + 1]}"`);
      assert.ok(!'，。、；：！？）」'.includes(next ?? ''), `width ${w}: line starts with punctuation "${lines[i + 1]}"`);
    });
  }
});

test('wrap: "提供 14 種肉品" moves 14 and its noun together when the line is full', () => {
  // At 40 px the box of 180 fits "提供 14 種" (190) only if "14 種" may be cut
  // apart; it does not, so the number goes down with 種 and the rest.
  const lines = wrapText('提供 14 種肉品', 40, 180);
  assert.deepEqual(lines, ['提供', '14 種肉品']);
  // The leak check must be able to fail: a naive break at the last space would give this.
  assert.notDeepEqual(lines, ['提供 14', '種肉品']);
});

test('wrap: an overlong Latin word splits by character instead of overflowing', () => {
  const lines = wrapText('Supercalifragilisticexpialidocious', 30, 200);
  assert.ok(lines.length > 1);
  assert.equal(lines.join(''), 'Supercalifragilisticexpialidocious');
});

test('logo: for every template that declares a logo, the placed box equals the zone data, the logo has no frame and stays out of the product area', () => {
  const declaresLogo = (t: Template): boolean => t.variables.some((v) => v.name === 'logo');
  // A format has a logo zone exactly when its template declares a logo.
  for (const t of activeTemplates()) {
    for (const id of Object.keys(t.formats)) {
      assert.equal(t.formats[id]?.zones.some((z) => z.kind === 'logo'), declaresLogo(t), `${t.id} ${id}: a logo zone exactly when the template declares a logo`);
    }
  }
  const withLogo = activeTemplates().filter(declaresLogo);
  assert.ok(withLogo.length > 0, 'at least one active template declares a logo');
  for (const t of withLogo) {
    for (const id of Object.keys(t.formats)) {
      const f = fmt(id);
      const zone = t.formats[id]?.zones.find((z) => z.kind === 'logo');
      assert.ok(zone, `${t.id} ${id}`);
      const svg = posterSvg({ picture: { data: BRIGHT, mime_type: 'image/png' }, copy: TEST_DRAFT, logo: { data: TEST_LOGO, mime_type: 'image/png' }, text_mode: 'compose', format: f, template: t });
      const logo = /<image href="data:image\/png;base64,[^"]+" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" preserveAspectRatio="xMidYMid meet"/.exec(svg);
      assert.ok(logo, `${t.id} ${id}`);
      const [x, y, w, h] = zone.box;
      // The placed box is one of the template's allowed corners (IM-18):
      // the zone's box mirrored to each corner; absent a list, the box itself.
      const corners = t.formats[id]?.logo_corners;
      const boxes = (corners === undefined ? [undefined] : corners).map((c) =>
        c === undefined ? zone.box : ([c.endsWith('left') ? x : 1 - x - w, c.startsWith('top') ? y : 1 - y - h, w, h] as const),
      );
      const placed = [Number(logo[1]), Number(logo[2]), Number(logo[3]), Number(logo[4])];
      assert.ok(
        boxes.some(
          ([bx, by, bw, bh]) =>
            Math.abs(bx * f.canvas.width - placed[0]) <= 1 &&
            Math.abs(by * f.canvas.height - placed[1]) <= 1 &&
            Math.abs(bw * f.canvas.width - placed[2]) <= 1 &&
            Math.abs(bh * f.canvas.height - placed[3]) <= 1,
        ),
        `${t.id} ${id} logo placed ${placed} is no allowed corner`,
      );
      const [lx, ly, lw, lh] = [placed[0] / f.canvas.width, placed[1] / f.canvas.height, placed[2] / f.canvas.width, placed[3] / f.canvas.height];
      assert.ok(w >= 0.045 && w <= 0.15, `${t.id} ${id} logo share`);
      // The logo box and the product (picture) box share no area.
      for (const pic of t.formats[id]?.zones.filter((z) => z.kind === 'picture') ?? []) {
        const [px, py, pw, ph] = pic.box;
        const apart = lx + lw <= px || px + pw <= lx || ly + lh <= py || py + ph <= ly;
        assert.ok(apart, `${t.id} ${id} logo box overlaps the product box`);
      }
    }
  }
});

test('body: a template without a body zone draws no body; one with a body zone draws it', () => {
  const body = '獨一無二的內文句子甲乙丙';
  const copy = { ...TEST_DRAFT, body };
  const text = (t: Template): string =>
    [...posterSvg({ picture: { data: BRIGHT, mime_type: 'image/png' }, copy, text_mode: 'compose', format: fmt('ig-4x5'), template: t }).matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join('\n');
  const fixture = parseTemplate(withBodyZone(LEGACY));
  assert.ok(text(fixture).includes(body));
  const without = text(LEGACY);
  assert.ok(!without.includes('內文句子'));
  for (const point of copy.selling_points.slice(0, 3)) assert.ok(without.includes(point));
  assert.ok(without.includes(copy.headline) && without.includes(copy.sub) && without.includes(copy.cta));
});

// The legacy template plus a body zone in the band: a data-only change.
function withBodyZone(t: Template): unknown {
  const raw: any = structuredClone(t);
  raw.id = 'fixture-with-body';
  raw.variables.push({ name: 'body', source: 'copy' });
  raw.optional_fields.push('body');
  for (const f of Object.values<any>(raw.formats)) {
    const pts = f.zones.find((z: any) => z.id === 'points');
    pts.box = [pts.box[0], pts.box[1], pts.box[2], pts.box[3] / 2];
    f.zones.push({ ...pts, id: 'body', var: 'body', box: [pts.box[0], pts.box[1] + pts.box[3], pts.box[2], pts.box[3]] });
  }
  return raw;
}

// --- IM-07: the overlay kinds stay a code layer in every text mode ----------

// The legacy template plus exact tenant fields — price, contact, legal — as
// text zones on the band, and a QR image zone. A data-only change.
function withTenantZones(t: Template): unknown {
  const raw: any = structuredClone(t);
  raw.id = 'fixture-with-tenant';
  for (const name of ['price', 'contact', 'legal', 'qr']) {
    raw.variables.push({ name, source: 'tenant' });
    raw.optional_fields.push(name);
  }
  for (const f of Object.values<any>(raw.formats)) {
    const cta = f.zones.find((z: any) => z.id === 'cta');
    const above = (i: number): number[] => [cta.box[0], cta.box[1] - (i + 1) * 0.045, cta.box[2] - 0.12, 0.04];
    f.zones.push(
      { id: 'qr', kind: 'image', var: 'qr', box: [cta.box[0] + cta.box[2] - 0.1, cta.box[1] - 0.05, 0.1, 0.045] },
      { ...cta, id: 'price', var: 'price', style: 'plain', box: above(0) },
      { ...cta, id: 'contact', var: 'contact', style: 'plain', box: above(1) },
      { ...cta, id: 'legal', var: 'legal', style: 'plain', box: above(2) },
    );
  }
  return raw;
}

test('IM-07: tenant-source zones are drawn by code in model mode too, and never reach the prompt', () => {
  const values = { price: 'NT$3,980', contact: '02-2345-6789', legal: '圖片僅供參考' };
  const fixture = parseTemplate(withTenantZones(LEGACY));
  const input = { picture: { data: BRIGHT, mime_type: 'image/png' as const }, copy: TEST_DRAFT, values, format: fmt('ig-4x5'), template: fixture };
  const texts = (svg: string): string => [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join('\n');
  for (const mode of ['compose', 'model'] as const) {
    const svg = posterSvg({ ...input, text_mode: mode });
    for (const v of Object.values(values)) assert.ok(svg.includes(v), `${mode}: ${v} not in the code layer`);
    // The reserved QR image zone is a gap in both modes, never left to the model.
    const { gaps } = renderPoster({ ...input, text_mode: mode });
    assert.ok(gaps.includes('qr'), `${mode}: the QR zone stays a named gap`);
    // Compose mode draws the approved headline by code; model mode leaves it to the model.
    assert.equal(texts(svg).includes(TEST_DRAFT.headline), mode === 'compose', `${mode}: the approved headline in the code layer`);
  }
});

// --- IM-13: one dominant brand colour, one accent ---------------------------

// The legacy template picking a different dominant slot: a data-only change.
function withDominant(t: Template, dominant: string): unknown {
  const raw: any = structuredClone(t);
  raw.id = 'fixture-dominant';
  raw.picture.dominant = dominant;
  return raw;
}

test('IM-13: a three-colour brand yields the selected dominant tint and exactly one accent', () => {
  const colours = ['#336699', '#cc9944', '#44cc99'];
  const input = { picture: { data: BRIGHT, mime_type: 'image/png' as const }, copy: TEST_DRAFT, text_mode: 'compose' as const, format: fmt('ig-4x5'), template: LEGACY, colours };
  const svg = posterSvg(input);
  // The dominant (brand.primary) tints the backing; exactly one accent — the
  // next member colour, lightened — is spent on the CTA chip.
  assert.ok(svg.includes('#1e2934'), 'the backing is the dominant colour dark tint');
  assert.ok(svg.includes('fill="#ce9d4b"'), 'the chip carries the one accent');
  // The third colour is never spent: swapping it changes nothing.
  assert.equal(svg, posterSvg({ ...input, colours: ['#336699', '#cc9944', '#ff0000'] }), 'the one-accent limit');
  // A template naming brand.secondary moves the dominant and the accent slot.
  // The next colour (#336699, lightened to #538cc6) reads at neither 4.5:1
  // against the dark backing nor the light text, so the chip is not spent on
  // it: it falls back to the neutral pair — the backing fill with light ink.
  const svg2 = posterSvg({ ...input, template: parseTemplate(withDominant(LEGACY, 'brand.secondary')) });
  assert.ok(svg2.includes('#362c1c'), 'the secondary-derived backing');
  assert.ok(/rx="[\d.]+" fill="#362c1c"/.test(svg2), 'the unreadable accent falls back to the neutral chip');
  assert.ok(!svg2.includes('fill="#538cc6"'), 'an accent the chip cannot read is not spent');
});

// --- IM-09: the layout teardown's accent rule is the one the template check reads

test('IM-09: the section 2.25 accent rule gates chip zones, and a drift from section 2.29 is refused at load', () => {
  // The loaded rule is what the template check reads: a chip on the CTA passes.
  assert.deepEqual([...EXPERT_GUIDE.layout.accentUses].sort(), [...EXPERT_GUIDE.leadColour.accentVars].sort());
  assert.ok(EXPERT_GUIDE.layout.accentUses.includes('cta'));
  assert.ok(TEMPLATES[LEGACY_TEMPLATE_ID]?.formats['ig-4x5']?.zones.some((z: any) => z.kind === 'text' && z.style === 'chip' && z.var === 'cta'), 'the control: an existing CTA chip');
  // A scratch guide with section 2.25 narrowed to the keyword alone no longer agrees.
  const dir = mkdtempSync(join(tmpdir(), 'expert-guide-'));
  try {
    cpSync(fileURLToPath(new URL('../guides/expert/', import.meta.url)), dir, { recursive: true });
    assert.ok(loadExpertGuide(dir), 'negative control: the unchanged copy loads');
    const body = readFileSync(join(dir, 'section-2-25.md'), 'utf8');
    assert.ok(body.includes('keyword, the button and the offer'));
    writeSection(dir, 'section-2-25.md', body.replace('keyword, the button and the offer', 'keyword'));
    assert.throws(() => loadExpertGuide(dir), /disagree on where the accent is spent/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
