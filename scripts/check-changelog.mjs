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

// Git writes a path with unusual bytes (core.quotePath) as a C-style quoted
// string: "a/changes/unreleased/\351\251\227.md". Decode one quoted token
// at the start of `text`; return [path, rest] or null.
const ESC = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, '"': 34, '\\': 92 };
const readQuoted = (text) => {
  if (!text.startsWith('"')) return null;
  const bytes = [];
  let i = 1;
  while (i < text.length && text[i] !== '"') {
    if (text[i] === '\\') {
      const oct = /^[0-3][0-7]{2}/.exec(text.slice(i + 1, i + 4));
      if (oct) {
        bytes.push(parseInt(oct[0], 8));
        i += 4;
      } else if (text[i + 1] in ESC) {
        bytes.push(ESC[text[i + 1]]);
        i += 2;
      } else return null;
    } else {
      const ch = String.fromCodePoint(text.codePointAt(i));
      bytes.push(...Buffer.from(ch, 'utf8'));
      i += ch.length;
    }
  }
  if (text[i] !== '"') return null;
  return [Buffer.from(bytes).toString('utf8'), text.slice(i + 1)];
};

// Parse `diff --git a/<old> b/<new>` where either path may be quoted.
const parseHeader = (line) => {
  if (!line.startsWith('diff --git ')) return null;
  const rest = line.slice('diff --git '.length);
  let a;
  let tail;
  const q = readQuoted(rest);
  if (q) {
    [a, tail] = q;
    tail = tail.replace(/^ /, '');
  } else {
    const m = /^(a\/.+?) (?:b\/|")/.exec(rest);
    if (!m) return null;
    const qi = rest.indexOf(' "b/');
    if (qi > 0 && !rest.slice(0, qi).includes(' b/')) {
      a = rest.slice(0, qi);
      tail = rest.slice(qi + 1);
    } else {
      const u = /^(a\/.+) (b\/.+)$/.exec(rest);
      if (!u) return null;
      [, a, tail] = u;
    }
  }
  const b = readQuoted(tail)?.[0] ?? tail;
  if (!a.startsWith('a/') || !b.startsWith('b/')) return null;
  return { a: a.slice(2), b: b.slice(2) };
};

// Split the unified diff into per-file blocks with their non-blank added lines.
const blocks = [];
let cur = null;
let newLine = NaN;
for (const line of diff.split('\n')) {
  const header = parseHeader(line);
  if (header) {
    cur = { a: header.a, b: header.b, isNew: false, added: [] };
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
