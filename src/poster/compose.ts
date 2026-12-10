import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg, type ResvgRenderOptions } from '@resvg/resvg-js';
import type { CopyDraft, ImageMime, TextMode } from './contract.js';
import { PosterError } from './errors.js';
import { qrCardSvg } from './qr.js';
import { selectLeadColours } from './leadcolour.js';
import type { PosterFormat } from './formats.js';
import { backingPaint, MIN_QR_WIDTH, type Backing, type Box, type LogoCorner, type TextZone, type Template } from './templates.js';

// The compose node: one SVG layout rendered to PNG by resvg — the renderer
// runs in the Linux ARM64 container through the @resvg/resvg-js prebuilt
// binary. The canvas comes from the format registry (formats/poster.json) and
// every layout number from the template record (templates/*.json, #136): the
// picture is cover-cropped to the canvas, the logo is placed by code with its
// alpha kept and no frame, each text zone is fitted into its box on its
// backing, and the text is drawn from the bundled OFL Noto Sans TC static
// instances. A template is data; nothing here names one. The font files are static instances of the variable font because
// resvg does not apply a variable font's weight axis.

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

// Conservative advance width in em of Noto Sans TC: CJK and fullwidth
// codepoints take 1 em, a space 0.32 em; Latin is sized by class so the
// widest letters (W, M) are never underestimated. Overestimates are safe:
// they wrap earlier and never paint past the box.
const WIDE_LATIN = new Set('WMm@');
const MID_WIDE_LATIN = new Set('wOQGDHNUABCRSVXYZKP&%');
const charWidth = (ch: string, size: number): number => {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp >= 0x1100) return size;
  if (ch === ' ') return size * 0.32;
  if (ch >= '0' && ch <= '9') return size * 0.55;
  if (WIDE_LATIN.has(ch)) return size * 1.0;
  if (MID_WIDE_LATIN.has(ch)) return size * 0.85;
  return size * 0.62;
};

const textWidth = (text: string, size: number): number => {
  let w = 0;
  for (const ch of text) w += charWidth(ch, size);
  return w;
};

const isCjk = (ch: string): boolean => (ch.codePointAt(0) ?? 0) >= 0x1100;

// Punctuation that must not start a line (closing marks, stops) and marks
// that must not end one (opening brackets), for CJK text.
const NO_LINE_START = new Set('，。、；：！？）」』】》〉％‰…—,.;:!?)]}%');
const NO_LINE_END = new Set('（「『【《〈([{');

// A text run that may only break at its end: a Latin or number word (kept
// whole), or one CJK character, with the spaces that follow it.
interface Atom {
  text: string;
  body: string;
  latin: boolean;
}

function atomsOf(paragraph: string): Atom[] {
  const atoms: Atom[] = [];
  let latin = '';
  const flush = (): void => {
    if (latin !== '') atoms.push({ text: latin, body: latin, latin: true });
    latin = '';
  };
  for (const ch of paragraph) {
    if (ch === ' ') {
      flush();
      const last = atoms[atoms.length - 1];
      if (last !== undefined) last.text += ' ';
    } else if (isCjk(ch)) {
      flush();
      atoms.push({ text: ch, body: ch, latin: false });
    } else {
      latin += ch;
    }
  }
  flush();
  return atoms;
}

// Groups atoms into units that never break inside: a Latin or number word
// stays with the CJK character that follows it (so "14 種" is not split),
// closing punctuation stays with the character before it and an opening
// bracket with the character after it.
function unitsOf(atoms: Atom[]): string[][] {
  const units: string[][] = [];
  let unit: string[] = [];
  atoms.forEach((atom, i) => {
    unit.push(atom.text);
    const next = atoms[i + 1];
    const glued =
      next !== undefined &&
      ((atom.latin && !next.latin) || NO_LINE_START.has(next.body[0] ?? '') || NO_LINE_END.has(atom.body.slice(-1)));
    if (!glued) {
      units.push(unit);
      unit = [];
    }
  });
  if (unit.length > 0) units.push(unit);
  return units;
}

