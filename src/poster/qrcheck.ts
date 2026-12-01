import { readBarcodes } from 'zxing-wasm/reader';
import { decodeRaster } from './compose.js';
import { PosterError } from './errors.js';

// The read-back of the join-link QR (template 1.4, intent rule 50). It decodes
// the delivered PNG with `zxing-wasm` (MIT, the ZXing C++ reader), a different
// library from the `qrcode` encoder in qr.ts, so the check does not share a
// bug with it. Every composed output is decoded and compared with the link; a
// mismatch fails the job with the plain `qr_unreadable` message.

// The text of every QR code found in a poster PNG, read back as a phone
// would: the final pixels, not the encoder's input.
export async function readQr(png: Buffer): Promise<string[]> {
  const raster = decodeRaster(png, 'image/png');
  const found = await readBarcodes(
    { data: new Uint8ClampedArray(raster.pixels), width: raster.width, height: raster.height, colorSpace: 'srgb' },
    { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 4 },
  );
  return found.filter((r) => r.isValid).map((r) => r.text);
}

// Throws `qr_unreadable` unless the poster's QR decodes to exactly the link.
export async function assertQrReads(png: Buffer, link: string, read: (png: Buffer) => Promise<string[]> = readQr): Promise<void> {
  let texts: string[];
  try {
    texts = await read(png);
  } catch {
    throw new PosterError('qr_unreadable');
  }
  if (!texts.includes(link)) throw new PosterError('qr_unreadable');
}
