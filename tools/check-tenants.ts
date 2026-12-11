// Refuses a tenants document that the service would reject (#96).
// Usage: tsx tools/check-tenants.ts < tenants.json
// It reads the document on stdin and runs the app parser (src/tenants.ts).
// Poster blocks are not checked here: the AgentFleet export gate owns them
// (dotfiles#694, #695).
// Exit 0 and `check-tenants: ok` when clean; exit 1 and one stderr line when
// not; exit 2 on extra arguments. Output holds a parser message (index and
// field only).

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TranscriptError } from '../src/errors.js';
import { parseTenantsJson } from '../src/tenants.js';

const FAILED = 'check-tenants: ERROR could not check the tenants document';

// Returns the one-line failure message, or undefined when the document is clean.
export function checkTenants(text: string): string | undefined {
  try {
    parseTenantsJson(text, 'TENANTS_JSON');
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
