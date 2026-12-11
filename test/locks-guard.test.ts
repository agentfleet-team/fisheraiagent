import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { isolatedGitEnv } from './git-env.js';

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'check-locks.mjs');
const FIXTURES = join(import.meta.dirname, 'fixtures', 'locks');
const ROOT = join(import.meta.dirname, '..');

const run = (args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--root', ROOT, ...args], { encoding: 'utf8', env: isolatedGitEnv() });

test('an unknown option is a usage error, never a pass', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--bogus'], { encoding: 'utf8', env: isolatedGitEnv() });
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
  // The repository holds no job store after the poster move (fisherivco/allen-ai-os#2573),
  // so the green path uses an empty registry: no listed test can reach CopyJobStore or ImageJobStore.
  const r = run([
    '--registry',
    join(FIXTURES, 'registry-empty.json'),
    '--retired',
    join(FIXTURES, 'RETIRED.md'),
    '--baseline',
    join(FIXTURES, 'registry-empty.json'),
  ]);
  assert.equal(r.status, 0, `${r.stderr}\n${r.stdout}`);
  assert.match(r.stdout, /locks-guard: OK 0 entries, 0 tests/);
});

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

// Per-test rule (agentfleet-team/fisheraiagent#290, rule 56): no locked test silently disappears.
type LockTest = { file: string; name: string; renamed_from?: unknown };
type LockEntry = { id: string; source: string; tests: LockTest[] };

const F = 'test/fixtures/locks/pass.test.ts';
const lt = (name: string, extra: Partial<LockTest> = {}): LockTest => ({ file: F, name, ...extra });
const entry = (id: string, tests: LockTest[]): LockEntry => ({ id, source: '#290', tests });

const withDir = <T>(fn: (dir: string) => T): T => {
  const dir = mkdtempSync(join(tmpdir(), 'locks-290-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const runPair = (
  now: LockEntry[],
  base: LockEntry[],
  retired = '# Retired\n',
  extra: string[] = ['--no-run'],
) =>
  withDir((dir) => {
    writeFileSync(join(dir, 'now.json'), JSON.stringify({ schema: 'locks.v1', entries: now }));
    writeFileSync(join(dir, 'base.json'), JSON.stringify({ schema: 'locks.v1', entries: base }));
    writeFileSync(join(dir, 'RETIRED.md'), retired);
    return run([
      '--registry',
      join(dir, 'now.json'),
      '--baseline',
      join(dir, 'base.json'),
      '--retired',
      join(dir, 'RETIRED.md'),
      ...extra,
    ]);
  });

test('a test dropped from an entry turns red and names the entry and the test', () => {
  const r = runPair([entry('e', [lt('t1')])], [entry('e', [lt('t1'), lt('t2')])]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /FAIL entry "e" lost .*:: t2 \(2 -> 1 tests\)/);
});

test('every dropped test is reported, not only the first', () => {
  const r = runPair([entry('e', [lt('t1')])], [entry('e', [lt('t1'), lt('t2'), lt('t3')])]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /:: t2 /);
  assert.match(r.stderr, /:: t3 /);
});

test('a net loss with a test-level RETIRED.md line passes silently', () => {
  const retired = '- `e` `t2`: owner ruling 2026-12-05, fixture.\n';
  const r = runPair([entry('e', [lt('t1')])], [entry('e', [lt('t1'), lt('t2')])], retired);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /REPORT/);
});

test('a test-level RETIRED.md line without the test name does not cover the loss', () => {
  const retired = '- `e` `other`: owner ruling 2026-12-05, fixture.\n';
  const r = runPair([entry('e', [lt('t1')])], [entry('e', [lt('t1'), lt('t2')])], retired);
  assert.equal(r.status, 1, r.stderr);
});

test('an appended test is silent', () => {
  const r = runPair([entry('e', [lt('t1'), lt('t2')])], [entry('e', [lt('t1')])]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /REPORT/);
});

test('a 1-for-1 rename without renamed_from is reported with the old name', () => {
  const r = runPair([entry('e', [lt('t1b')])], [entry('e', [lt('t1')])]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /locks-guard: REPORT entry "e" replaced .*:: t1 \(1 -> 1 tests\)/);
});

test('dropping one test and adding a weak one is reported, never silent', () => {
  const r = runPair([entry('e', [lt('t1'), lt('weak')])], [entry('e', [lt('t1'), lt('t2')])]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /REPORT entry "e" replaced .*:: t2 /);
});

test('a rename recorded with renamed_from is silent', () => {
  const r = runPair([entry('e', [lt('t1b', { renamed_from: 't1' })])], [entry('e', [lt('t1')])]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /REPORT/);
  assert.match(r.stdout, /locks-guard: OK /);
});

test('renamed_from does not cover a test of another file', () => {
  const moved = { file: 'test/fixtures/locks/fail.test.ts', name: 't1b', renamed_from: 't1' };
  const r = runPair([entry('e', [moved])], [entry('e', [lt('t1')])]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /REPORT entry "e" replaced .*:: t1 /);
});

test('renamed_from naming a test still listed turns red', () => {
  const r = runPair([entry('e', [lt('t1'), lt('t1b', { renamed_from: 't1' })])], [entry('e', [lt('t1')])]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /renamed_from names a test still listed/);
});

test('a malformed renamed_from is a schema error', () => {
  for (const bad of ['', '  ', 5, 't1b']) {
    const r = runPair([entry('e', [lt('t1b', { renamed_from: bad })])], [entry('e', [lt('t1')])]);
    assert.equal(r.status, 2, `${JSON.stringify(bad)}: ${r.stderr}`);
  }
});

test('a dropped entry is not covered by a RETIRED.md line for a longer id', () => {
  const retired = '- `x-v2`: owner ruling 2026-12-05, fixture.\n';
  const r = runPair([entry('kept', [lt('t')])], [entry('kept', [lt('t')]), entry('x', [lt('t')])], retired);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /FAIL registry lost "x"/);
});