// Greedy wrap at maxWidth. Lines break between CJK characters and at spaces,
// but a number or Latin word is never separated from the CJK character after
// it, so a line does not end early on "14" with its noun on the next line. A
// unit wider than the box splits by character as a last resort.
export function wrapText(text: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    const fits = (candidate: string): boolean => textWidth(candidate.trimEnd(), size) <= maxWidth;
    for (const unit of unitsOf(atomsOf(paragraph))) {
      const word = unit.join('');
      if (line === '' || fits(line + word)) {
        if (line === '' && !fits(word)) {
          for (const ch of word.trimEnd()) {
            if (line !== '' && !fits(line + ch)) {
              lines.push(line);
              line = '';
            }
            line += ch;
          }
          line += ' '.repeat(word.length - word.trimEnd().length);
        } else {
          line += word;
        }
      } else {
        lines.push(line.trimEnd());
        line = word;
      }
    }
    if (line.trim() !== '') lines.push(line.trimEnd());
  }
  return lines;
}

// Typographic ratios stay in code; every position, size and limit comes from
// the template's zones.
// The paint a poster uses when the member names no colour: achromatic, so no
// AgentFleet hue reaches a member poster. Tests read these exports.
export const BACKING = '#1c1c1c';
export const TEXT_FILL = '#ffffff';
export const CTA_FILL = '#ffffff';
export const CTA_INK = BACKING;
const CTA_PAD_X = 0.75;
const CTA_PAD_Y = 0.4;
const CTA_RADIUS = 0.33;
const ELLIPSIS = '…';

