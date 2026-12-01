import { readBarcodes } from 'zxing-wasm/reader';
import { decodeRaster, type Raster } from './compose.js';
import { PosterError } from './errors.js';
import type { Box } from './templates.js';

// The read-back of the join-link QR (template 1.4, intent rule 50). It decodes
// the delivered PNG with `zxing-wasm` (MIT, the ZXing C++ reader), a different
// library from the `qrcode` encoder in qr.ts, so the check does not share a
// bug with it. Every composed output is decoded and compared with the link; a
// mismatch fails the job with the plain `qr_unreadable` message.
//
// The gate binds the proof to the template's QR zone: `readQrIn` crops the
// card's box out of the raster and decodes only there, so a matching code
// elsewhere in the picture cannot stand in for a damaged primary card.

async function decode(raster: Raster): Promise<string[]> {
  const found = await readBarcodes(
    { data: new Uint8ClampedArray(raster.pixels), width: raster.width, height: raster.height, colorSpace: 'srgb' },
    { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 4 },
  );
  return found.filter((r) => r.isValid).map((r) => r.text);
}

// The text of every QR code found in a poster PNG, read back as a phone
// would: the final pixels, not the encoder's input.
export async function readQr(png: Buffer): Promise<string[]> {
  return decode(decodeRaster(png, 'image/png'));
}

// The text of every QR code inside `box` (canvas fractions) of a poster PNG:
// the card's own region, nothing else.
export async function readQrIn(png: Buffer, box: Box): Promise<string[]> {
  const raster = decodeRaster(png, 'image/png');
  const x0 = Math.max(0, Math.floor(box[0] * raster.width));
  const y0 = Math.max(0, Math.floor(box[1] * raster.height));
  const x1 = Math.min(raster.width, Math.ceil((box[0] + box[2]) * raster.width));
  const y1 = Math.min(raster.height, Math.ceil((box[1] + box[3]) * raster.height));
  if (x1 - x0 < 1 || y1 - y0 < 1) return [];
  const pixels = new Uint8Array((x1 - x0) * (y1 - y0) * 4);
  for (let y = y0; y < y1; y += 1) {
    pixels.set(raster.pixels.subarray((y * raster.width + x0) * 4, (y * raster.width + x1) * 4), (y - y0) * (x1 - x0) * 4);
  }
  return decode({ width: x1 - x0, height: y1 - y0, pixels });
}

// Throws `qr_unreadable` unless the poster's primary QR card — the template's
// `qr` zone box — decodes to exactly the link. `box` is the zone's box on the
// delivered PNG; a code anywhere else does not count.
export async function assertQrReads(
  png: Buffer,
  link: string,
  box: Box,
  read: (png: Buffer, box: Box) => Promise<string[]> = readQrIn,
): Promise<void> {
  let texts: string[];
  try {
    texts = await read(png, box);
  } catch {
    throw new PosterError('qr_unreadable');
  }
  if (!texts.includes(link)) throw new PosterError('qr_unreadable');
}
