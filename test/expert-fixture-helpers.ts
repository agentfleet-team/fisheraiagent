// Fixture helpers for tests that edit a scratch copy of guides/expert/.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bodyOf, sha256Hex } from '../src/poster/guide/checkedbody.js';

export const copyExpertDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'expert-guide-'));
  cpSync(fileURLToPath(new URL('../guides/expert/', import.meta.url)), dir, { recursive: true });
  return dir;
};

// Write a section file and record the sha256 of its body in the fixture's own
// index.json, so an edit tests what the loader reads, not the hash check.
export const writeSection = (dir: string, name: string, text: string): void => {
  writeFileSync(join(dir, name), text);
  const indexPath = join(dir, 'index.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  index.files[name].sha256 = sha256Hex(bodyOf(text));
  writeFileSync(indexPath, JSON.stringify(index, null, 2));
};

// Edit the body of section-<section>.md (for example '2-27') and re-record it.
export const rewrite = (dir: string, section: string, fn: (body: string) => string): void => {
  const name = `section-${section}.md`;
  const text = readFileSync(join(dir, name), 'utf8');
  const body = bodyOf(text);
  writeSection(dir, name, text.slice(0, text.length - body.length) + fn(body));
};
