import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg, type ResvgRenderOptions } from '@resvg/resvg-js';
import type { CopyDraft, ImageMime, TextMode } from './contract.js';
import { PosterError } from './errors.js';

// The compose node: one SVG layout rendered to PNG by resvg — the renderer
// runs in the Linux ARM64 container through the @resvg/resvg-js prebuilt
// binary. The picture fills the canvas, the logo is placed by code with its
// alpha kept and no frame, and the text is drawn from the bundled OFL Noto
// Sans TC static instances (layout defaults from X1 #128: logo top-left,
// text over the lower part of the poster). The font files are static
// instances of the variable font because resvg does not apply a variable
// font's weight axis.

const FONT_DIR = fileURLToPath(new URL('../../fonts/', import.meta.url));
export const FONT_FILES = [join(FONT_DIR, 'noto-sans-tc-regular.ttf'), join(FONT_DIR, 'noto-sans-tc-bold.ttf')];

const RESVG_FONT: NonNullable<ResvgRenderOptions['font']> = {
  fontFiles: FONT_FILES,
  loadSystemFonts: false,
  defaultFontFamily: 'Noto Sans TC',
};

export interface Raster {
  width: number;
  height: number;
  pixels: Uint8Array;
}

// Decode a raster through resvg: the image at its natural size inside a
// matching viewport gives back its RGBA pixels. The layout uses it for the
// picture's dimensions check; tests use it to inspect the composed PNG.
export function decodeRaster(data: Buffer, mime: ImageMime): Raster {
  const dims = imageDims(data);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${dims.width}" height="${dims.height}">` +
    `<image href="data:${mime};base64,${data.toString('base64')}" x="0" y="0" width="${dims.width}" height="${dims.height}"/>` +
    '</svg>';
  const rendered = new Resvg(svg).render();
  return { width: rendered.width, height: rendered.height, pixels: rendered.pixels };
}

// Image dimensions from the container headers (PNG IHDR, JPEG SOF, WebP
// VP8/VP8L/VP8X). Throws PosterError('compose_failed') on unreadable bytes.
export function imageDims(data: Buffer): { width: number; height: number } {
  const fail = (): never => {
    throw new PosterError('compose_failed');
  };
  if (data.length >= 24 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
    let p = 2;
    while (p + 9 < data.length) {
      if (data[p] !== 0xff) {
        p += 1;
        continue;
      }
      const marker = data[p + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        p += 2;
        continue;
      }
      const len = data.readUInt16BE(p + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: data.readUInt16BE(p + 5), width: data.readUInt16BE(p + 7) };
      }
      p += 2 + len;
    }
    return fail();
  }
  if (data.length >= 30 && data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') {
    const fourcc = data.subarray(12, 16).toString('ascii');
    if (fourcc === 'VP8X') return { width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1 };
    if (fourcc === 'VP8 ') return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
    if (fourcc === 'VP8L') {
      const bits = data.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  return fail();
}

// --- text layout -------------------------------------------------------------

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Approximate advance width: CJK and fullwidth codepoints take ~1em, a space
// ~0.3em, other Latin ~0.55em of Noto Sans TC. Overestimates are safe — they
// wrap earlier, never overflow the box.
const charWidth = (ch: string, size: number): number => {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp >= 0x1100) return size;
  if (ch === ' ') return size * 0.32;
  return size * 0.55;
};

const textWidth = (text: string, size: number): number => {
  let w = 0;
  for (const ch of text) w += charWidth(ch, size);
  return w;
};

// Greedy wrap at maxWidth, preferring a break at the last space; CJK text
// breaks anywhere (X1's draw_text_block wrapped per character).
export function wrapText(text: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    let lastSpace = -1;
    for (const ch of paragraph) {
      const cand = line + ch;
      if (line !== '' && textWidth(cand, size) > maxWidth) {
        if (lastSpace > 0) {
          lines.push(line.slice(0, lastSpace));
          line = line.slice(lastSpace + 1) + ch;
        } else {
          lines.push(line);
          line = ch === ' ' ? '' : ch;
        }
        lastSpace = -1;
      } else {
        line = cand;
      }
      if (ch === ' ') lastSpace = line.length - 1;
    }
    if (line !== '') lines.push(line);
  }
  return lines;
}

// Layout units of the X1 reference canvas (848x1264, a 2:3 poster); every
// size and gap scales by s = H/REF_H and again by the fit factor when the
// block would overflow the text zone.
const REF_H = 1264;
const LOGO_BOX = { x: 36, y: 36, side: 120 };
const MARGIN = 64;
const BOTTOM = 56;
const TEXT_ZONE = 0.46;
const FIT_MIN = 0.45;

interface Line {
  text: string;
  size: number;
  weight: number;
  // Vertical advance before this line's baseline: the gap that precedes the
  // part it opens plus its own line height.
  advance: number;
}

interface TextLayout {
  lines: Line[];
  blockHeight: number;
  ctaHeight: number;
}

