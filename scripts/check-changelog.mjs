// Changelog guard (agentfleet-team/fisheraiagent#120): a pull request that
// changes shipped code (src/, web/, apps/, Dockerfile, openapi.yaml) must add
// a non-blank line to the CHANGELOG [Unreleased] section, unless the PR
// carries the `no-changelog` label.
//
// Inputs (the CI job computes them; this script holds only the logic):
//   --diff <path|->     unified diff of the PR (default: stdin)
//   --changelog <path>  CHANGELOG.md at the PR head (default: CHANGELOG.md)
//   --labels <csv>      comma-separated PR label names
//
// Exit 0 = pass, 1 = shipped code changed without an Unreleased entry,
// 2 = usage or input error. Every outcome prints exactly one line.

import { readFileSync } from 'node:fs';

const SHIPPED = [/^(?:src|web|apps)\//, /^(?:Dockerfile|openapi\.yaml)$/];

const usage =
  'usage: node scripts/check-changelog.mjs [--diff <path|->] [--changelog <path>] [--labels <csv>]';

const out = (msg, code) => {
  (code === 0 ? console.log : console.error)(`changelog-guard: ${msg}`);
  process.exit(code);
};
const err = (msg) => out(`ERROR ${msg}`, 2);

let diffPath = '-';
let changelogPath = 'CHANGELOG.md';
let labels = '';
{
  const args = process.argv.slice(2);
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!['--diff', '--changelog', '--labels'].includes(flag)) err(`${usage}`);
    if (seen.has(flag)) err(`${usage}`);
    seen.add(flag);
    const val = args[++i];
    if (val === undefined || val.startsWith('--')) err(`${usage}`);
    if (flag === '--diff') diffPath = val;
    else if (flag === '--changelog') changelogPath = val;
    else labels = val;
  }
}

let diff;
try {
  diff = readFileSync(diffPath === '-' ? 0 : diffPath, 'utf8');
} catch {
  err(`cannot read diff ${diffPath}`);
}

// Split the unified diff into per-file blocks and, inside each hunk, the
// new-file line numbers of non-blank added lines.
const blocks = [];
let cur = null;
let newLine = NaN;
for (const line of diff.split('\n')) {
  const header = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
  if (header) {
    cur = { a: header[1], b: header[2], added: [] };
    blocks.push(cur);
    newLine = NaN;
    continue;
  }
  const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
  if (hunk) {
    newLine = Number(hunk[1]);
    continue;
  }
  if (!cur || Number.isNaN(newLine)) continue;
  if (line.startsWith('+')) {
    if (/\S/.test(line.slice(1))) cur.added.push(newLine);
    newLine++;
  } else if (line.startsWith(' ')) {
    newLine++;
  }
}

const changed = new Set(blocks.flatMap((b) => [b.a, b.b]));

if (labels.split(',').map((l) => l.trim()).includes('no-changelog')) {
  out('OK label no-changelog set', 0);
}

const shipped = [...changed].filter((p) => SHIPPED.some((re) => re.test(p)));
if (shipped.length === 0) out('OK no shipped files changed', 0);

const changelog = blocks.find(
  (b) => b.a === 'CHANGELOG.md' || b.b === 'CHANGELOG.md',
);
const unreleasedHit = () => {
  if (!changelog || changelog.added.length === 0) return false;
  let text;
  try {
    text = readFileSync(changelogPath, 'utf8');
  } catch {
    err(`cannot read changelog ${changelogPath}`);
  }
  let start = -1;
  let end = Infinity;
  for (const [i, l] of text.split('\n').entries()) {
    if (start < 0) {
      if (/^## \[Unreleased\]/.test(l)) start = i + 1;
    } else if (/^## /.test(l)) {
      end = i + 1;
      break;
    }
  }
  if (start < 0) err(`no "## [Unreleased]" section in ${changelogPath}`);
  return changelog.added.some((n) => n > start && n < end);
};

if (unreleasedHit()) out('OK CHANGELOG [Unreleased] updated', 0);
out(
  `FAIL shipped code changed without a CHANGELOG [Unreleased] entry (files: ${shipped.join(', ')}); add an entry or label the PR "no-changelog"`,
  1,
);
