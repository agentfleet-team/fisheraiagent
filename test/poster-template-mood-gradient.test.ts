// Template 1.3 (agentfleet-team/fisheraiagent#216, intent rule 48, direction B):
// a mood one-liner in the lower part of a full-bleed photo over a soft
// bottom-up gradient — readable on ordinary phone photos. Generic checks that
// hold for every template live in poster-templates.test.ts; this file pins the
// ticket's own acceptance: white text inside its box, contrast >= 4.5:1 over
// the gradient, nothing (text or logo) in the Story UI bands, and the picker
// offering the template for purpose social.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Resvg } from '@resvg/resvg-js';
import { decodeRaster, renderPoster, TEXT_FILL } from '../src/poster/compose.js';
import { FORMATS } from '../src/poster/formats.js';
import { defaultTemplateFor, pickerView, TEMPLATES, type Box, type TextZone } from '../src/poster/templates.js';
import { TEST_DRAFT, TEST_LOGO } from './poster-image-helpers.js';

const T = TEMPLATES['full-bleed-mood-gradient'];
assert.ok(T, 'template 1.3 is loaded');

// An ordinary phone photo: warm mid-tones, brighter at the top, nothing like
// the neon fixture the shared backing test uses.
const PHOTO = Buffer.from(
  new Resvg(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500">' +
      '<rect width="400" height="500" fill="#c8ad8c"/>' +
      '<ellipse cx="130" cy="90" rx="120" ry="70" fill="#d9c49c"/>' +
      '<ellipse cx="300" cy="430" rx="160" ry="90" fill="#a8896b"/>' +
      '</svg>',
  )
    .render()
    .asPng(),
);

// The mood line the fixture copy carries: headline only, no other fields.
const MOOD = { ...TEST_DRAFT, headline: '慢慢來，比較快', sub: '', body: '', selling_points: [], cta: '' };
const LONG_MOOD = { ...MOOD, headline: '慢慢來的日子風也很輕很軟' }; // 12 CJK: the spec's longest line

const channel = (c: number): number => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (r: number, g: number, b: number): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const TEXT_RGB = [1, 3, 5].map((k) => parseInt(TEXT_FILL.slice(k, k + 2), 16)) as [number, number, number];
const TEXT_LUM = luminance(...TEXT_RGB);
const contrast = (bg: number): number => (TEXT_LUM + 0.05) / (bg + 0.05);

const render = (formatId: string, over: Record<string, unknown> = {}) => {
  const format = FORMATS[formatId];
  assert.ok(format, formatId);
  return renderPoster({
    picture: { data: PHOTO, mime_type: 'image/png' },
    copy: MOOD,
    logo: { data: TEST_LOGO, mime_type: 'image/png' },
    text_mode: 'compose',
    format,
    template: T,
    ...over,
  });
};

const near = (px: Uint8Array, i: number, r: number, g: number, b: number, tol: number): boolean =>
  Math.abs((px[i] ?? 0) - r) <= tol && Math.abs((px[i + 1] ?? 0) - g) <= tol && Math.abs((px[i + 2] ?? 0) - b) <= tol;
const isTextPixel = (px: Uint8Array, i: number): boolean => near(px, i, ...TEXT_RGB, 40);
// The fixture logo's opaque coral: a saturated red-minus-green gap the warm
// photo tones (r - g <= 32) never reach.
const isLogoPixel = (px: Uint8Array, i: number): boolean =>
  (px[i] ?? 0) >= 210 && (px[i + 1] ?? 0) <= 165 && (px[i + 2] ?? 0) <= 140 && (px[i] ?? 0) - (px[i + 1] ?? 0) >= 50;

// Pixels of a kind in a canvas-fraction region of a rendered poster.
function countIn(png: Buffer, region: Box, match: (px: Uint8Array, i: number) => boolean): number {
  const out = decodeRaster(png, 'image/png');
  let n = 0;
  for (let y = Math.ceil(region[1] * out.height); y < Math.floor((region[1] + region[3]) * out.height); y += 1) {
    for (let x = Math.ceil(region[0] * out.width); x < Math.floor((region[0] + region[2]) * out.width); x += 1) {
      const i = (y * out.width + x) * 4;
      if (match(out.pixels, i)) n += 1;
    }
  }
  return n;
}

