import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isolatedGitEnv } from './git-env.js';

// Changelog fragments (Issue #172): each PR adds changes/unreleased/<name>.md;
// scripts/release-changelog.mjs folds them into CHANGELOG.md at release.
const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'release-changelog.mjs');
const REPO = 'https://example.test/o/r';

const BASE = `# Changelog

## [Unreleased]

## [0.2.0] - 2026-11-30

### Added

- Old entry.

### Changed

- Old change.

[Unreleased]: ${REPO}/compare/v0.2.0...HEAD
[0.2.0]: ${REPO}/compare/v0.1.1...v0.2.0
`;

const frag = (cat: string, text: string) => `### ${cat}\n\n${text}\n`;

const scratch = (fragments: Record<string, string>, changelog = BASE) => {
  const root = mkdtempSync(join(tmpdir(), 'fa-changelog-'));
  mkdirSync(join(root, 'changes', 'unreleased'), { recursive: true });
  writeFileSync(join(root, 'CHANGELOG.md'), changelog);
  writeFileSync(join(root, 'changes', 'unreleased', '.gitkeep'), '');
  for (const [name, text] of Object.entries(fragments)) {
    writeFileSync(join(root, 'changes', 'unreleased', name), text);
  }
  return root;
};

const release = (root: string, ...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--root', root, ...args], { encoding: 'utf8', env: isolatedGitEnv() });

const FRAGMENTS = {
  '10.md': frag('Fixed', '- Ten fix (#10).\n  Second line.'),
  '9.md': frag('Added', '- Nine add (#9).'),
  '12.md': frag('Added', '- Twelve add (#12).'),
  'zz-slug.md': frag('Changed', '- Slug change.'),
};

test('release folds fragments into the v0.2.0 section shape and deletes them', () => {
  const root = scratch(FRAGMENTS);
  try {
    const r = release(root, '--version', '0.3.0', '--date', '2026-12-01');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /OK folded 4 fragments into 0\.3\.0/);
    const text = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
    assert.equal(
      text,
      `# Changelog

## [Unreleased]

## [0.3.0] - 2026-12-01

### Added

- Nine add (#9).

- Twelve add (#12).

### Changed

- Slug change.

### Fixed

- Ten fix (#10).
  Second line.

## [0.2.0] - 2026-11-30

### Added

- Old entry.

### Changed

- Old change.

[Unreleased]: ${REPO}/compare/v0.3.0...HEAD
[0.3.0]: ${REPO}/compare/v0.2.0...v0.3.0
[0.2.0]: ${REPO}/compare/v0.1.1...v0.2.0
`,
    );
    assert.deepEqual(readdirSync(join(root, 'changes', 'unreleased')), ['.gitkeep']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('dry-run prints the new changelog and changes nothing', () => {
  const root = scratch(FRAGMENTS);
  try {
    const r = release(root, '--version', '0.3.0', '--date', '2026-12-01', '--dry-run');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /## \[0\.3\.0\] - 2026-12-01/);
    assert.match(r.stderr, /DRY-RUN 4 fragments/);
    assert.equal(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), BASE);
    assert.equal(readdirSync(join(root, 'changes', 'unreleased')).length, 5);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('release refuses bad input and leaves everything in place', () => {
  const cases: Array<[string, Record<string, string>, string[], RegExp]> = [
    ['no version', FRAGMENTS, [], /--version must be/],
    ['v-prefixed version', FRAGMENTS, ['--version', 'v0.3.0'], /--version must be/],
    ['bad date', FRAGMENTS, ['--version', '0.3.0', '--date', '2026-13-45'], /--date must be/],
    ['unknown option', FRAGMENTS, ['--version', '0.3.0', '--bogus'], /usage:/],
    ['existing version', FRAGMENTS, ['--version', '0.2.0'], /already in/],
    ['no fragments', {}, ['--version', '0.3.0'], /nothing to release/],
    ['bad category', { '1.md': frag('Oops', '- x') }, ['--version', '0.3.0'], /unknown category/],
    ['not an entry', { '1.md': '### Added\n\nplain text\n' }, ['--version', '0.3.0'], /must be/],
  ];
  for (const [label, fragments, args, re] of cases) {
    const root = scratch(fragments);
    try {
      const r = release(root, ...args);
      assert.equal(r.status, 2, `${label}: ${r.stdout}`);
      assert.match(r.stderr, re, label);
      assert.equal(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), BASE, label);
      assert.equal(
        readdirSync(join(root, 'changes', 'unreleased')).length,
        Object.keys(fragments).length + 1,
        label,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('text left under [Unreleased] stops the release', () => {
  const root = scratch(FRAGMENTS, BASE.replace('## [Unreleased]\n', '## [Unreleased]\n\n- Stray.\n'));
  try {
    const r = release(root, '--version', '0.3.0');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /move it into a fragment/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('two branches that each add a fragment merge without a conflict', () => {
  const root = mkdtempSync(join(tmpdir(), 'fa-changelog-merge-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], {
      cwd: root,
      encoding: 'utf8',
      env: isolatedGitEnv(),
    });
  try {
    git('init', '-q', '-b', 'main');
    mkdirSync(join(root, 'changes', 'unreleased'), { recursive: true });
    writeFileSync(join(root, 'CHANGELOG.md'), BASE);
    writeFileSync(join(root, 'changes', 'unreleased', '.gitkeep'), '');
    git('add', '-A');
    git('commit', '-qm', 'base');
    for (const [branch, name, cat] of [
      ['one', '1.md', 'Added'],
      ['two', '2.md', 'Fixed'],
    ]) {
      git('checkout', '-q', '-b', branch, 'main');
      writeFileSync(join(root, 'changes', 'unreleased', name), frag(cat, `- Entry ${name}.`));
      git('add', '-A');
      git('commit', '-qm', branch);
    }
    git('checkout', '-q', 'one');
    git('merge', '--no-edit', 'two');
    assert.ok(existsSync(join(root, 'changes', 'unreleased', '1.md')));
    assert.ok(existsSync(join(root, 'changes', 'unreleased', '2.md')));
    const r = release(root, '--version', '0.3.0', '--date', '2026-12-01');
    assert.equal(r.status, 0, r.stderr);
    const text = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
    assert.match(text, /- Entry 1\.md\./);
    assert.match(text, /- Entry 2\.md\./);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