// The poster's paint (IM-13): one member colour leads per poster — the
// template names which colour slot; its dark tint is the backing, and the
// accent — the remaining member colour, else the complementary hue — is
// spent on the CTA chip only. No colours: the neutral fallbacks apply (grey
// backing and panel, white text, white chip with dark ink).
interface Paint {
  backing: string;
  // The brand-colour panel: the lead colour, darkened only as far as the
  // light text needs for 4.5:1 contrast (the neutral backing when no colour).
  panel: string;
  text: string;
  // The member's CTA accent before its contrast check; chipPaint takes it
  // per chip zone, against the surface that zone sits on. Absent when no
  // colour is named.
  accent?: string;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function hexToHsl(hex: string): { h: number; s: number; l: number } | undefined {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (m === null) return undefined;
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return { h, s: sat, l };
}

function hslToHex({ h, s, l }: { h: number; s: number; l: number }): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const seg = Math.floor(hp) % 6;
  const [r1, g1, b1] = seg === 0 ? [c, x, 0] : seg === 1 ? [x, c, 0] : seg === 2 ? [0, c, x] : seg === 3 ? [0, x, c] : seg === 4 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  const to = (v: number): string =>
    Math.round(clamp(v + m, 0, 1) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${to(r1)}${to(g1)}${to(b1)}`;
}

export function paintOf(input: ComposeInput): Paint {
  const fallback: Paint = { backing: BACKING, panel: BACKING, text: TEXT_FILL };
  const picked = selectLeadColours(input.colours ?? [], input.template.picture.dominant);
  const lead = picked === undefined ? undefined : hexToHsl(picked.lead);
  if (picked === undefined || lead === undefined) return fallback;
  // The backing is the lead's dark tint; dark enough for the light text.
  const backing = hslToHex({ h: lead.h, s: clamp(lead.s * 0.55, 0, 0.65), l: 0.16 });
  // The accent is the member's own accent when the list carries one, else the
  // lead's complement; kept light so dark type reads on it.
  const own = picked.accent === undefined ? undefined : hexToHsl(picked.accent);
  const accentHsl = own === undefined ? { h: lead.h + 180, s: 0.62, l: 0.6 } : { ...own, l: clamp(own.l, 0.55, 0.68) };
  const accent = hslToHex({ h: accentHsl.h, s: accentHsl.s, l: accentHsl.l });
  return { backing, panel: panelColour(lead), text: TEXT_FILL, accent };
}

const channel = (c: number): number => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminanceOf = (hex: string): number =>
  0.2126 * channel(parseInt(hex.slice(1, 3), 16)) + 0.7152 * channel(parseInt(hex.slice(3, 5), 16)) + 0.0722 * channel(parseInt(hex.slice(5, 7), 16));
export const contrastRatio = (a: string, b: string): number => {
  const [hi, lo] = [luminanceOf(a), luminanceOf(b)].sort((p, q) => q - p);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};

// The surface a text zone sits on: the paint of its named backing (the lead
// panel for a lead tone, else the backing). A zone with no named backing, such
// as the story 9:16 text, sits on the backing paint.
function surfaceOf(zone: TextZone, backings: Readonly<Record<string, Backing>>, paint: Paint): string {
  const named = zone.backing === null ? undefined : backings[zone.backing];
  return named?.tone === 'lead' ? paint.panel : paint.backing;
}

// The CTA chip's fill against the surface it sits on (WCAG 1.4.11: 3:1 for the
// chip edge; WCAG 1.4.3: 4.5:1 for the neutral ink on the chip). The member's
// accent keeps its hue; its lightness rises in steps until both hold. When no
// accent meets them, the chip takes the neutral fill and ink. The chip is never
// the surface itself, and the ink is never member-tinted (#307).
function chipPaint({ accent, surface }: { accent: string | undefined; surface: string }): { chip: string; chipText: string } {
  const reads = (fill: string): boolean => contrastRatio(fill, surface) >= 3 && contrastRatio(CTA_INK, fill) >= 4.5;
  if (accent !== undefined && reads(accent)) return { chip: accent, chipText: CTA_INK };
  const hsl = accent === undefined ? undefined : hexToHsl(accent);
  if (hsl !== undefined) {
    for (let l = hsl.l + 0.01; l <= 1; l += 0.01) {
      const fill = hslToHex({ h: hsl.h, s: hsl.s, l });
      if (reads(fill)) return { chip: fill, chipText: CTA_INK };
    }
  }
  return { chip: CTA_FILL, chipText: CTA_INK };
}

// The lead colour as a panel: hue and saturation kept, lightness lowered in
// steps until the light text reads on it at 4.8:1 (a margin over 4.5:1 for
// the rounding of the render).
function panelColour(lead: { h: number; s: number; l: number }): string {
  for (let l = Math.min(lead.l, 0.6); l >= 0.05; l -= 0.01) {
    const hex = hslToHex({ h: lead.h, s: clamp(lead.s, 0, 0.85), l });
    if (contrastRatio(hex, TEXT_FILL) >= 4.8) return hex;
  }
  return BACKING;
}

export interface ComposeInput {
  picture: { data: Buffer; mime_type: ImageMime };
  copy: CopyDraft;
  logo?: { data: Buffer; mime_type: ImageMime };
  // Tenant text values for template variables that are not copy fields
  // (for example a price). A variable with no value keeps its zone reserved.
  values?: Readonly<Record<string, string>>;
  // Approved exact brand-critical lines the model never draws (IM-07: prices,
  // contact details, legal copy). Code draws them in the code layer in every
  // text mode.
  overlay?: readonly string[];
  // The member's join link: code draws its QR in the template's `qr` zone and
  // the job reads the poster back to prove the code scans (qrcheck.ts).
  join_link?: string;
  // The approved QR image: code places its pixels, the model never sees it.
  qr?: { data: Buffer; mime_type: ImageMime };
  text_mode: TextMode;
  format: PosterFormat;
  template: Template;
  // The member's brand colours, main first (the template picks the lead).
  colours?: string[];
  // Regions that must stay pixel-identical to an earlier picture (the edit
  // rule: code composites them, the model is never trusted with them). Each
  // region is [x, y, width, height] as fractions of the canvas; its pixels are
  // drawn from `original` with the same placement as the main picture.
  fixed?: { original: { data: Buffer; mime_type: ImageMime }; regions: readonly (readonly [number, number, number, number])[] };
}

export interface ComposedPoster {
  png: Buffer;
  width: number;
  height: number;
  // Template variables with no data: the zone stays reserved and empty.
  gaps: string[];
  // Copy that did not fit its zone as written: `too_long:<zone>` when a row
  // is over the zone's character limit, `cut:<zone>` when it was cut to fit,
  // `too_many:<zone>` when rows beyond the zone's repeat limit were dropped.
  flags: string[];
}

interface Placed {
  lines: string[];
  size: number;
  cut: boolean;
}

// One line that stays inside a width, cut with an ellipsis when it does
// not fit (the one-line zone rule: a row is truncated, never wrapped).
const ellipsize = (text: string, size: number, maxWidth: number): string => {
  if (textWidth(text, size) <= maxWidth) return text;
  let t = text.trimEnd();
  while (t !== '' && textWidth(t + ELLIPSIS, size) > maxWidth) t = t.slice(0, -1);
  return t === '' ? ELLIPSIS : t + ELLIPSIS;
};

// Fits rows of text into a pixel box: the largest whole-pixel size between
// the zone's size and min_pt at which every line fits. A `one_line` zone
// keeps one visual line per row — a row too wide shrinks and then cuts with
// an ellipsis rather than wrapping to a second line. At min_pt a remaining
// overflow is cut with an ellipsis, never drawn outside the box.
function fitRows(rows: string[], zone: TextZone, boxW: number, boxH: number): Placed {
  const chip = zone.style === 'chip';
  const padX = (size: number): number => (chip ? size * CTA_PAD_X : 0);
  const lineH = (size: number): number => size * (chip ? 1.4 : zone.line_height);
  const extra = (size: number): number => (chip ? size * CTA_PAD_Y : 0);
  const wrap = (size: number): string[] => (zone.one_line ? rows.slice() : rows.flatMap((r) => wrapText(r, size, boxW - 2 * padX(size))));
  const fits = (n: number, size: number): boolean => n * lineH(size) + extra(size) <= boxH + 1e-6;
  const wide = (size: number): boolean => !zone.one_line || rows.every((r) => textWidth(r.trimEnd(), size) <= boxW - 2 * padX(size));
  const top = Math.floor(zone.size_pt);
  const bottom = Math.min(top, Math.ceil(zone.min_pt));
  for (let size = top; size >= bottom; size -= 1) {
    const lines = wrap(size);
    if (fits(lines.length, size) && wide(size)) return { lines, size, cut: false };
  }
  if (zone.one_line) {
    const room = Math.max(0, Math.floor((boxH - extra(bottom)) / lineH(bottom)));
    const lines = rows.slice(0, room).map((r) => ellipsize(r, bottom, boxW - 2 * padX(bottom)));
    return { lines, size: bottom, cut: true };
  }
  const lines = wrap(bottom);
  let keep = lines.slice(0, Math.max(0, Math.floor((boxH - extra(bottom)) / lineH(bottom))));
  if (keep.length === 0) return { lines: [], size: bottom, cut: true };
  const last = keep[keep.length - 1] ?? '';
  let trimmed = last.trimEnd();
  while (trimmed !== '' && textWidth(trimmed + ELLIPSIS, bottom) > boxW - 2 * padX(bottom)) trimmed = trimmed.slice(0, -1);
  keep = [...keep.slice(0, -1), trimmed + ELLIPSIS];
  return { lines: keep, size: bottom, cut: true };
}

const num = (n: number): string => String(Math.round(n * 100) / 100);

// One backing as SVG: a flat panel at its opacity and, when it has a
// feather, a gradient over the strip beyond the edge that is not the canvas
// edge (lesson 7: the model is not trusted to leave the area empty).
function backingSvg(name: string, b: Backing, W: number, H: number, paint: Paint): string[] {
  const backing = b.tone === 'lead' ? paint.panel : paint.backing;
  const [x, y, w, h] = b.box;
  const out: string[] = [];
  const fade = b.feather * H;
  const px = x * W;
  const pw = w * W;
  if (fade > 0) {
    const atBottom = Math.abs(y + h - 1) < 1e-6;
    const stripY = atBottom ? Math.max(0, y * H - fade) : (y + h) * H;
    const stripH = atBottom ? y * H - stripY : Math.min(H - stripY, fade);
    const id = `scrim-${name}`;
    out.push(
      `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0" stop-color="${backing}" stop-opacity="${atBottom ? 0 : b.opacity}"/>` +
        `<stop offset="1" stop-color="${backing}" stop-opacity="${atBottom ? b.opacity : 0}"/>` +
        '</linearGradient></defs>',
      `<rect x="${num(px)}" y="${num(stripY)}" width="${num(pw)}" height="${num(stripH)}" fill="url(#${id})"/>`,
    );
  }
  out.push(`<rect x="${num(px)}" y="${num(y * H)}" width="${num(pw)}" height="${num(h * H)}" fill="${backing}" fill-opacity="${b.opacity}"/>`);
  return out;
}