// The approved copy as poster lines, bottom-anchored: headline (bold, large),
// sub, one bullet per selling point, body, then the cta chip.
function layoutText(copy: CopyDraft, s: number, maxWidth: number): TextLayout {
  const spec = (size: number, weight: number, lh: number) => ({ size: size * s, weight, lh });
  const parts = [
    { text: copy.headline, ...spec(64, 700, 1.25), gap: 0 },
    { text: copy.sub, ...spec(32, 400, 1.4), gap: 20 * s },
    ...copy.selling_points.map((point, i) => ({ text: `・${point}`, ...spec(26, 400, 1.5), gap: (i === 0 ? 18 : 6) * s })),
    { text: copy.body, ...spec(26, 400, 1.5), gap: 18 * s },
  ];
  const lines: Line[] = [];
  for (const p of parts) {
    for (const [i, text] of wrapText(p.text, p.size, maxWidth).entries()) {
      lines.push({ text, size: p.size, weight: p.weight, advance: (i === 0 ? p.gap : 0) + p.size * p.lh });
    }
  }
  return { lines, blockHeight: lines.reduce((h, l) => h + l.advance, 0), ctaHeight: 30 * s * 1.4 + 24 * s };
}

export interface ComposeInput {
  picture: { data: Buffer; mime_type: ImageMime };
  copy: CopyDraft;
  logo?: { data: Buffer; mime_type: ImageMime };
  text_mode: TextMode;
}

export interface ComposedPoster {
  png: Buffer;
  width: number;
  height: number;
}

// The SVG layout. Exported so tests can inspect the structure (no frame on
// the logo, text layers only in compose mode).
export function posterSvg(input: ComposeInput): string {
  const { width: W, height: H } = imageDims(input.picture.data);
  if (W < 100 || H < 100) throw new PosterError('compose_failed');
  const s = H / REF_H;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<image href="data:${input.picture.mime_type};base64,${input.picture.data.toString('base64')}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`,
  ];
  if (input.logo !== undefined) {
    // The logo keeps its pixels and its alpha: contained in the top-left box
    // and centered there — no frame, border or box around it (X1 finding:
    // the outline seen in X1 came from the fixture logo, not the compose).
    const b = LOGO_BOX;
    parts.push(
      `<image href="data:${input.logo.mime_type};base64,${input.logo.data.toString('base64')}" x="${b.x * s}" y="${b.y * s}" width="${b.side * s}" height="${b.side * s}" preserveAspectRatio="xMidYMid meet"/>`,
    );
  }
  if (input.text_mode === 'compose') {
    const m = MARGIN * s;
    const maxWidth = W - 2 * m;
    // First pass at scale s, then one global fit factor so an overlong copy
    // shrinks as a block instead of being cut.
    let lay = layoutText(input.copy, s, maxWidth);
    const zone = H * TEXT_ZONE;
    let fit = 1;
    if (lay.blockHeight + lay.ctaHeight > zone) {
      fit = Math.max(FIT_MIN, zone / (lay.blockHeight + lay.ctaHeight));
      lay = layoutText(input.copy, s * fit, maxWidth);
    }
    const ctaSize = 30 * s * fit;
    const padX = 24 * s;
    const ctaLines = wrapText(input.copy.cta, ctaSize, maxWidth - 2 * padX);
    const chipW = Math.min(maxWidth, Math.max(...ctaLines.map((l) => textWidth(l, ctaSize))) + 2 * padX);
    const chipH = ctaLines.length * ctaSize * 1.4 + 12 * s * fit;
    const top = Math.max(H * 0.3, H - BOTTOM * s - lay.blockHeight - chipH - 22 * s);
    // Scrim under the text so the copy reads on any picture.
    parts.push(
      '<defs><linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="#0b1d35" stop-opacity="0"/>' +
        '<stop offset="1" stop-color="#0b1d35" stop-opacity="0.62"/>' +
        '</linearGradient></defs>',
      `<rect x="0" y="${Math.min(top, H * 0.55)}" width="${W}" height="${H - Math.min(top, H * 0.55)}" fill="url(#scrim)"/>`,
    );
    let y = top;
    for (const line of lay.lines) {
      y += line.advance;
      parts.push(
        `<text x="${m}" y="${y}" font-family="Noto Sans TC" font-weight="${line.weight}" font-size="${line.size}" fill="#f5efe3">${esc(line.text)}</text>`,
      );
    }
    // CTA chip: coral box, navy text, width fitted to the text.
    y += 22 * s;
    parts.push(`<rect x="${m}" y="${y}" width="${chipW}" height="${chipH}" rx="${10 * s}" fill="#ee886f"/>`);
    for (const line of ctaLines) {
      y += ctaSize * 1.4;
      parts.push(
        `<text x="${m + padX}" y="${y}" font-family="Noto Sans TC" font-weight="700" font-size="${ctaSize}" fill="#0b1d35">${esc(line)}</text>`,
      );
    }
  }
  parts.push('</svg>');
  return parts.join('');
}

// Renders the layout to PNG. Any failure is the fixed compose_failed code —
// no internal or font detail leaves this function.
export function renderPoster(input: ComposeInput): ComposedPoster {
  try {
    const svg = posterSvg(input);
    const rendered = new Resvg(svg, { font: RESVG_FONT }).render();
    return { png: Buffer.from(rendered.asPng()), width: rendered.width, height: rendered.height };
  } catch (err) {
    if (err instanceof PosterError) throw err;
    throw new PosterError('compose_failed');
  }
}
