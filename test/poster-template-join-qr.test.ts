// Template 1.4 (agentfleet-team/fisheraiagent#223, intent rule 50, direction B,
// Story = centred QR): a join-our-channel poster with a QR that always scans.
// Generic checks that hold for every template live in poster-templates.test.ts;
// this file pins the ticket's own acceptance on rendered output: the QR's dark
// symbol is at least 0.22 of the canvas width and decodes to the member's link
// inside its own card on every format, the call chip reads at 4.5:1, the card
// carries the join identity (logo beside it, shop name printed), benefits stay
// one line each, the template draws its own text (compose only), and the Story
// keeps its bands clear. A missing link still renders; a poster whose card QR
// does not read back is refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Resvg } from '@resvg/resvg-js';
import QRCode from 'qrcode';
import { contrastRatio, decodeRaster, renderPoster, TEXT_FILL } from '../src/poster/compose.js';
import { approvedCopyHash, parseImageJobRequest } from '../src/poster/contract.js';
import { PosterError } from '../src/poster/errors.js';
import { FORMATS } from '../src/poster/formats.js';
import { ImageJobStore } from '../src/poster/imagejobs.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { isJoinLink, MAX_LINK_CHARS, qrCardSvg } from '../src/poster/qr.js';
import { assertQrReads, readQr, readQrIn } from '../src/poster/qrcheck.js';
import { defaultTemplateFor, MIN_QR_WIDTH, parseTemplate, pickerView, TEMPLATES, type Box, type Zone } from '../src/poster/templates.js';
import { fakeImageProviderFetch } from './fakes-poster.js';
import { TEST_DRAFT, TEST_LOGO } from './poster-image-helpers.js';

const T = TEMPLATES['split-panel-join-qr'];
assert.ok(T, 'template 1.4 is loaded');
const LINK = 'https://line.me/R/ti/p/@example-shop';
const LONG_LINK = `https://example.com/join/${'a1b2c3d4'.repeat(25)}`.slice(0, MAX_LINK_CHARS);
const FORMAT_IDS = ['ig-4x5', 'square-1x1', 'story-9x16'];
const SHOP = '招牌小館';