// The brightest pixel in the right quarter of a zone's box: pure backing or
// picture, never a glyph (the fixture line is short and left aligned).
function worstBgInBox(png: Buffer, box: Box, W: number, H: number): number {
  const out = decodeRaster(png, 'image/png');
  let worst = 0;
  const x0 = Math.floor((box[0] + box[2] * 0.78) * W);
  const x1 = Math.floor((box[0] + box[2]) * W) - 1;
  for (let y = Math.ceil(box[1] * H); y < Math.floor((box[1] + box[3]) * H); y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const i = (y * out.width + x) * 4;
      worst = Math.max(worst, luminance(out.pixels[i] ?? 0, out.pixels[i + 1] ?? 0, out.pixels[i + 2] ?? 0));
    }
  }
  return worst;
}

const textZone = (formatId: string): TextZone => {
  const z = T.formats[formatId]?.zones.find((x) => x.kind === 'text' && x.id === 'headline');
  assert.ok(z && z.kind === 'text', formatId);
  return z;
};

test('picker: template 1.3 is active, purpose social, general plus food categories, and the social default', () => {
  assert.equal(T.status, 'active');
  assert.equal(T.purpose, 'social');
  assert.deepEqual(T.category, ['general', 'food']);
  assert.equal(defaultTemplateFor('social').id, 'full-bleed-mood-gradient');
  assert.equal(pickerView(T).purpose, 'social');
});

for (const formatId of ['ig-4x5', 'story-9x16', 'square-1x1']) {
  test(`render ${formatId}: one mood line inside its box, white text, contrast >= 4.5:1 over the gradient`, () => {
    const format = FORMATS[formatId];
    assert.ok(format);
    const zone = textZone(formatId);
    const poster = render(formatId);
    assert.deepEqual([poster.width, poster.height], [format.canvas.width, format.canvas.height]);
    assert.deepEqual(poster.gaps, []);
    assert.deepEqual(poster.flags, []);

    // Text is drawn, inside its box, in the light fill; the flat part of the
    // panel below the box carries no glyph.
    const inside = countIn(poster.png, zone.box, isTextPixel);
    assert.ok(inside > 50, `${formatId}: the mood line is drawn (${inside} glyph pixels)`);
    const below: Box = [0, zone.box[1] + zone.box[3], 1, 1 - zone.box[1] - zone.box[3]];
    assert.equal(countIn(poster.png, below, isTextPixel), 0, `${formatId}: glyphs below the text box`);

    // Contrast over the gradient behind the text: >= 4.5:1 on the ordinary
    // photo. The check must be able to fail: the same region without the
    // backing (model text mode draws no backing) stays bright.
    const worst = worstBgInBox(poster.png, zone.box, format.canvas.width, format.canvas.height);
    assert.ok(contrast(worst) >= 4.5, `${formatId}: contrast ${contrast(worst).toFixed(2)} below 4.5:1`);
    const bare = render(formatId, { text_mode: 'model' });
    const bareWorst = worstBgInBox(bare.png, zone.box, format.canvas.width, format.canvas.height);
    assert.ok(contrast(bareWorst) < 4.5, `${formatId}: the fixture is not bright enough to prove the check`);
  });
}

test('story-9x16: no text or logo ink in the top and bottom UI bands', () => {
  const format = FORMATS['story-9x16'];
  assert.ok(format);
  const poster = render('story-9x16');
  for (const band of [[0, 0, 1, 0.14], [0, 0.65, 1, 0.35]] as const) {
    assert.equal(countIn(poster.png, band, isTextPixel), 0, `text ink in UI band ${band}`);
    assert.equal(countIn(poster.png, band, isLogoPixel), 0, `logo ink in UI band ${band}`);
  }
  // The leak check must be able to fail: the same scans find the mood line in
  // its zone and the logo in its box, so an empty band is a real result.
  assert.ok(countIn(poster.png, textZone('story-9x16').box, isTextPixel) > 50, 'the text scan catches the mood line');
  const logoZone = T.formats['story-9x16']?.zones.find((z) => z.kind === 'logo');
  assert.ok(logoZone);
  assert.ok(countIn(poster.png, logoZone.box, isLogoPixel) > 50, 'the logo scan catches the logo');
});

test('the spec\'s longest line (12 CJK characters) fits two lines without a flag', () => {
  for (const formatId of ['ig-4x5', 'square-1x1']) {
    const poster = render(formatId, { copy: LONG_MOOD });
    assert.deepEqual(poster.flags.filter((f) => f.startsWith('cut:') || f.startsWith('too_long:')), [], formatId);
  }
});
