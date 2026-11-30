// Release script for changelog fragments (agentfleet-team/fisheraiagent#172).
//
// Folds every `changes/unreleased/<name>.md` fragment into CHANGELOG.md as a
// new `## [X.Y.Z] - YYYY-MM-DD` section, moves the `[Unreleased]` compare link,
// adds the `[X.Y.Z]` link, and deletes the folded fragments.
//
//   node scripts/release-changelog.mjs --version X.Y.Z [--date YYYY-MM-DD]
//        [--dry-run] [--root <dir>]
//
// A fragment is one file: a first line `### <Category>`, a blank line, then one
// entry (a `- ` bullet with its continuation lines). Sections follow the
// v0.2.0 shape: Added, Changed, Deprecated, Removed, Fixed, Security. Entries
// in a section sort by the leading number of the file name, then by name.
//
// --dry-run prints the new CHANGELOG.md to stdout and changes nothing.
// Exit 0 = done, 2 = usage or input error. Errors print one line to stderr.

import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CATEGORIES = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security'];
const usage =
  'usage: node scripts/release-changelog.mjs --version X.Y.Z [--date YYYY-MM-DD] [--dry-run] [--root <dir>]';

const fail = (msg) => {
  console.error(`release-changelog: ERROR ${msg}`);
  process.exit(2);
};

let version;
let date = new Date().toISOString().slice(0, 10);
let dryRun = false;
let root = '.';
{
  const args = process.argv.slice(2);
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!['--version', '--date', '--dry-run', '--root'].includes(flag)) fail(usage);
    if (seen.has(flag)) fail(usage);
    seen.add(flag);
    if (flag === '--dry-run') {
      dryRun = true;
      continue;
    }
    const val = args[++i];
    if (val === undefined || val.startsWith('--')) fail(usage);
    if (flag === '--version') version = val;
    else if (flag === '--date') date = val;
    else root = val;
  }
}

if (!version || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
  fail(`--version must be MAJOR.MINOR.PATCH without a "v"; ${usage}`);
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
  fail('--date must be a real YYYY-MM-DD date');
}

const changelogPath = join(root, 'CHANGELOG.md');
const dir = join(root, 'changes', 'unreleased');
if (!existsSync(changelogPath)) fail(`cannot read ${changelogPath}`);
if (!existsSync(dir)) fail(`no fragment directory ${dir}`);

const names = readdirSync(dir)
  .filter((n) => n.endsWith('.md'))
  .sort((a, b) => {
    const na = Number.parseInt(a, 10);
    const nb = Number.parseInt(b, 10);
    const ka = Number.isNaN(na) ? Infinity : na;
    const kb = Number.isNaN(nb) ? Infinity : nb;
    return ka - kb || (a < b ? -1 : a > b ? 1 : 0);
  });
if (names.length === 0) fail(`no fragments in ${dir}; nothing to release`);

const byCategory = new Map(CATEGORIES.map((c) => [c, []]));
for (const name of names) {
  const text = readFileSync(join(dir, name), 'utf8').replace(/\s+$/, '');
  const m = /^### ([^\n]+)\n\n(- [\s\S]+)$/.exec(text);
  if (!m) fail(`fragment ${name} must be "### <Category>", a blank line, then a "- " entry`);
  if (!byCategory.has(m[1])) {
    fail(`fragment ${name} has unknown category "${m[1]}" (use ${CATEGORIES.join(', ')})`);
  }
  if (/^#{1,3} /m.test(m[2])) fail(`fragment ${name} must hold one entry and no headings`);
  byCategory.get(m[1]).push(m[2]);
}

const original = readFileSync(changelogPath, 'utf8');
const lines = original.split('\n');
const unreleased = lines.findIndex((l) => /^## \[Unreleased\]/.test(l));
if (unreleased < 0) fail(`no "## [Unreleased]" heading in ${changelogPath}`);
if (new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`, 'm').test(original)) {
  fail(`version ${version} is already in ${changelogPath}`);
}
const linkIdx = lines.findIndex((l) => /^\[Unreleased\]: /.test(l));
const link = linkIdx < 0 ? null : /^\[Unreleased\]: (.+)\/compare\/(v[^.]+\.[^.]+\.[^.]+)\.\.\.HEAD$/.exec(lines[linkIdx]);
if (!link) fail('no "[Unreleased]: <repo>/compare/vPREV...HEAD" link at the end of the changelog');
const [, repo, previous] = link;

const nextHeading = lines.findIndex((l, i) => i > unreleased && /^## /.test(l));
if (lines.slice(unreleased + 1, nextHeading).some((l) => /\S/.test(l))) {
  fail('the [Unreleased] section holds text; move it into a fragment first');
}

const section = [`## [${version}] - ${date}`, ''];
for (const [category, entries] of byCategory) {
  if (entries.length === 0) continue;
  section.push(`### ${category}`, '', entries.join('\n\n'), '');
}

const next = [
  ...lines.slice(0, unreleased + 1),
  '',
  ...section,
  ...lines.slice(unreleased + 1, linkIdx).filter((_, i, a) => i > 0 || a[0] !== ''),
  `[Unreleased]: ${repo}/compare/v${version}...HEAD`,
  `[${version}]: ${repo}/compare/${previous}...v${version}`,
  ...lines.slice(linkIdx + 1),
].join('\n');

if (dryRun) {
  process.stdout.write(next);
  console.error(`release-changelog: DRY-RUN ${names.length} fragments would fold into ${version}`);
  process.exit(0);
}
writeFileSync(changelogPath, next);
for (const name of names) unlinkSync(join(dir, name));
console.log(`release-changelog: OK folded ${names.length} fragments into ${version}`);
