// Refuses a tenants document that the service would reject (#96).
// Usage: tsx tools/check-tenants.ts < tenants.json
// It reads the document on stdin, runs the service parser, then checks every
// poster block and stored brand profile the way the poster service loads them.
// Exit 0 and `check-tenants: ok` when clean; exit 1 and one stderr line when
// not; exit 2 on extra arguments. Output holds a parser message (index and
// field only) or tenant indexes and field paths, never a document value.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TranscriptError } from '../src/errors.js';
import { brandProfileSchema } from '../src/poster/contract.js';
import { parseTenantsJson } from '../src/tenants.js';
import { posterFailurePaths } from './industry-report.js';

const FAILED = 'check-tenants: ERROR could not check the tenants document';
const UNKNOWN_KEY = '<unknown-key>';

// Every field name the brand profile schema declares, at any depth. A path
// segment outside this set (or a numeric index) came from the document, so it
// is never printed: an unrecognized key may hold a secret.
function schemaFieldNames(): Set<string> {
  const names = new Set<string>(['poster']);
  const seen = new Set<unknown>();
  const walk = (node: unknown): void => {
    if (typeof node !== 'object' || node === null || seen.has(node)) return;
    seen.add(node);
    const def = (node as { _zod?: { def?: Record<string, unknown> } })._zod?.def;
    if (def === undefined) return;
    if (typeof def.shape === 'object' && def.shape !== null) {
      for (const [key, child] of Object.entries(def.shape)) {
        names.add(key);
        walk(child);
      }
    }
    const options = Array.isArray(def.options) ? def.options : [];
    const items = Array.isArray(def.items) ? def.items : [];
    for (const child of [def.innerType, def.element, def.in, def.out, def.left, def.right, ...options, ...items]) walk(child);
  };
  walk(brandProfileSchema);
  return names;
}

const FIELD_NAMES = schemaFieldNames();

function safePath(path: string): string {
  return path
    .split('.')
    .map((segment) => (/^\d+$/.test(segment) || FIELD_NAMES.has(segment) || segment === '(root)' ? segment : UNKNOWN_KEY))
    .join('.');
}

// Returns the one-line failure message, or undefined when the document is clean.
export function checkTenants(text: string): string | undefined {
  try {
    const tenants = parseTenantsJson(text, 'TENANTS_JSON');
    for (const [i, tenant] of tenants.entries()) {
      if (tenant.poster === undefined) continue;
      const paths = posterFailurePaths(tenant.poster);
      if (paths.length > 0) return `check-tenants: poster profile fails at tenants[${i}]: ${[...new Set(paths.map(safePath))].join(',')}`;
    }
    return undefined;
  } catch (error) {
    return error instanceof TranscriptError ? `check-tenants: ${error.message}` : FAILED;
  }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  if (process.argv.length > 2) {
    console.error('usage: tsx tools/check-tenants.ts < tenants.json');
    process.exit(2);
  }
  const problem = checkTenants(await readStdin());
  if (problem === undefined) {
    process.stdout.write('check-tenants: ok\n');
  } else {
    console.error(problem);
    process.exitCode = 1;
  }
}

const entry = process.argv[1] === undefined ? '' : resolve(process.argv[1]);
if (entry === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.error(FAILED);
    process.exit(1);
  });
}
