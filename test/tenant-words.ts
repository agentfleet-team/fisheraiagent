import { createHash } from 'node:crypto';

export const TENANT_HASHES: ReadonlySet<string> = new Set([
  'b9d48fd92fbcb5617eb5e73726ba9eb694ccad94c75a1efe718e2ecb1d782055',
  '7f2627a5c187478fd9c2aff8423f6b657efb8e6b309ad6acdd3246efec06dc3d',
]);

export function tenantHit(text: string, hashes: ReadonlySet<string> = TENANT_HASHES): string | undefined {
  for (const match of text.toLowerCase().matchAll(/[a-z0-9]+|[㐀-鿿]+/g)) {
    const run = match[0];
    const candidates = /^[a-z0-9]/.test(run)
      ? [run]
      : Array.from({ length: run.length }, (_, start) =>
          [2, 3, 4].filter((size) => start + size <= run.length).map((size) => run.slice(start, start + size)),
        ).flat();
    for (const candidate of candidates) {
      if (hashes.has(createHash('sha256').update(candidate).digest('hex'))) return candidate;
    }
  }
  return undefined;
}