test('a dropped entry with the exact backticked id and owner ruling passes', () => {
  const retired = '- `x-v2`: owner ruling 2026-12-05, other.\n- `x`: owner ruling 2026-12-05, fixture.\n';
  const r = runPair([entry('kept', [lt('t')])], [entry('kept', [lt('t')]), entry('x', [lt('t')])], retired);
  assert.equal(r.status, 0, r.stderr);
});

test('a RETIRED.md line that is not a list item does not retire an entry', () => {
  const retired = '`x`: owner ruling 2026-12-05, prose line.\n';
  const r = runPair([entry('kept', [lt('t')])], [entry('kept', [lt('t')]), entry('x', [lt('t')])], retired);
  assert.equal(r.status, 1, r.stderr);
});

test('a git ref that does not resolve is an error, never a pass', () => {
  const r = run([
    '--registry',
    join(FIXTURES, 'registry-ok.json'),
    '--retired',
    join(FIXTURES, 'RETIRED.md'),
    '--git-ref',
    'origin/does-not-exist',
    '--no-run',
  ]);
  assert.equal(r.status, 2, `${r.stderr}\n${r.stdout}`);
  assert.match(r.stderr, /--git-ref origin\/does-not-exist does not resolve/);
});

test('a resolving ref that lacks the registry file gives an empty baseline', () => {
  const r = withDir((dir) => {
    const git = (...args: string[]) =>
      spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: dir, encoding: 'utf8', env: isolatedGitEnv() });
    assert.equal(git('init', '-q').status, 0);
    assert.equal(git('commit', '-q', '--allow-empty', '-m', 'empty').status, 0);
    return spawnSync(
      process.execPath,
      [
        SCRIPT,
        '--root',
        dir,
        '--registry',
        join(FIXTURES, 'registry-ok.json'),
        '--retired',
        join(FIXTURES, 'RETIRED.md'),
        '--git-ref',
        'HEAD',
        '--no-run',
      ],
      { encoding: 'utf8', env: isolatedGitEnv() },
    );
  });
  assert.equal(r.status, 0, `${r.stderr}\n${r.stdout}`);
  assert.match(r.stdout, /locks-guard: OK /);
});