const copyIsCjk = (copy: CopyDraft): boolean => [...copy.headline].some(isCjk);

// The note shown in the QR card when the member gave no join link.
function joinNoteSvg(cjk: boolean, x: number, y: number, w: number, h: number): string[] {
  const note = cjk ? '請補上加入連結' : 'Add your join link';
  const zone: TextZone = {
    id: 'join-note',
    kind: 'text',
    box: [0, 0, 1, 1],
    var: 'join_link',
    max_chars: 40,
    size_pt: Math.floor(w * 0.12),
    min_pt: 10,
    weight: 700,
    line_height: 1.3,
    style: 'plain',
    align: 'center',
    one_line: false,
    backing: null,
  };
  const pad = w * 0.08;
  const placed = fitRows([note], zone, w - 2 * pad, h - 2 * pad);
  const lineH = placed.size * zone.line_height;
  const top = y + (h - placed.lines.length * lineH) / 2;
  return [
    `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="#ffffff"/>`,
    `<rect x="${num(x + pad / 2)}" y="${num(y + pad / 2)}" width="${num(w - pad)}" height="${num(h - pad)}" fill="none" stroke="#6b6b6b" stroke-width="3" stroke-dasharray="14 10"/>`,
    ...placed.lines.map(
      (line, i) =>
        `<text x="${num(x + w / 2)}" y="${num(top + i * lineH + (lineH - placed.size) / 2 + placed.size * 0.88)}" text-anchor="middle" font-family="Noto Sans TC" font-weight="700" font-size="${placed.size}" fill="#1a1a1a">${esc(line)}</text>`,
    ),
  ];
}

