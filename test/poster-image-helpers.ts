import { Resvg } from '@resvg/resvg-js';
import type { Provider } from '../src/poster/contract.js';

// Test rasters rendered through resvg itself: the bytes are real PNGs, so
// the compose node, the mime sniff and the pixel checks all run against
// data shaped like a provider's output and a member's upload.

const renderPng = (svg: string): Buffer => Buffer.from(new Resvg(svg).render().asPng());

// The "model" picture: a solid navy 200x300 (2:3).
export const TEST_PICTURE = renderPng(
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#204060"/></svg>',
);
export const TEST_PICTURE_B64 = TEST_PICTURE.toString('base64');

// The uploaded logo: opaque coral square with a transparent margin — the
// pixel-equality test checks the opaque pixels land on the poster byte-exact
// and the transparent area stays the picture.
export const TEST_LOGO = renderPng(
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40">' +
    '<rect x="8" y="8" width="24" height="24" fill="#ee886f"/></svg>',
);

export const TEST_DRAFT = {
  headline: '慢火手作的陶瓷杯',
  sub: '三百五十毫升，霧綠釉色',
  body: '每一只杯子都由兩人的工作室手工拉坯，燒製三次。',
  selling_points: ['手工拉坯', '霧綠釉色', '可微波', '附亞麻杯袋'],
  cta: '現在訂購',
};

// How each provider's prompt names the n-th input image (1-based).
export const refLabel = (provider: Provider, n: number): string =>
  provider === 'openai' ? `Image ${n}` : provider === 'gemini' ? `Attached image ${n}` : `<IMAGE_${n - 1}>`;

// The role line of a paired photo (its contents description): OpenAI
// gives it a line of its own; Gemini and xAI say it in one source clause.
export const pairedRole = (provider: Provider, n: number, product: string, contents: readonly string[]): string =>
  provider !== 'openai'
    ? `${refLabel(provider, n)} is ${product}, containing exactly ${contents.join(' and ')}`
    : `${refLabel(provider, n)} is ${product}. It contains exactly: ${contents.join('; ')}. Show only these items, in these proportions; add nothing else.`;
