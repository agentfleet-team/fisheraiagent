import type { CopyDraft } from './contract.js';

// Exact brand-critical text kinds the loaded text-fidelity rule (IM-07,
// section 2.23) hands to the code layer: prices, contact details and legal
// copy. In model text mode the model draws none of these lines; code draws
// them from the approved copy after generation. The kinds are generic
// patterns, never tenant words.
const CURRENCY = String.raw`(?:NT\$|US\$|HK\$|[$€£¥￥]|NTD|TWD|USD|EUR|GBP|JPY)`;
const PRICE = new RegExp(String.raw`${CURRENCY}\s?\d|\d[\d,.]*\s?(?:${CURRENCY}|元|円|圓)(?![\p{L}\d])`, 'u');
const PHONE = /(?:\+\d[\d\s().-]{6,}\d|\b0\d{1,3}[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b|\b\d{2,4}-\d{3,4}-\d{3,4}\b)/;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const URL_LIKE = /(?:https?:\/\/|www\.)\S+/i;
const LEGAL =
  /for illustration only|terms (?:and conditions )?apply|conditions apply|all rights reserved|subject to change|while supplies last|©|圖片僅供參考|僅供參考|依.*規定|保留.*權利/i;

export type OverlayKind = 'price' | 'contact' | 'legal';

export function overlayKind(line: string): OverlayKind | undefined {
  if (LEGAL.test(line)) return 'legal';
  if (PHONE.test(line) || EMAIL.test(line) || URL_LIKE.test(line)) return 'contact';
  if (PRICE.test(line)) return 'price';
  return undefined;
}

export interface OverlaySplit {
  // The copy the model may draw: every other approved line, byte for byte.
  modelCopy: CopyDraft;
  // The lines code composites, in the order the type reads.
  overlay: string[];
}

export function splitOverlayCopy(copy: CopyDraft): OverlaySplit {
  const overlay: string[] = [];
  const keep = (line: string): string => {
    if (line.trim() !== '' && overlayKind(line) !== undefined) {
      overlay.push(line);
      return '';
    }
    return line;
  };
  const modelCopy: CopyDraft = {
    headline: keep(copy.headline),
    sub: keep(copy.sub),
    body: keep(copy.body),
    selling_points: copy.selling_points.map(keep).filter((l) => l !== ''),
    cta: keep(copy.cta),
  };
  return { modelCopy, overlay };
}