function copyValue(copy: CopyDraft, name: string): string | string[] | undefined {
  switch (name) {
    case 'headline':
      return copy.headline;
    case 'sub':
      return copy.sub;
    case 'body':
      return copy.body;
    case 'selling_points':
      return copy.selling_points;
    case 'cta':
      return copy.cta;
    default:
      return undefined;
  }
}

// The copy values a text zone reads, one row per item (a repeated variable
// gives several rows), and the limit flags for them.
function rowsFor(
  zone: TextZone,
  input: ComposeInput,
  repeatMax: number | undefined,
  flags: string[],
): string[] {
  const raw = copyValue(input.copy, zone.var) ?? input.values?.[zone.var];
  let list = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).map((r) => r.trim()).filter((r) => r !== '');
  // A variable with a fallback (the default call to action) fills an empty
  // field in the language of the headline.
  const fallback = input.template.variables.find((v) => v.name === zone.var)?.fallback;
  if (list.length === 0 && fallback !== undefined) list = [copyIsCjk(input.copy) ? fallback['zh-TW'] : fallback.en];
  const rows = repeatMax === undefined ? list.slice(0, 1) : list.slice(0, repeatMax);
  if (repeatMax !== undefined && list.length > repeatMax) flags.push(`too_many:${zone.id}`);
  if (rows.some((r) => [...r].length > zone.max_chars)) flags.push(`too_long:${zone.id}`);
  return repeatMax === undefined ? rows : rows.map((r) => `・${r}`);
}

// The SVG layout. Exported so tests can inspect the structure (no frame on
// the logo, text layers only in compose mode).
export function posterSvg(input: ComposeInput): string {
  return layout(input).svg;
}

