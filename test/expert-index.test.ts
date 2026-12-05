// Rule 56: no guide file changes without a test failing. Every section file
// under guides/expert/ has an index.json entry whose sha256 is the hash of its
// body (every byte after the closing front-matter fence), and the reverse.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bodyOf, checkedBody, loadIndexFiles, sha256Hex, type ExpertIndexFiles } from '../src/poster/guide/checkedbody.js';
import { copyExpertDir, rewrite } from './expert-fixture-helpers.js';

const REPO_DIR = fileURLToPath(new URL('../guides/expert/', import.meta.url));

// The problems with one guide directory, each naming the file.
function indexProblems(dir: string): string[] {
  const files: ExpertIndexFiles = loadIndexFiles(dir);
  const onDisk = readdirSync(dir).filter((f) => /^section-.*\.md$/.test(f)).sort();
  const problems: string[] = [];
  for (const file of onDisk) {
    if (files[file] === undefined) problems.push(`${file}: no index.json entry`);
    else if (sha256Hex(bodyOf(readFileSync(join(dir, file), 'utf8'))) !== files[file].sha256) problems.push(`${file}: body differs from its recorded sha256`);
  }
  for (const file of Object.keys(files)) if (!onDisk.includes(file)) problems.push(`${file}: index.json entry without a file`);
  return problems;
}

test('rule 56: every guides/expert section matches index.json, and no entry lacks a file', () => {
  assert.ok(readdirSync(REPO_DIR).filter((f) => /^section-.*\.md$/.test(f)).length >= 35, 'the scan sees the section files');
  assert.deepEqual(indexProblems(REPO_DIR), []);
});

test('rule 56: the check fails and names the file for each kind of drift', () => {
  for (const name of ['section-2-22.md', 'section-2-3.md', 'section-2-6.md']) {
    const dir = copyExpertDir();
    const path = join(dir, name);
    writeFileSync(path, `${readFileSync(path, 'utf8')}\nA hand edit.\n`);
    assert.deepEqual(indexProblems(dir), [`${name}: body differs from its recorded sha256`]);
  }
  const extra = copyExpertDir();
  writeFileSync(join(extra, 'section-9-9.md'), '---\nheading: x\n---\nbody\n');
  assert.deepEqual(indexProblems(extra), ['section-9-9.md: no index.json entry']);
  const orphan = copyExpertDir();
  const indexPath = join(orphan, 'index.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  index.files['section-9-8.md'] = { sha256: '0'.repeat(64) };
  writeFileSync(indexPath, JSON.stringify(index));
  assert.deepEqual(indexProblems(orphan), ['section-9-8.md: index.json entry without a file']);
});

test('rule 56: a tail after a new fence line appended to any section fails the index test and checkedBody', () => {
  for (const file of Object.keys(loadIndexFiles(REPO_DIR))) {
    const dir = copyExpertDir();
    const path = join(dir, file);
    const text = `${readFileSync(path, 'utf8')}\n---\nAn appended tail.\n`;
    writeFileSync(path, text);
    assert.deepEqual(indexProblems(dir), [`${file}: body differs from its recorded sha256`]);
    assert.throws(() => checkedBody(file, text, loadIndexFiles(REPO_DIR)), /differs from its recorded sha256/, file);
  }
});

test('rule 56: the control: rewrite re-records the hash, so a re-recorded edit passes the index check', () => {
  const dir = copyExpertDir();
  rewrite(dir, '2-22', (b) => `${b}\nA recorded edit.\n`);
  assert.deepEqual(indexProblems(dir), []);
});
