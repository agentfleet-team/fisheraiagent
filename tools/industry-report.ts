// Read-only report of how each tenant's stored brand profile loads (#266).
// Usage: tsx tools/industry-report.ts < tenants.json
// It reads the tenants document on stdin and nothing else, and prints one tab
// separated row per tenant with only these columns: tenant id, raw industry
// (JSON-escaped, capped), mapped id, whether the profile loads, failing field
// paths, and a document-level error. No token hash, guild id, folder id,
// brand text or other profile value is printed.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTenantsJson, type Tenant } from '../src/poster/tenants.js';
import { escapedRaw, loadStoredProfile } from '../src/poster/storedprofile.js';

export const COLUMNS = ['tenant', 'raw_industry', 'mapped_id', 'loads', 'failing_paths', 'error'] as const;

export interface Report {
  lines: string[];
  // True when the document parsed and every poster profile loads.
  clean: boolean;
}

const row = (cells: readonly string[]): string => cells.join('\t');

// The document error is a fixed code plus the tenant index, never the message:
// a message may repeat a value from the document.
function documentError(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (message.endsWith(': not valid JSON')) return 'not_valid_json';
  const at = /tenants\[(\d{1,6})\]/.exec(message);
  return at === null ? 'invalid_document' : `invalid_document at tenants[${at[1]}]`;
}

// Failing field paths of one poster block: ['poster'] for a block the parser
// marked invalid, the stored-profile paths when the profile does not load,
// empty when the block is usable. Shared with tools/check-tenants.ts.
export function posterFailurePaths(block: NonNullable<Tenant['poster']>): string[] {
  if ('invalid' in block) return ['poster'];
  const loaded = loadStoredProfile(block.brand_profile);
  return loaded.ok ? [] : loaded.paths;
}

export function industryReport(text: string): Report {
  const lines = [row(COLUMNS)];
  let tenants;
  try {
    tenants = parseTenantsJson(text, 'stdin');
  } catch (error) {
    lines.push(row(['-', '-', '-', '-', '-', documentError(error)]));
    return { lines, clean: false };
  }
  let clean = true;
  for (const tenant of tenants) {
    const block = tenant.poster;
    if (block === undefined) {
      lines.push(row([tenant.id, '-', '-', 'no_poster', '-', '-']));
    } else if ('invalid' in block) {
      clean = false;
      lines.push(row([tenant.id, '-', '-', 'no', 'poster', '-']));
    } else {
      const loaded = loadStoredProfile(block.brand_profile);
      const stored = block.brand_profile as Record<string, unknown>;
      const raw = Object.hasOwn(stored, 'industry') ? escapedRaw(stored.industry) : '(absent)';
      if (loaded.ok) {
        lines.push(row([tenant.id, raw, loaded.profile.industry ?? 'general', 'yes', '-', '-']));
      } else {
        clean = false;
        lines.push(row([tenant.id, raw, '-', 'no', loaded.paths.join(','), '-']));
      }
    }
  }
  return { lines, clean };
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  if (process.argv.length > 2) {
    console.error('usage: tsx tools/industry-report.ts < tenants.json');
    process.exit(2);
  }
  const report = industryReport(await readStdin());
  process.stdout.write(`${report.lines.join('\n')}\n`);
  process.exitCode = report.clean ? 0 : 1;
}

const entry = process.argv[1] === undefined ? '' : resolve(process.argv[1]);
if (entry === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.error('industry-report: ERROR could not read the tenants document');
    process.exit(1);
  });
}