function layout(input: ComposeInput): { svg: string; gaps: string[]; flags: string[] } {
  const dims = imageDims(input.picture.data);
  if (dims.width < 100 || dims.height < 100) throw new PosterError('compose_failed');
  const { width: W, height: H } = input.format.canvas;
  const zones = input.template.formats[input.format.id];
  if (zones === undefined) throw new PosterError('compose_failed');
  // A code-text-only template's layout (treatment, safe bands, zone inks)
  // exists only in the compose path; the job contract already refuses model
  // mode for it, so reaching it here is a caller error.
  if (input.template.compose_only && input.text_mode !== 'compose') throw new PosterError('invalid_request');
  const gaps: string[] = [];
  const flags: string[] = [];
  const composing = input.text_mode === 'compose';
  const paint = paintOf(input);
  // A treated picture (template 1.4 Story) is blurred and dimmed by code, in
  // compose mode only; it replaces the sharp picture and the fixed regions.
  const treatment = composing ? zones.treatment : undefined;
  const parts: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`];
  if (treatment === undefined) {
    parts.push(
      `<image href="data:${input.picture.mime_type};base64,${input.picture.data.toString('base64')}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`,
    );
  } else {
    // The blurred picture is drawn past the canvas edge so the blur has no
    // transparent rim; the canvas clips it.
    const sigma = treatment.blur * W;
    const pad = Math.ceil(sigma * 3);
    parts.push(
      `<defs><filter id="soft" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${num(sigma)}"/></filter><clipPath id="canvas"><rect x="0" y="0" width="${W}" height="${H}"/></clipPath></defs>`,
      `<g clip-path="url(#canvas)"><image href="data:${input.picture.mime_type};base64,${input.picture.data.toString('base64')}" x="${-pad}" y="${-pad}" width="${W + 2 * pad}" height="${H + 2 * pad}" preserveAspectRatio="xMidYMid slice" filter="url(#soft)"/></g>`,
      `<rect x="0" y="0" width="${W}" height="${H}" fill="${paint.backing}" fill-opacity="${treatment.dim}"/>`,
    );
  }
  for (const [i, [rx, ry, rw, rh]] of (treatment === undefined ? (input.fixed?.regions ?? []) : []).entries()) {
    // Whole canvas pixels, so the clip edge never blends the two pictures.
    const x = Math.round(rx * W);
    const y = Math.round(ry * H);
    const w = Math.round(rw * W);
    const h = Math.round(rh * H);
    const original = input.fixed?.original;
    if (original === undefined || w < 1 || h < 1) continue;
    parts.push(
      `<clipPath id="fixed${i}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`,
      `<image href="data:${original.mime_type};base64,${original.data.toString('base64')}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice" clip-path="url(#fixed${i})"/>`,
    );
  }
  let qrDrawn = false;
  const missing = (name: string): void => {
    if (!gaps.includes(name)) gaps.push(name);
  };
  // A template variable's data source: 'copy' zones carry the approved words
  // (compose mode draws them, model mode leaves them for the model), while
  // 'tenant' zones carry exact tenant data — price, contact, legal — that
  // code composites in every mode (IM-03, the composited-only text kinds).
  const sourceOf = (name: string): string | undefined => input.template.variables.find((v) => v.name === name)?.source;
  const tenantZones = zones.zones.filter((z): z is TextZone => z.kind === 'text' && sourceOf(z.var) === 'tenant');
  if (composing) for (const [name, b] of Object.entries(zones.backings)) parts.push(...backingSvg(name, b, W, H, paint));
  else {
    // In model mode the only backings drawn are the ones the tenant zones
    // sit on: the approved exact fields keep the code layer under them.
    const named = new Set(tenantZones.map((z) => z.backing).filter((n): n is string => n !== null));
    for (const [name, b] of Object.entries(zones.backings)) {
      if (named.has(name)) parts.push(...backingSvg(name, b, W, H, paint));
    }
  }
  for (const zone of zones.zones) {
    if (zone.kind === 'logo') {
      if (input.logo === undefined) {
        missing(zone.var);
        continue;
      }
      // The logo keeps its pixels and its alpha: contained in its box and
      // centred there — no frame, border or box around it. When the template
      // allows corners, the logo takes the picture's lowest-detail corner
      // (IM-18: code overlays the logo; the corner follows the composition).
      const box = logoBox(zone.box, zones.logo_corners, input);
      const [x, y, w, h] = box;
      parts.push(
        `<image href="data:${input.logo.mime_type};base64,${input.logo.data.toString('base64')}" x="${Math.round(x * W)}" y="${Math.round(y * H)}" width="${Math.round(w * W)}" height="${Math.round(h * H)}" preserveAspectRatio="xMidYMid meet"/>`,
      );
    } else if (zone.kind === 'qr') {
      // The scan-code card: code draws the QR of the member's link. With no
      // link the zone shows a plain note and the gap is listed; the rest of
      // the poster still renders.
      const link = input.join_link?.trim() ?? '';
      const [x, y, w, h] = zone.box;
      if (link === '') {
        missing(zone.var);
        parts.push(...joinNoteSvg(copyIsCjk(input.copy), x * W, y * H, w * W, h * H));
      } else {
        // The symbol's own width carries the size rule (MIN_QR_WIDTH of the
        // canvas), the quiet zone excluded.
        parts.push(...qrCardSvg(link, x * W, y * H, w * W, Math.ceil(MIN_QR_WIDTH * W)));
        qrDrawn = true;
      }
    } else if (zone.kind === 'image') {
      // A QR zone takes the approved QR image; any other image zone (a menu
      // photo) has no tenant image source yet, so the gap is listed.
      if (zone.var === 'qr' && input.qr !== undefined) {
        parts.push(...qrSvg(input.qr, zone.box[0] * W, zone.box[1] * H, zone.box[2] * W, zone.box[3] * H));
        qrDrawn = true;
      } else missing(zone.var);
    } else if (zone.kind === 'text' && (composing || sourceOf(zone.var) === 'tenant')) {
      const repeatMax = input.template.variables.find((v) => v.name === zone.var)?.repeat?.max;
      const rows = rowsFor(zone, input, repeatMax, flags);
      if (rows.length === 0) {
        missing(zone.var);
        continue;
      }
      const [x, y, w, h] = zone.box;
      const boxW = w * W;
      const boxH = h * H;
      const placed = fitRows(rows, zone, boxW, boxH);
      if (placed.cut) {
        // A one-line zone's truncation is a too-long row, not a cut block.
        const flag = `${zone.one_line ? 'too_long' : 'cut'}:${zone.id}`;
        if (!flags.includes(flag)) flags.push(flag);
      }
      const chip = zone.style === 'chip';
      const lineH = placed.size * (chip ? 1.4 : zone.line_height);
      const padX = chip ? placed.size * CTA_PAD_X : 0;
      const padY = chip ? placed.size * CTA_PAD_Y : 0;
      const centred = zone.align === 'center';
      // The chip's contrast is judged against the surface this zone sits on.
      const cta = chipPaint({ accent: paint.accent, surface: surfaceOf(zone, zones.backings, paint) });
      if (chip && placed.lines.length > 0) {
        const chipW = Math.min(boxW, Math.max(...placed.lines.map((l) => textWidth(l, placed.size))) + 2 * padX);
        parts.push(
          `<rect x="${num(centred ? x * W + (boxW - chipW) / 2 : x * W)}" y="${num(y * H)}" width="${num(chipW)}" height="${num(placed.lines.length * lineH + padY)}" rx="${num(placed.size * CTA_RADIUS)}" fill="${cta.chip}"/>`,
        );
      }
      placed.lines.forEach((line, i) => {
        // Baseline: the line's box is lineH tall; the glyph body (0.88 em
        // ascent) is centred in it.
        const base = y * H + padY / 2 + i * lineH + (lineH - placed.size) / 2 + placed.size * 0.88;
        parts.push(
          `<text x="${num(centred ? x * W + boxW / 2 : x * W + padX)}" y="${num(base)}"${centred ? ' text-anchor="middle"' : ''} font-family="Noto Sans TC" font-weight="${chip ? 700 : zone.weight}" font-size="${placed.size}" fill="${chip ? cta.chipText : paint.text}">${esc(line)}</text>`,
        );
      });
    }
  }
  parts.push(...overlayLayer(input, W, H, paint, qrDrawn, flags));
  parts.push('</svg>');
  return { svg: parts.join(''), gaps, flags };
}