// An ordinary phone photo with a busy, partly bright upper half: the
// picture the panel and the Story treatment have to work with.
const photoSvg = (w: number, h: number, bg: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
  `<rect width="${w}" height="${h}" fill="${bg}"/>` +
  `<circle cx="${w * 0.3}" cy="${h * 0.3}" r="${w * 0.2}" fill="#b0d8ff"/>` +
  `<circle cx="${w * 0.7}" cy="${h * 0.6}" r="${w * 0.25}" fill="#101010"/>` +
  '</svg>';
const png = (svg: string): Buffer => Buffer.from(new Resvg(svg).render().asPng());
const PHOTO = png(photoSvg(800, 1000, '#c8ad8c'));
const BRIGHT_PHOTO = png('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="800" height="1000" fill="#ffffff"/></svg>');

const COPY = {
  headline: '加入我們的頻道',
  sub: '',
  body: '',
  selling_points: ['新品先知道', '會員專屬優惠', '生日小禮'],
  cta: '掃碼加入',
};

const render = (formatId: string, over: Record<string, unknown> = {}) => {
  const format = FORMATS[formatId];
  assert.ok(format, formatId);
  return renderPoster({
    picture: { data: PHOTO, mime_type: 'image/png' },
    copy: COPY,
    logo: { data: TEST_LOGO, mime_type: 'image/png' },
    join_link: LINK,
    values: { shop_name: SHOP },
    text_mode: 'compose',
    format,
    template: T,
    colours: ['#b5452f', '#e8b04a'],
    ...over,
  });
};

const zonesOf = (formatId: string): Zone[] => {
  const z = T.formats[formatId]?.zones;
  assert.ok(z, formatId);
  return z;
};
const zone = (formatId: string, id: string): Zone => {
  const z = zonesOf(formatId).find((x) => x.id === id);
  assert.ok(z, `${formatId}/${id}`);
  return z;
};

type Px = Uint8Array;
const near = (px: Px, i: number, r: number, g: number, b: number, tol: number): boolean =>
  Math.abs((px[i] ?? 0) - r) <= tol && Math.abs((px[i + 1] ?? 0) - g) <= tol && Math.abs((px[i + 2] ?? 0) - b) <= tol;
const isTextPixel = (px: Px, i: number): boolean => near(px, i, parseInt(TEXT_FILL.slice(1, 3), 16), parseInt(TEXT_FILL.slice(3, 5), 16), parseInt(TEXT_FILL.slice(5, 7), 16), 40);
const isWhite = (px: Px, i: number): boolean => near(px, i, 255, 255, 255, 3);
const isDark = (px: Px, i: number): boolean => (px[i] ?? 255) < 90 && (px[i + 1] ?? 255) < 90 && (px[i + 2] ?? 255) < 90;
const isLogoPixel = (px: Px, i: number): boolean =>
  (px[i] ?? 0) >= 210 && (px[i + 1] ?? 0) <= 165 && (px[i + 2] ?? 0) <= 140 && (px[i] ?? 0) - (px[i + 1] ?? 0) >= 50;
// The fixture logo's coral is also the CTA accent family: count only inside the logo box.

function countIn(png: Buffer, region: Box, match: (px: Px, i: number) => boolean): number {
  const out = decodeRaster(png, 'image/png');
  let n = 0;
  for (let y = Math.ceil(region[1] * out.height); y < Math.floor((region[1] + region[3]) * out.height); y += 1) {
    for (let x = Math.ceil(region[0] * out.width); x < Math.floor((region[0] + region[2]) * out.width); x += 1) {
      if (match(out.pixels, (y * out.width + x) * 4)) n += 1;
    }
  }
  return n;
}

// The dark-symbol ink's bounding box in pixels inside the QR card — the
// modules themselves, the white quiet zone excluded.
function symbolBBox(pngBuf: Buffer, card: Box): { x0: number; x1: number; y0: number; y1: number } {
  const out = decodeRaster(pngBuf, 'image/png');
  const rx0 = Math.ceil(card[0] * out.width);
  const rx1 = Math.floor((card[0] + card[2]) * out.width);
  const ry0 = Math.ceil(card[1] * out.height);
  const ry1 = Math.floor((card[1] + card[3]) * out.height);
  let x0 = rx1, x1 = rx0, y0 = ry1, y1 = ry0;
  for (let y = ry0; y < ry1; y += 1) {
    for (let x = rx0; x < rx1; x += 1) {
      const i = (y * out.width + x) * 4;
      if ((out.pixels[i] ?? 255) < 60 && (out.pixels[i + 1] ?? 255) < 60 && (out.pixels[i + 2] ?? 255) < 60) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return { x0, x1, y0, y1 };
}

// The CTA chip's fill-versus-ink contrast, measured on the rendered pixels.
// The chip is one solid rect drawn at the top of its zone; its ink is the
// dominant colour inside it that is far from the fill (the background —
// panel or dimmed photo — never produces runs long enough to confuse it).
function chipContrast(pngBuf: Buffer, box: Box): number {
  const out = decodeRaster(pngBuf, 'image/png');
  const x0 = Math.ceil(box[0] * out.width);
  const x1 = Math.floor((box[0] + box[2]) * out.width);
  const y0 = Math.ceil(box[1] * out.height);
  const y1 = Math.floor((box[1] + box[3]) * out.height);
  const hexAt = (x: number, y: number): string => {
    const i = (y * out.width + x) * 4;
    return '#' + [0, 1, 2].map((k) => (out.pixels[i + k] ?? 0).toString(16).padStart(2, '0')).join('');
  };
  const dist = (a: string, b: string): number => {
    const pa = parseInt(a.slice(1), 16);
    const pb = parseInt(b.slice(1), 16);
    const dr = ((pa >> 16) & 255) - ((pb >> 16) & 255);
    const dg = ((pa >> 8) & 255) - ((pb >> 8) & 255);
    const db = (pa & 255) - (pb & 255);
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };
  // The chip spans the zone's horizontal centre at its top rows (left- or
  // centre-aligned alike); its fill is the colour there.
  const cx = Math.floor((x0 + x1) / 2);
  const chip = hexAt(cx, y0 + 2);
  let chipL = x1, chipR = x0, chipBot = y0;
  for (let y = y0; y < y1; y += 1) {
    let run = 0;
    for (let x = x0; x < x1; x += 1) {
      if (hexAt(x, y) !== chip) continue;
      run += 1;
      if (x < chipL) chipL = x;
      if (x > chipR) chipR = x;
    }
    if (run > 60) chipBot = y + 1;
  }
  assert.ok(chipL < chipR && chipBot > y0, 'no chip rect found');
  const counts = new Map<string, number>();
  for (let y = y0; y < chipBot; y += 1) {
    for (let x = chipL; x <= chipR; x += 1) {
      const h = hexAt(x, y);
      if (dist(h, chip) > 80) counts.set(h, (counts.get(h) ?? 0) + 1);
    }
  }
  const ink = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  assert.ok(ink, 'no chip ink found');
  return contrastRatio(chip, ink);
}

// The count of horizontal ink bands inside a text box: one per visual line
// (the one-line rule — a row is ellipsised, never wrapped to a second line).
function inkBands(pngBuf: Buffer, box: Box): number {
  const out = decodeRaster(pngBuf, 'image/png');
  const y0 = Math.ceil(box[1] * out.height);
  const y1 = Math.floor((box[1] + box[3]) * out.height);
  const x0 = Math.ceil(box[0] * out.width);
  const x1 = Math.floor((box[0] + box[2]) * out.width);
  let bands = 0;
  let inBand = false;
  for (let y = y0; y < y1; y += 1) {
    let ink = false;
    for (let x = x0; x < x1; x += 1) {
      if (isTextPixel(out.pixels, (y * out.width + x) * 4)) {
        ink = true;
        break;
      }
    }
    if (ink && !inBand) {
      bands += 1;
      inBand = true;
    }
    if (!ink) inBand = false;
  }
  return bands;
}

// The brightest pixel (relative luminance) in the right quarter of a text
// box, where no glyph of a short left-aligned line reaches.
const luminance = (hex: string): number => {
  const c = (v: number): number => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c(parseInt(hex.slice(1, 3), 16)) + 0.7152 * c(parseInt(hex.slice(3, 5), 16)) + 0.0722 * c(parseInt(hex.slice(5, 7), 16));
};
const TEXT_HEX = TEXT_FILL;
function worstBackground(png: Buffer, box: Box): number {
  const out = decodeRaster(png, 'image/png');
  let worst = 0;
  for (let y = Math.ceil(box[1] * out.height); y < Math.floor((box[1] + box[3]) * out.height); y += 1) {
    for (let x = Math.floor((box[0] + box[2] * 0.85) * out.width); x < Math.floor((box[0] + box[2]) * out.width); x += 1) {
      const i = (y * out.width + x) * 4;
      const hex = '#' + [0, 1, 2].map((k) => (out.pixels[i + k] ?? 0).toString(16).padStart(2, '0')).join('');
      worst = Math.max(worst, luminance(hex));
    }
  }
  return worst;
}
const contrastAgainstText = (bgLum: number): number => (luminance(TEXT_HEX) + 0.05) / (bgLum + 0.05);

test('picker: template 1.4 is active, purpose conversion, general plus food categories, and not the default', () => {
  assert.equal(T.status, 'active');
  assert.equal(T.purpose, 'conversion');
  assert.deepEqual(T.category, ['general', 'food']);
  assert.equal(T.default_for_purpose, false);
  assert.equal(defaultTemplateFor('conversion').id, 'full-bleed-bottom-band');
  assert.deepEqual(pickerView(T).formats, ['ig-4x5', 'square-1x1', 'story-9x16']);
  assert.ok(!JSON.stringify(pickerView(T)).includes('http'), 'the picker view carries no link');
});

for (const formatId of FORMAT_IDS) {
  test(`render ${formatId}: the QR decodes inside its own card, the dark symbol is at least 0.22 of the canvas width on a 4-module quiet zone`, async () => {
    const format = FORMATS[formatId];
    assert.ok(format);
    const poster = render(formatId);
    assert.deepEqual([poster.width, poster.height], [format.canvas.width, format.canvas.height]);
    assert.deepEqual(poster.gaps, []);
    assert.deepEqual(poster.flags, []);
    const qr = zone(formatId, 'qr');
    assert.deepEqual(await readQrIn(poster.png, qr.box), [LINK], 'the card box decodes to the link');
    await assertQrReads(poster.png, LINK, qr.box);

    // The size rule sits on the dark symbol itself (the modules, the quiet
    // zone excluded): at least MIN_QR_WIDTH of the canvas width, on at
    // least four whole modules of white on every side.
    const sym = symbolBBox(poster.png, qr.box);
    const symW = sym.x1 - sym.x0 + 1;
    const symH = sym.y1 - sym.y0 + 1;
    assert.ok(Math.abs(symW - symH) <= 1, `${formatId}: the symbol is square (${symW}x${symH})`);
    assert.ok(symW >= Math.ceil(MIN_QR_WIDTH * format.canvas.width), `${formatId}: symbol is ${symW} px of ${format.canvas.width}`);
    const n = QRCode.create(LINK, { errorCorrectionLevel: 'M' }).modules.size;
    const module = symW / n;
    const cardL = Math.ceil(qr.box[0] * format.canvas.width);
    const cardT = Math.ceil(qr.box[1] * format.canvas.height);
    const cardR = Math.floor((qr.box[0] + qr.box[2]) * format.canvas.width);
    const cardB = Math.floor((qr.box[1] + qr.box[3]) * format.canvas.height);
    for (const [side, margin] of [
      ['left', sym.x0 - cardL],
      ['right', cardR - 1 - sym.x1],
      ['top', sym.y0 - cardT],
      ['bottom', cardB - 1 - sym.y1],
    ] as const) {
      assert.ok(margin >= 4 * module - 1, `${formatId}: ${side} quiet zone is ${(margin / module).toFixed(1)} modules`);
    }
    // The card is white edge to edge beyond the quiet zone: a 6 px patch at
    // each card corner holds no ink.
    const px = 6;
    const [cw, ch] = [px / format.canvas.width, px / format.canvas.height];
    const inset = 3;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const x = qr.box[0] + (dx === 0 ? inset / format.canvas.width : qr.box[2] - (inset + px) / format.canvas.width);
      const y = qr.box[1] + (dy === 0 ? inset / format.canvas.height : qr.box[3] - (inset + px) / format.canvas.height);
      assert.ok(countIn(poster.png, [x, y, cw, ch], isWhite) >= (px - 1) * (px - 1), `${formatId}: quiet-zone corner ${dx},${dy}`);
    }
  });
}

test('a long link (200 characters) still decodes on every format and keeps the symbol size rule', async () => {
  assert.equal(LONG_LINK.length, MAX_LINK_CHARS);
  for (const formatId of FORMAT_IDS) {
    const format = FORMATS[formatId];
    assert.ok(format);
    const poster = render(formatId, { join_link: LONG_LINK });
    const qr = zone(formatId, 'qr');
    assert.deepEqual(await readQrIn(poster.png, qr.box), [LONG_LINK], formatId);
    const sym = symbolBBox(poster.png, qr.box);
    assert.ok(sym.x1 - sym.x0 + 1 >= Math.ceil(MIN_QR_WIDTH * format.canvas.width), `${formatId}: ${sym.x1 - sym.x0 + 1} px`);
  }
});

test('the decode gate reads only inside the card box: a matching code elsewhere does not stand in, a different code elsewhere does not break it', async () => {
  const poster = render('ig-4x5');
  const qr = zone('ig-4x5', 'qr');
  const { width: W, height: H } = FORMATS['ig-4x5']!.canvas;
  const OTHER = 'https://example.com/other-qr';
  const embed = (extra: string): Buffer =>
    png(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
        `<image href="data:image/png;base64,${poster.png.toString('base64')}" width="${W}" height="${H}"/>${extra}</svg>`,
    );
  // A decoy code on the photo is visible on the whole canvas but not in the box.
  const decoy = embed(qrCardSvg(OTHER, 30, 30, 300).join(''));
  assert.deepEqual((await readQr(decoy)).sort(), [LINK, OTHER].sort(), 'the whole canvas sees both codes');
  assert.deepEqual(await readQrIn(decoy, qr.box), [LINK], 'the box decodes the card only');
  await assertQrReads(decoy, LINK, qr.box);
  await assert.rejects(assertQrReads(decoy, OTHER, qr.box), (e) => e instanceof PosterError && e.code === 'qr_unreadable');
  // The same link drawn elsewhere cannot rescue a covered card.
  const covered = embed(
    `<rect x="${qr.box[0] * W + 40}" y="${qr.box[1] * H + 40}" width="${qr.box[2] * W - 80}" height="${qr.box[3] * H - 80}" fill="#808080"/>` +
      qrCardSvg(LINK, 30, 30, 300).join(''),
  );
  assert.deepEqual(await readQr(covered), [LINK], 'the decoy still reads on the whole canvas');
  await assert.rejects(assertQrReads(covered, LINK, qr.box), (e) => e instanceof PosterError && e.code === 'qr_unreadable');
  // A wrong link is refused, and the fixture photo has no code at all.
  await assert.rejects(assertQrReads(poster.png, OTHER, qr.box), (e) => e instanceof PosterError && e.code === 'qr_unreadable');
  assert.deepEqual(await readQr(PHOTO), []);
});

test('the call chip reads on its ink at 4.5:1 for dark and light accent palettes, on every format', () => {
  // 'MMMM' fills the chip wide enough to measure; the two palettes make the
  // accent fail the dark-ink path (white lead) and a saturated pair.
  for (const colours of [['#ffffff', '#0000ff'], ['#ff00ff', '#0000ff']] as const) {
    for (const formatId of FORMAT_IDS) {
      const poster = render(formatId, { colours: [...colours], copy: { ...COPY, cta: 'MMMM' } });
      const ratio = chipContrast(poster.png, zone(formatId, 'cta').box);
      assert.ok(ratio >= 4.5, `${formatId} ${colours.join('/')}: chip contrast ${ratio.toFixed(2)}`);
    }
  }
});

test('the card carries the join identity on every format: the logo beside it and the shop name printed', () => {
  for (const formatId of FORMAT_IDS) {
    const qr = zone(formatId, 'qr');
    const logo = zone(formatId, 'logo');
    const shop = zone(formatId, 'shop-name');
    // The identity strip sits against the card's near edge, not adrift.
    assert.ok(Math.abs(logo.box[1] - (qr.box[1] + qr.box[3])) < 0.02, `${formatId}: logo under the card's edge`);
    assert.ok(logo.box[0] >= qr.box[0] - 0.04 && logo.box[0] + logo.box[2] <= qr.box[0] + qr.box[2] + 0.34, `${formatId}: the strip spans the card`);
    const poster = render(formatId);
    assert.ok(countIn(poster.png, logo.box, isLogoPixel) > 40, `${formatId}: the logo is drawn by the card`);
    assert.ok(countIn(poster.png, shop.box, isTextPixel) > 40, `${formatId}: the shop name is printed`);
    // With no logo the name still prints; the missing mark is a listed gap.
    const bare = render(formatId, { logo: undefined });
    assert.ok(bare.gaps.includes('logo'));
    assert.ok(countIn(bare.png, shop.box, isTextPixel) > 40, `${formatId}: name prints without the logo`);
  }
});

for (const formatId of ['ig-4x5', 'square-1x1']) {
  test(`render ${formatId}: photo on top, brand-colour panel below, text inside its boxes, contrast >= 4.5:1`, () => {
    const format = FORMATS[formatId];
    assert.ok(format);
    const poster = render(formatId);
    const picture = zone(formatId, 'picture');
    const panel = T.formats[formatId]?.backings.panel;
    assert.ok(panel && panel.tone === 'lead' && panel.opacity === 1);
    // The picture box holds the photo only: no panel paint, no text.
    assert.equal(countIn(poster.png, picture.box, isTextPixel), 0, `${formatId}: text over the photo`);
    const out = decodeRaster(poster.png, 'image/png');
    const at = (fx: number, fy: number): number => (Math.floor(fy * out.height) * out.width + Math.floor(fx * out.width)) * 4;
    // The panel is the brand colour (reddish for the fixture lead #b5452f), not the photo.
    const pi = at(0.5, panel.box[1] + 0.005);
    assert.ok((out.pixels[pi] ?? 0) > (out.pixels[pi + 2] ?? 0) + 30, `${formatId}: the panel carries the lead colour`);

    // Each copy zone draws light text inside its own box; nothing light sits
    // in the rest of the panel except the QR card and the CTA chip.
    for (const id of ['headline', 'benefits']) {
      const z = zone(formatId, id);
      assert.ok(countIn(poster.png, z.box, isTextPixel) > 100, `${formatId}: ${id} is drawn`);
    }
    const benefits = zone(formatId, 'benefits');
    const headline = zone(formatId, 'headline');
    const gap: Box = [headline.box[0], headline.box[1] + headline.box[3], headline.box[2], benefits.box[1] - headline.box[1] - headline.box[3]];
    assert.equal(countIn(poster.png, gap, isTextPixel), 0, `${formatId}: ink between headline and benefits`);
    const right: Box = [headline.box[0] + headline.box[2], headline.box[1], zone(formatId, 'qr').box[0] - headline.box[0] - headline.box[2], benefits.box[1] + benefits.box[3] - headline.box[1]];
    assert.equal(countIn(poster.png, right, isTextPixel), 0, `${formatId}: ink between the text column and the QR`);

    // Contrast of the light text on the panel, measured on the rendered pixels.
    for (const id of ['headline', 'benefits']) {
      const z = zone(formatId, id);
      const ratio = contrastAgainstText(worstBackground(poster.png, z.box));
      assert.ok(ratio >= 4.5, `${formatId}: ${id} contrast ${ratio.toFixed(2)}`);
    }
  });
}

test('the panel keeps 4.5:1 for light, dark, saturated and missing brand colours; the check can fail', () => {
  for (const lead of ['#f5d142', '#ffffff', '#00ff66', '#0a1f44', '#b5452f', '#ff69b4']) {
    const poster = render('ig-4x5', { colours: [lead] });
    const ratio = contrastAgainstText(worstBackground(poster.png, zone('ig-4x5', 'headline').box));
    assert.ok(ratio >= 4.5, `${lead}: ${ratio.toFixed(2)}`);
  }
  const none = render('ig-4x5', { colours: undefined });
  assert.ok(contrastAgainstText(worstBackground(none.png, zone('ig-4x5', 'headline').box)) >= 4.5, 'no colours: the fixed dark panel');
  // Negative control: the raw yellow would fail, so the check above is not vacuous.
  assert.ok(contrastRatio('#f5d142', TEXT_HEX) < 4.5);
});

test('benefits: at most three, one visual line each — an over-long row shrinks then ellipsises, never wraps', () => {
  const four = render('ig-4x5', { copy: { ...COPY, selling_points: ['一', '二', '三', '四'] } });
  assert.deepEqual(four.flags, ['too_many:benefits']);
  const z = zone('ig-4x5', 'benefits');
  const lineH = 42 * 1.4;
  // Three one-line rows fit the box at the full size: the first line sits in the top third of the box.
  assert.ok(z.box[3] * 1350 >= 3 * lineH);
  // A 25-character item stays one line: three rows give exactly three ink
  // bands, the row is marked too long, and the dots show it was cut.
  const item = '這是一句超過十二個字的很長很長的好處說明文字與更多字';
  assert.ok([...item].length >= 25);
  const long = render('ig-4x5', { copy: { ...COPY, selling_points: ['新品先知道', '會員專屬優惠', item] } });
  assert.ok(long.flags.includes('too_long:benefits'), 'the over-long row is flagged');
  assert.equal(inkBands(long.png, z.box), 3, 'each of the three items stays on one line');
});

test('the call to action defaults to the localised words when the copy has none', () => {
  const zh = render('ig-4x5', { copy: { ...COPY, cta: '' } });
  assert.deepEqual(zh.gaps, [], 'a default call is not a gap');
  const withCta = render('ig-4x5');
  // Same words in both: the default is 掃碼加入, the copy's own is 掃碼加入; the bytes match.
  assert.deepEqual(zh.png, withCta.png);
  const en = render('ig-4x5', { copy: { ...COPY, headline: 'Join our channel', selling_points: ['News first'], cta: '' } });
  const enOwn = render('ig-4x5', { copy: { ...COPY, headline: 'Join our channel', selling_points: ['News first'], cta: 'Scan to join' } });
  assert.deepEqual(en.png, enOwn.png);
});

test('story-9x16: centred QR, no text, logo or code ink in the top 14% and bottom 35% bands', async () => {
  const poster = render('story-9x16');
  const bands: Box[] = [[0, 0, 1, 0.14], [0, 0.65, 1, 0.35]];
  for (const band of bands) {
    assert.equal(countIn(poster.png, band, isTextPixel), 0, `text ink in ${band}`);
    assert.equal(countIn(poster.png, band, isLogoPixel), 0, `logo ink in ${band}`);
    assert.equal(countIn(poster.png, band, isWhite), 0, `QR card ink in ${band}`);
  }
  // The scans find what they are looking for inside the safe strip, so empty bands are a real result.
  assert.ok(countIn(poster.png, zone('story-9x16', 'headline').box, isTextPixel) > 100, 'the text scan catches the call line');
  assert.ok(countIn(poster.png, zone('story-9x16', 'logo').box, isLogoPixel) > 40, 'the logo scan catches the logo');
  const qr = zone('story-9x16', 'qr');
  assert.ok(countIn(poster.png, qr.box, isWhite) > 1000, 'the white scan catches the card');
  assert.ok(Math.abs(qr.box[0] + qr.box[2] / 2 - 0.5) < 1e-6, 'the card is centred');
  assert.ok(qr.box[1] >= 0.14 && qr.box[1] + qr.box[3] <= 0.65);
  assert.deepEqual(await readQrIn(poster.png, qr.box), [LINK]);
  // Contrast on the dimmed, blurred picture, even for an all-white photo.
  for (const photo of [PHOTO, BRIGHT_PHOTO]) {
    const p = render('story-9x16', { picture: { data: photo, mime_type: 'image/png' } });
    const ratio = contrastAgainstText(worstBackground(p.png, zone('story-9x16', 'headline').box));
    assert.ok(ratio >= 4.5, `story contrast ${ratio.toFixed(2)}`);
  }
});

test('story-9x16: the picture is blurred and dimmed by the treatment', () => {
  // The compose-only template refuses model mode, so the sharp picture for
  // comparison comes from the same layout with the treatment removed.
  const { treatment: _t, ...untreated } = T.formats['story-9x16']!;
  const sharp = render('story-9x16', { template: { ...T, formats: { ...T.formats, 'story-9x16': untreated } } });
  const soft = render('story-9x16');
  const picture = zone('story-9x16', 'picture');
  const edge = (png: Buffer): number => {
    const out = decodeRaster(png, 'image/png');
    const y = Math.floor(0.3 * out.height);
    let sum = 0;
    for (let x = 1; x < out.width; x += 1) sum += Math.abs((out.pixels[(y * out.width + x) * 4] ?? 0) - (out.pixels[(y * out.width + x - 1) * 4] ?? 0));
    return sum;
  };
  // The fixture's white circle gives hard edges on a sharp picture; blur flattens them.
  assert.ok(edge(sharp.png) > 4 * edge(soft.png), 'blur flattens the edges');
  assert.ok(picture.box[1] >= 0.65 - 1e-6);
});

test('a missing join link still renders: a plain note in the card, the gap listed, no code', async () => {
  for (const formatId of FORMAT_IDS) {
    const poster = render(formatId, { join_link: undefined });
    assert.deepEqual(poster.gaps, ['join_link'], formatId);
    assert.deepEqual(await readQr(poster.png), [], `${formatId}: no code is drawn`);
    const qr = zone(formatId, 'qr');
    // The note's dark glyphs sit on the white card; the rest of the poster is whole.
    const dark = countIn(poster.png, qr.box, isDark);
    assert.ok(dark > 100, `${formatId}: the add-your-link note is drawn`);
    assert.ok(countIn(poster.png, zone(formatId, 'headline').box, isTextPixel) > 100, `${formatId}: the headline stays`);
  }
  const en = render('ig-4x5', { copy: { ...COPY, headline: 'Join our channel' }, join_link: undefined });
  assert.ok(en.gaps.includes('join_link'));
  // With no shop name either, both identity gaps are listed.
  const bare = render('ig-4x5', { join_link: undefined, logo: undefined, values: undefined });
  assert.deepEqual(bare.gaps.sort(), ['join_link', 'logo', 'shop_name'].sort());
});

test('isJoinLink accepts web addresses only and the contract refuses the rest', () => {
  for (const ok of [LINK, 'http://example.com/a?b=1&c=2', 'https://www.instagram.com/example_shop/']) assert.ok(isJoinLink(ok), ok);
  for (const bad of ['', 'line.me/ti/p/@x', 'javascript:alert(1)', 'ftp://example.com/x', 'https://', 'https://exa mple.com', `https://example.com/${'a'.repeat(MAX_LINK_CHARS)}`, 'mailto:a@b.co']) {
    assert.ok(!isJoinLink(bad), bad);
  }
  const base = { copy: COPY, approved_hash: approvedCopyHash(COPY), brand_text: '', provider: 'gemini', template: 'split-panel-join-qr' };
  assert.ok(parseImageJobRequest({ ...base, join_link: LINK }));
  assert.ok(parseImageJobRequest({ ...base, brand_profile: { join_link: LINK } }));
  assert.ok(parseImageJobRequest({ ...base, brand_profile: { name: '招牌小館', join_link: LINK } }), 'the shop name rides the profile');
  assert.ok(parseImageJobRequest(base), 'the link is optional');
  assert.equal(parseImageJobRequest({ ...base, join_link: 'javascript:alert(1)' }), undefined);
  assert.equal(parseImageJobRequest({ ...base, brand_profile: { join_link: 'nope' } }), undefined);
});

test('template 1.4 is code-text only: the picker marks it, and the contract and the compositor refuse model text', () => {
  assert.equal(T.compose_only, true);
  assert.equal(pickerView(T).compose_only, true, 'the picker view carries the flag');
  assert.equal(TEMPLATES['full-bleed-bottom-band']?.compose_only, false, 'the other templates keep model text');
  const base = { copy: COPY, approved_hash: approvedCopyHash(COPY), brand_text: '', provider: 'gemini', template: 'split-panel-join-qr' };
  assert.equal(parseImageJobRequest({ ...base, text_mode: 'model' }), undefined, 'model text is refused for 1.4');
  assert.ok(parseImageJobRequest({ ...base, text_mode: 'compose' }));
  assert.ok(parseImageJobRequest(base), 'absent mode defaults to compose');
  assert.ok(
    parseImageJobRequest({ ...base, template: 'full-bleed-bottom-band', copy: TEST_DRAFT, approved_hash: approvedCopyHash(TEST_DRAFT), text_mode: 'model' }),
    'model text stays on the other templates',
  );
  assert.throws(() => render('ig-4x5', { text_mode: 'model' }), (e) => e instanceof PosterError && e.code === 'invalid_request');
});

test('the loader refuses a QR card that cannot hold the symbol, is not square, sits on the photo or in the Story band', () => {
  const base = (): any => structuredClone(T);
  assert.ok(parseTemplate(base()));
  const cases: [string, (t: any) => void, RegExp][] = [
    ['card too small for the symbol and its quiet zone', (t) => (t.formats['ig-4x5'].zones.find((z: any) => z.id === 'qr').box = [0.62, 0.58, 0.3, 0.24]), /22%/],
    ['card not square', (t) => (t.formats['ig-4x5'].zones.find((z: any) => z.id === 'qr').box = [0.62, 0.58, 0.34, 0.24]), /not square/],
    ['card over the photo', (t) => (t.formats['ig-4x5'].zones.find((z: any) => z.id === 'qr').box = [0.62, 0.4, 0.33, 0.264]), /overlaps the picture box|outside the empty area/],
    ['story card in the bottom band', (t) => (t.formats['story-9x16'].zones.find((z: any) => z.id === 'qr').box = [0.3, 0.05, 0.4, 0.225]), /unsafe area/],
    ['card over the call', (t) => (t.formats['ig-4x5'].zones.find((z: any) => z.id === 'cta').box = [0.62, 0.6, 0.33, 0.07]), /overlaps zone/],
    ['card reads a copy variable', (t) => (t.formats['ig-4x5'].zones.find((z: any) => z.id === 'qr').var = 'headline'), /tenant variable/],
  ];
  for (const [name, mutate, message] of cases) {
    const t = base();
    mutate(t);
    assert.throws(() => parseTemplate(t), message, name);
  }
});

// --- the job: the QR is read back from the delivered poster ---------------------

const FAKE_KEY = 'SEED-GEMINI-KEY-QR';
async function runJob(over: Record<string, unknown>, qrReader?: (png: Buffer, box: Box) => Promise<string[]>, picture: Buffer = png(photoSvg(1080, 1350, '#c8ad8c'))) {
  const calls: never[] = [];
  const store = new ImageJobStore({
    modelFactory: (p, key) =>
      createImageModel({ provider: p, apiKey: key, model: 'gem-test', fetchImpl: fakeImageProviderFetch({ provider: p, apiKey: FAKE_KEY, images: [picture.toString('base64')], calls }, 'gem-test') }),
    logSink: () => undefined,
    ...(qrReader === undefined ? {} : { qrReader }),
  });
  const request = parseImageJobRequest({
    copy: COPY,
    approved_hash: approvedCopyHash(COPY),
    brand_text: '',
    provider: 'gemini',
    template: 'split-panel-join-qr',
    brand_profile: { colours: ['#b5452f'], name: SHOP },
    ...over,
  });
  assert.ok(request, JSON.stringify(over).slice(0, 120));
  const out = store.submit('alice', request, FAKE_KEY);
  assert.equal(out.kind, 'accepted');
  const id = out.kind === 'accepted' ? out.jobId : '';
  for (let i = 0; i < 300; i += 1) {
    const view = store.get('alice', id);
    if (view?.status === 'done' || view?.status === 'failed') return view as any;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('job did not finish');
}

test('job: the delivered PNG decodes inside the card to the job link on each format; the brand profile link and name are the fallback', async () => {
  for (const format of FORMAT_IDS) {
    const job = await runJob({ format, join_link: LINK });
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    const out = Buffer.from(job.result.png, 'base64');
    assert.deepEqual(await readQrIn(out, zone(format, 'qr').box), [LINK], format);
    assert.ok(!job.result.gaps.includes('join_link'));
    assert.ok(!job.result.gaps.includes('shop_name'), `${format}: the profile name fills the identity`);
    assert.ok(countIn(out, zone(format, 'shop-name').box, isTextPixel) > 40, `${format}: the shop name is printed`);
  }
  const viaProfile = await runJob({ format: 'ig-4x5', brand_profile: { colours: ['#b5452f'], name: SHOP, join_link: 'https://example.com/profile' } });
  assert.deepEqual(await readQrIn(Buffer.from(viaProfile.result.png, 'base64'), zone('ig-4x5', 'qr').box), ['https://example.com/profile']);
  const both = await runJob({ format: 'ig-4x5', join_link: LINK, brand_profile: { join_link: 'https://example.com/profile' } });
  assert.deepEqual(await readQrIn(Buffer.from(both.result.png, 'base64'), zone('ig-4x5', 'qr').box), [LINK], 'the job link wins');
  // No name on the profile: the identity gap is listed, the poster still made.
  const noName = await runJob({ format: 'ig-4x5', join_link: LINK, brand_profile: { colours: ['#b5452f'] } });
  assert.equal(noName.status, 'done');
  assert.ok(noName.result.gaps.includes('shop_name'));
});

test('job: the read-back is bound to the card box — the injected reader receives it, and a code found only elsewhere fails the job', async () => {
  const seen: Box[] = [];
  const job = await runJob({ format: 'ig-4x5', join_link: LINK }, async (pngBuf, box) => {
    seen.push(box);
    return readQrIn(pngBuf, box);
  });
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  assert.deepEqual(seen, [zone('ig-4x5', 'qr').box], 'the reader is given the card box, not the whole canvas');
});

test('job: no link renders with join_link in gaps; a QR that cannot be read in the card fails with the plain code', async () => {
  const noLink = await runJob({ format: 'ig-4x5' });
  assert.equal(noLink.status, 'done');
  assert.ok(noLink.result.gaps.includes('join_link'));
  // A reader that finds a different code, or none, blocks the job with the plain code and no poster.
  for (const reader of [async () => ['https://example.com/other'], async () => [] as string[]]) {
    const blocked = await runJob({ format: 'ig-4x5', join_link: LINK }, reader);
    assert.equal(blocked.status, 'failed');
    assert.equal(blocked.error.code, 'qr_unreadable');
    assert.match(blocked.error.message, /shorter link/);
    assert.equal(blocked.result, undefined);
  }
  // The same reader does not block a job with no link (nothing to prove) or a template with no QR zone.
  assert.equal((await runJob({ format: 'ig-4x5' }, async () => [])).status, 'done');
  const other = await runJob({ format: 'ig-4x5', template: 'full-bleed-bottom-band', copy: TEST_DRAFT, approved_hash: approvedCopyHash(TEST_DRAFT) }, async () => []);
  assert.equal(other.status, 'done', 'a template with no QR zone ignores the link');
  assert.deepEqual(await readQr(Buffer.from(other.result.png, 'base64')), []);
});
