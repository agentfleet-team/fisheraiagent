import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'check-locks.mjs');
const FIXTURES = join(import.meta.dirname, 'fixtures', 'locks');
const ROOT = join(import.meta.dirname, '..');

const run = (args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--root', ROOT, ...args], { encoding: 'utf8' });

test('an unknown option is a usage error, never a pass', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--bogus'], { encoding: 'utf8' });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /locks-guard: ERROR usage:/);
});

test('a registry entry with no tests turns red', () => {
  const r = run([
    '--registry',
    join(FIXTURES, 'registry-empty-tests.json'),
    '--retired',
    join(FIXTURES, 'RETIRED.md'),
    '--no-run',
  ]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /FAIL registry entry "fixture-empty" has no tests/);
});

test('a listed test that is missing turns red', () => {
  const r = run([
    '--registry',
    join(FIXTURES, 'registry-missing.json'),
    '--retired',
    join(FIXTURES, 'RETIRED.md'),
    '--baseline',
    join(FIXTURES, 'registry-missing.json'),
  ]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /FAIL listed test missing:/);
});

test('a listed test that is skipped turns red', () => {
  const r = run([
    '--registry',
    join(FIXTURES, 'registry-skip.json'),
    '--retired',
    join(FIXTURES, 'RETIRED.md'),
    '--baseline',
    join(FIXTURES, 'registry-skip.json'),
  ]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /FAIL listed test skipped:/);
});

test('a listed test that fails turns red', () => {
  const r = run([
    '--registry',
    join(FIXTURES, 'registry-fail.json'),
    '--retired',
    join(FIXTURES, 'RETIRED.md'),
    '--baseline',
    join(FIXTURES, 'registry-fail.json'),
  ]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /FAIL listed test failed:/);
});

test('deleting one registry entry without RETIRED.md turns red', () => {
  const r = run([
    '--registry',
    join(FIXTURES, 'registry-deleted.json'),
    '--retired',
    join(FIXTURES, 'RETIRED.md'),
    '--baseline',
    join(FIXTURES, 'baseline-two.json'),
    '--no-run',
  ]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /FAIL registry lost "dropped" without a RETIRED.md line that cites an owner ruling/);
});

test('deleting one registry entry with an owner ruling in RETIRED.md passes', () => {
  const r = run([
    '--registry',
    join(FIXTURES, 'registry-deleted.json'),
    '--retired',
    join(FIXTURES, 'RETIRED-dropped.md'),
    '--baseline',
    join(FIXTURES, 'baseline-two.json'),
    '--no-run',
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /locks-guard: OK /);
});

test('a listed test that skips CopyJobStore and ImageJobStore turns red', () => {
  const r = run([
    '--registry',
    join(FIXTURES, 'registry-helper-only.json'),
    '--retired',
    join(FIXTURES, 'RETIRED.md'),
    '--baseline',
    join(FIXTURES, 'registry-helper-only.json'),
  ]);
  assert.equal(r.status, 1, `${r.stderr}\n${r.stdout}`);
  assert.match(r.stderr, /FAIL listed test did not use CopyJobStore or ImageJobStore:/);
});

test('a seeded passing registry run stays green', () => {
  const r = run([
    '--registry',
    join(FIXTURES, 'registry-ok.json'),
    '--retired',
    join(FIXTURES, 'RETIRED.md'),
    '--baseline',
    join(FIXTURES, 'registry-ok.json'),
  ]);
  assert.equal(r.status, 0, `${r.stderr}\n${r.stdout}`);
  assert.match(r.stdout, /locks-guard: OK 1 entries, 1 tests/);
});