// The QR image on its white quiet zone, pixels untouched.
function qrSvg(qr: { data: Buffer; mime_type: ImageMime }, x: number, y: number, w: number, h: number): string[] {
  const side = Math.min(w, h);
  const pad = side * 0.06;
  const qx = x + (w - side) / 2;
  const qy = y + (h - side) / 2;
  return [
    `<rect x="${num(qx)}" y="${num(qy)}" width="${num(side)}" height="${num(side)}" fill="#ffffff"/>`,
    `<image href="data:${qr.mime_type};base64,${qr.data.toString('base64')}" x="${num(qx + pad)}" y="${num(qy + pad)}" width="${num(side - 2 * pad)}" height="${num(side - 2 * pad)}" preserveAspectRatio="xMidYMid meet" image-rendering="pixelated"/>`,
  ];
}

// The code layer for approved exact lines and the QR image when no template
// zone carries them (IM-07): a strip along the bottom edge, inside the safe
// margin, with the QR in the bottom-right corner.
function overlayLayer(input: ComposeInput, W: number, H: number, paint: Paint, qrDrawn: boolean, flags: string[]): string[] {
  const out: string[] = [];
  const margin = Math.round(Math.min(W, H) * 0.04);
  let right = W - margin;
  if (input.qr !== undefined && !qrDrawn) {
    const side = Math.round(Math.min(W, H) * 0.16);
    out.push(...qrSvg(input.qr, W - margin - side, H - margin - side, side, side));
    right = W - margin - side - margin;
  }
  const rows = (input.overlay ?? []).map((l) => l.trim()).filter((l) => l !== '');
  if (rows.length === 0) return out;
  const boxW = right - margin;
  const size = Math.max(14, Math.round(Math.min(W, H) * 0.028));
  const zone: TextZone = {
    id: 'overlay',
    kind: 'text',
    box: [margin / W, 0.8, boxW / W, 0.2 - margin / H],
    var: 'overlay',
    max_chars: 2000,
    size_pt: size,
    min_pt: 12,
    weight: 400,
    line_height: 1.35,
    style: 'plain',
    align: 'left',
    one_line: false,
    backing: null,
  };
  const placed = fitRows(rows, zone, boxW, 0.2 * H - margin);
  if (placed.cut) flags.push('cut:overlay');
  const lineH = placed.size * zone.line_height;
  const top = H - margin - placed.lines.length * lineH;
  out.unshift(`<rect x="0" y="${num(top - margin / 2)}" width="${num(W)}" height="${num(H - top + margin / 2)}" fill="${paint.backing}" fill-opacity="0.72"/>`);
  placed.lines.forEach((line, i) => {
    const base = top + i * lineH + (lineH - placed.size) / 2 + placed.size * 0.88;
    out.push(
      `<text x="${num(margin)}" y="${num(base)}" font-family="Noto Sans TC" font-weight="400" font-size="${placed.size}" fill="${paint.text}">${esc(line)}</text>`,
    );
  });
  return out;
}

