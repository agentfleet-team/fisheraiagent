// Leaf module: reads guides/expert/index.json and proves a section body is the
// body the index recorded. It imports only node and zod, so expertguide.ts and
// guide/expert.ts can both use it without an import cycle.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export type ExpertIndexFiles = Record<string, { sha256: string }>;

const indexSchema = z.object({ files: z.record(z.string(), z.object({ sha256: z.string() })) });

export const loadIndexFiles = (dir: string): ExpertIndexFiles => indexSchema.parse(JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'))).files;

// The one body definition: every byte after the closing front-matter fence.
// A later --- line stays in the body, so a tail after it changes the hash.
export function bodyOf(text: string): string {
  if (!text.startsWith('---\n')) return text;
  const close = text.indexOf('\n---\n', 4);
  return close === -1 ? '' : text.slice(close + 5);
}

export const sha256Hex = (body: string): string => createHash('sha256').update(body, 'utf8').digest('hex');

export function checkedBody(file: string, text: string, files: ExpertIndexFiles): string {
  const body = bodyOf(text);
  const want = files[file]?.sha256;
  if (want === undefined) throw new Error(`guides/expert/index.json has no entry for ${file}`);
  if (sha256Hex(body) !== want) throw new Error(`guides/expert/${file} differs from its recorded sha256`);
  return body;
}
