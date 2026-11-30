// Changelog guard (agentfleet-team/fisheraiagent#120): a pull request that
// changes shipped code (src/, web/, apps/, Dockerfile, openapi.yaml) must add
// a new changelog fragment, `changes/unreleased/<name>.md` with at least one
// non-blank line (agentfleet-team/fisheraiagent#172), unless the PR carries the
// `no-changelog` label. scripts/release-changelog.mjs folds the fragments into
// CHANGELOG.md at release, so parallel PRs never edit the same file.
//
// Inputs (the CI job computes them; this script holds only the logic):
//   --diff <path|->     unified diff of the PR (default: stdin)
//   --labels <csv>      comma-separated PR label names
//
// Exit 0 = pass, 1 = shipped code changed without a fragment,
// 2 = usage or input error. Every outcome prints exactly one line.

import { readFileSync } from 'node:fs';

const SHIPPED = [/^(?:src|web|apps)\//, /^(?:Dockerfile|openapi\.yaml)$/];

const usage =
  'usage: node scripts/check-changelog.mjs [--diff <path|->] [--labels <csv>]';

const out = (msg, code) => {
  (code === 0 ? console.log : console.error)(`changelog-guard: ${msg}`);
  process.exit(code);
};
const err = (msg) => out(`ERROR ${msg}`, 2);

let diffPath = '-';
let labels = '';
{
  const args = process.argv.slice(2);
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!['--diff', '--labels'].includes(flag)) err(`${usage}`);
    if (seen.has(flag)) err(`${usage}`);
    seen.add(flag);
    const val = args[++i];
    if (val === undefined || val.startsWith('--')) err(`${usage}`);
    if (flag === '--diff') diffPath = val;
    else labels = val;
  }
}

let diff;
try {
  diff = readFileSync(diffPath === '-' ? 0 : diffPath, 'utf8');
} catch {
  err(`cannot read diff ${diffPath}`);
}

// Split the unified diff into per-file blocks with their non-blank added lines.
const blocks = [];
let cur = null;
let newLine = NaN;
for (const line of diff.split('\n')) {
  const header = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
  if (header) {
    cur = { a: header[1], b: header[2], isNew: false, added: [] };
    blocks.push(cur);
    newLine = NaN;
    continue;
  }
  if (cur && line.startsWith('new file mode ')) cur.isNew = true;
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

const FRAGMENT = /^changes\/unreleased\/[^/]+\.md$/;
const fragment = blocks.find(
  (b) => FRAGMENT.test(b.b) && b.isNew && b.added.length > 0,
);
if (fragment) out(`OK fragment ${fragment.b} added`, 0);
out(
  `FAIL shipped code changed without a changelog fragment (files: ${shipped.join(', ')}); add changes/unreleased/<name>.md or label the PR "no-changelog"`,
  1,
);