// A corner's logo box: the zone's box mirrored to that corner, same size.
const cornerBox = (box: Box, corner: LogoCorner): Box => [
  corner.endsWith('left') ? box[0] : 1 - box[0] - box[2],
  corner.startsWith('top') ? box[1] : 1 - box[1] - box[3],
  box[2],
  box[3],
];

// Edge energy in one canvas-fraction region of a raster: the sum of absolute
// luminance deltas — the picture's detail level at the logo's place.
function edgeEnergy(raster: Raster, region: Box): number {
  const [rx, ry, rw, rh] = region;
  const x0 = Math.max(0, Math.floor(rx * raster.width));
  const y0 = Math.max(0, Math.floor(ry * raster.height));
  const x1 = Math.min(raster.width - 1, Math.ceil((rx + rw) * raster.width));
  const y1 = Math.min(raster.height - 1, Math.ceil((ry + rh) * raster.height));
  const lum = (x: number, y: number): number => {
    const i = (y * raster.width + x) * 4;
    return (raster.pixels[i] ?? 0) * 0.299 + (raster.pixels[i + 1] ?? 0) * 0.587 + (raster.pixels[i + 2] ?? 0) * 0.114;
  };
  let energy = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) energy += Math.abs(lum(x + 1, y) - lum(x, y)) + Math.abs(lum(x, y + 1) - lum(x, y));
  }
  return energy;
}

// The corner of the picture with the least detail — the logo's place. The
// raster is the picture as the canvas shows it (cover-cropped), rendered at
// a quarter of the canvas for speed; absent corners the zone's box stands.
function logoBox(box: Box, corners: readonly LogoCorner[] | undefined, input: ComposeInput): Box {
  if (corners === undefined || corners.length <= 1) return corners?.length === 1 ? cornerBox(box, corners[0] ?? 'top-left') : box;
  try {
    const { width: W, height: H } = input.format.canvas;
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
      `<image href="data:${input.picture.mime_type};base64,${input.picture.data.toString('base64')}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>` +
      '</svg>';
    const rendered = new Resvg(svg, { fitTo: { mode: 'width', value: Math.max(100, Math.round(W / 4)) } }).render();
    const raster: Raster = { width: rendered.width, height: rendered.height, pixels: rendered.pixels };
    let best = corners[0] ?? 'top-left';
    let bestEnergy = Infinity;
    for (const corner of corners) {
      const energy = edgeEnergy(raster, cornerBox(box, corner));
      if (energy < bestEnergy) {
        bestEnergy = energy;
        best = corner;
      }
    }
    return cornerBox(box, best);
  } catch {
    return box;
  }
}

// Renders the layout to PNG. Any failure is the fixed compose_failed code —
// no internal or font detail leaves this function.
export function renderPoster(input: ComposeInput): ComposedPoster {
  try {
    const { svg, gaps, flags } = layout(input);
    const rendered = new Resvg(svg, { font: RESVG_FONT }).render();
    return { png: Buffer.from(rendered.asPng()), width: rendered.width, height: rendered.height, gaps, flags };
  } catch (err) {
    if (err instanceof PosterError) throw err;
    throw new PosterError('compose_failed');
  }
}
