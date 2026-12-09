import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The AgentFleet colour set a member poster must not carry: every hex of the
// vendored style-guide tokens plus the old member-palette literals. Near
// values count (an exact-token check misses #f5efe3 and #0b1d35), so the
// test measures CIE76 distance, not equality.
const TOKENS = join(import.meta.dirname, '..', 'web-poster', 'brand', 'vendor', 'tokens.css');
export const OLD_LITERALS = ['#0b1d35', '#f5efe3', '#ee886f', '#0b2d50', '#e8c07a'] as const;
export const MIN_DISTANCE = 10;

export const AF_SET: readonly string[] = [
  ...new Set([...readFileSync(TOKENS, 'utf8').matchAll(/#[\da-f]{6}\b/gi)].map(hit => hit[0].toLowerCase())),
  ...OLD_LITERALS,
];

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map(k => parseInt(hex.slice(k, k + 2), 16)) as [number, number, number];

export const isAchromatic = (hex: string): boolean => {
  const [r, g, b] = rgb(hex);
  return r === g && g === b;
};

function lab(hex: string): [number, number, number] {
  const lin = rgb(hex).map(v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const [r, g, b] = lin;
  const xyz = [
    (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047,
    0.2126 * r + 0.7152 * g + 0.0722 * b,
    (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883,
  ];
  const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const [fx, fy, fz] = xyz.map(f) as [number, number, number];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function deltaE(a: string, b: string): number {
  const [l1, a1, b1] = lab(a);
  const [l2, a2, b2] = lab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

export const nearestAfDistance = (hex: string): number => Math.min(...AF_SET.map(af => deltaE(hex, af)));

// A member colour passes when it is grey or far from every AgentFleet colour.
export const isMemberSafe = (hex: string): boolean => isAchromatic(hex) || nearestAfDistance(hex) > MIN_DISTANCE;

export function hueOf(hex: string): number {
  const [r, g, b] = rgb(hex).map(v => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
}

export const hueGap = (a: string, b: string): number => {
  const d = Math.abs(hueOf(a) - hueOf(b)) % 360;
  return Math.min(d, 360 - d);
};
