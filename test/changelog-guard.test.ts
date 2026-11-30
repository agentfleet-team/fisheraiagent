import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';

// Guard for the changelog rule (Issues #120, #172): a pull request that
// changes shipped code (src/, web/, apps/, Dockerfile, openapi.yaml) must add
// a new fragment changes/unreleased/<name>.md with a non-blank line, unless
// the PR carries the no-changelog label. The ci.yml `changelog` job pipes the PR diff into
// scripts/check-changelog.mjs; these tests run the same script against
// fixture diffs generated with `git diff` in a scratch repo.
const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'check-changelog.mjs');
const FIXTURES = join(import.meta.dirname, 'fixtures', 'changelog-guard');

const run = (diff: string, labels = '') =>
  spawnSync(
    process.execPath,
    [
      SCRIPT,
      '--diff',
      join(FIXTURES, diff),
      '--labels',
      labels,
    ],
    { encoding: 'utf8' },
  );

const FAIL_LINE =
  /changelog-guard: FAIL shipped code changed without a changelog fragment/;

test('each shipped path without a changelog entry fails', () => {
  for (const diff of [
    'shipped-src.diff',
    'shipped-web.diff',
    'shipped-apps.diff',
    'shipped-dockerfile.diff',
    'shipped-openapi.diff',
  ]) {
    const r = run(diff);
    assert.equal(r.status, 1, `${diff}: ${r.stderr}`);
    assert.match(r.stderr, FAIL_LINE);
    assert.equal(r.stderr.trim().split('\n').length, 1);
  }
});

test('shipped change with a new fragment passes', () => {
  const r = run('shipped-with-fragment.diff');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK fragment changes\/unreleased\/2\.md added/);
});

test('a blank fragment, an edited old fragment or a misplaced file fails', () => {
  for (const diff of [
    'shipped-blank-fragment.diff',
    'shipped-edited-fragment.diff',
    'shipped-wrong-place.diff',
  ]) {
    const r = run(diff);
    assert.equal(r.status, 1, `${diff}: ${r.stderr}`);
    assert.match(r.stderr, FAIL_LINE);
  }
});

test('docs-only change passes', () => {
  const r = run('docs-only.diff');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK no shipped files changed/);
});

test('no-changelog label passes a shipped change without an entry', () => {
  const r = run('shipped-src.diff', 'ci,no-changelog');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK label no-changelog/);
});

test('an unknown option is a usage error, never a pass', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--bogus'], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /changelog-guard: ERROR usage:/);
});

test('the retired --changelog option is a usage error', () => {
  const r = run('docs-only.diff');
  assert.equal(r.status, 0, r.stderr);
  const old = spawnSync(
    process.execPath,
    [SCRIPT, '--diff', join(FIXTURES, 'docs-only.diff'), '--changelog', 'CHANGELOG.md'],
    { encoding: 'utf8' },
  );
  assert.equal(old.status, 2, old.stderr);
});

// Fixtures below come from real `git diff` with core.quotePath=true, so the
// headers carry C-style quoted paths ("a/src/\351\251\227\350\255\211.ts").
test('a quoted shipped path without a fragment fails', () => {
  const r = run('shipped-quoted-src.diff');
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, FAIL_LINE);
});

test('a quoted shipped path with a quoted fragment passes', () => {
  const r = run('shipped-quoted-with-fragment.diff');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK fragment changes\/unreleased\/驗證\.md added/);
});
