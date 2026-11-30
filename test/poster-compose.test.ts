import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Resvg } from '@resvg/resvg-js';
import { decodeRaster, posterSvg, renderPoster, wrapText } from '../src/poster/compose.js';
import { FORMAT_IDS, FORMATS, getFormat, type PosterFormat } from '../src/poster/formats.js';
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

const channel = (c: number): number => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (r: number, g: number, b: number): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const TEXT_LUM = luminance(0xf5, 0xef, 0xe3);
const contrast = (bg: number): number => (TEXT_LUM + 0.05) / (bg + 0.05);

for (const id of FORMAT_IDS) {
  test(`backing (${id}): pixels behind the text keep WCAG AA large-text contrast on a bright busy picture`, () => {
    const f = fmt(id);
    const input = { picture: { data: BRIGHT, mime_type: 'image/png' as const }, copy: TEST_DRAFT, text_mode: 'compose' as const, format: f };
    const svg = posterSvg(input);
    const flat = /<rect x="0" y="([\d.]+)" width="\d+" height="[\d.]+" fill="#0b1d35" fill-opacity="/.exec(svg);
    assert.ok(flat, 'flat backing rect missing from the layout');
    const flatTop = Math.ceil(Number(flat[1]));
    const out = decodeRaster(renderPoster(input).png, 'image/png');
    assert.equal(out.width, f.canvas.width);
    // The side margin holds no glyphs: every pixel there is pure backing.
    let worst = 0;
    for (let y = flatTop; y < out.height; y++) {
      for (let x = 0; x < f.margin - 4; x++) {
        const i = (y * out.width + x) * 4;
        worst = Math.max(worst, luminance(out.pixels[i] ?? 0, out.pixels[i + 1] ?? 0, out.pixels[i + 2] ?? 0));
      }
    }
    assert.ok(contrast(worst) >= 3, `contrast ${contrast(worst).toFixed(2)} below 3:1 (backing luminance ${worst.toFixed(3)})`);
    // The leak check must be able to fail: the same picture without a
    // backing (text_mode model, no text layer) has bright pixels there.
    const bare = decodeRaster(renderPoster({ ...input, text_mode: 'model' }).png, 'image/png');
    let bareWorst = 0;
    for (let y = flatTop; y < bare.height; y++) {
      for (let x = 0; x < f.margin - 4; x++) {
        const i = (y * bare.width + x) * 4;
        bareWorst = Math.max(bareWorst, luminance(bare.pixels[i] ?? 0, bare.pixels[i + 1] ?? 0, bare.pixels[i + 2] ?? 0));
      }
    }
    assert.ok(contrast(bareWorst) < 3, 'the bright fixture is not bright enough to prove the check');
  });
}

test('backing: the text block starts inside the flat layer and the fade sits above it', () => {
  const f = fmt('ig-4x5');
  const svg = posterSvg({ picture: { data: BRIGHT, mime_type: 'image/png' }, copy: TEST_DRAFT, text_mode: 'compose', format: f });
  const fade = /<rect x="0" y="([\d.]+)" width="\d+" height="([\d.]+)" fill="url\(#scrim\)"/.exec(svg);
  const flat = /<rect x="0" y="([\d.]+)" width="\d+" height="[\d.]+" fill="#0b1d35" fill-opacity="([\d.]+)"/.exec(svg);
  const firstText = /<text x="\d+" y="([\d.]+)"/.exec(svg);
  assert.ok(fade && flat && firstText);
  assert.ok(Number(fade[1]) + Number(fade[2]) <= Number(flat[1]) + 0.001);
  assert.ok(Number(flat[1]) < Number(firstText[1]));
  assert.equal(Number(flat[2]), f.backing.opacity);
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

test('logo: the box width equals the layout value and the logo has no frame', () => {
  for (const id of FORMAT_IDS) {
    const f = fmt(id);
    const svg = posterSvg({ picture: { data: BRIGHT, mime_type: 'image/png' }, copy: TEST_DRAFT, logo: { data: TEST_LOGO, mime_type: 'image/png' }, text_mode: 'compose', format: f });
    const logo = /<image href="data:image\/png;base64,[^"]+" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" preserveAspectRatio="xMidYMid meet"/.exec(svg);
    assert.ok(logo, id);
    assert.deepEqual([Number(logo[1]), Number(logo[2]), Number(logo[3]), Number(logo[4])], [f.logo.x, f.logo.y, f.logo.side, f.logo.side]);
    assert.ok(f.logo.side / f.canvas.width >= 0.12 && f.logo.side / f.canvas.width <= 0.15, `${id} logo share`);
  }
  // A layout with another side value changes the box.
  const base = fmt('ig-4x5');
  const wide: PosterFormat = { ...base, logo: { ...base.logo, side: 200 } };
  const svg = posterSvg({ picture: { data: BRIGHT, mime_type: 'image/png' }, copy: TEST_DRAFT, logo: { data: TEST_LOGO, mime_type: 'image/png' }, text_mode: 'compose', format: wide });
  assert.ok(svg.includes('width="200" height="200" preserveAspectRatio="xMidYMid meet"'));
});

test('body: a layout without body renders no body; one with body renders it', () => {
  const base = fmt('ig-4x5');
  const body = '獨一無二的內文句子甲乙丙';
  const copy = { ...TEST_DRAFT, body };
  const text = (f: PosterFormat): string =>
    [...posterSvg({ picture: { data: BRIGHT, mime_type: 'image/png' }, copy, text_mode: 'compose', format: f }).matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join('\n');
  const withBody = text(base);
  const without = text({ ...base, show_body: false });
  assert.ok(withBody.includes(body));
  assert.ok(!without.includes('內文句子'));
  for (const point of copy.selling_points) assert.ok(without.includes(point));
  assert.ok(without.includes(copy.headline) && without.includes(copy.sub) && without.includes(copy.cta));
});

test('formats data: every format has a backing at or above the AA floor and a show_body flag', () => {
  for (const f of Object.values(FORMATS)) {
    assert.ok(f.backing.opacity >= 0.6 && typeof f.show_body === 'boolean', f.id);
  }
});
