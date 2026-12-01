import QRCode from 'qrcode';
import { PosterError } from './errors.js';

// The join-link QR (template 1.4, intent rule 50). Code draws the QR, never a
// model: `qrCardSvg` encodes the member's link with the `qrcode` package
// (MIT) and draws it as vector squares on a white card with a 4-module quiet
// zone. The read-back lives in qrcheck.ts.

// Quiet zone of the QR specification, in modules, on every side.
export const QUIET_MODULES = 4;
// Below this many canvas pixels per module a phone camera cannot resolve the
// code; a link that long is refused before it is drawn.
export const MIN_MODULE_PX = 3;
export const MAX_LINK_CHARS = 200;

// A join link is a web address a phone opens: http or https, with a host.
export function isJoinLink(link: string): boolean {
  if (link.length === 0 || link.length > MAX_LINK_CHARS || /\s/.test(link)) return false;
  try {
    const url = new URL(link);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '';
  } catch {
    return false;
  }
}

const fmt = (n: number): string => String(Math.round(n * 100) / 100);

// The QR card as SVG: a white square of `side` pixels at (x, y) holding the
// code with the quiet zone. The module size is a whole number of pixels when
// the card allows it, so edges stay sharp. `minSymbolPx` is the smallest
// width the dark symbol itself (the modules, without the quiet zone) may
// have: the module is bumped to a whole pixel when the card's fit would fall
// below it. A link too dense for the card throws `qr_unreadable`.
export function qrCardSvg(link: string, x: number, y: number, side: number, minSymbolPx = 0): string[] {
  const code = QRCode.create(link, { errorCorrectionLevel: 'M' });
  const n = code.modules.size;
  const units = n + 2 * QUIET_MODULES;
  const raw = side / units;
  if (raw < MIN_MODULE_PX) throw new PosterError('qr_unreadable');
  // Whole-pixel modules, the code centred on the card. The symbol's own
  // width carries the size rule: bump the module until n modules reach
  // minSymbolPx (the quiet zone sits outside the symbol on the card).
  const module = Math.max(Math.floor(raw), Math.ceil(minSymbolPx / n));
  if (module * units > side) throw new PosterError('qr_unreadable');
  const used = module * units;
  const ox = x + (side - used) / 2 + QUIET_MODULES * module;
  const oy = y + (side - used) / 2 + QUIET_MODULES * module;
  let path = '';
  for (let row = 0; row < n; row += 1) {
    let col = 0;
    while (col < n) {
      if (!code.modules.get(row, col)) {
        col += 1;
        continue;
      }
      const start = col;
      while (col < n && code.modules.get(row, col)) col += 1;
      path += `M${fmt(ox + start * module)} ${fmt(oy + row * module)}h${(col - start) * module}v${module}h${-(col - start) * module}z`;
    }
  }
  return [
    `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(side)}" height="${fmt(side)}" fill="#ffffff"/>`,
    `<path d="${path}" fill="#000000" shape-rendering="crispEdges"/>`,
  ];
}
