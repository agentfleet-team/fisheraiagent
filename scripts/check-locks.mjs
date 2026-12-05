import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = join(HERE, '..');

const usage =
  'usage: node scripts/check-locks.mjs [--registry <path>] [--retired <path>] [--baseline <path>] [--root <path>] [--git-ref <ref>] [--no-run]';

const out = (msg, code) => {
  (code === 0 ? console.log : console.error)(`locks-guard: ${msg}`);
  process.exit(code);
};
const err = (msg) => out(`ERROR ${msg}`, 2);

let registryPath;
let retiredPath;
let baselinePath;
let root = DEFAULT_ROOT;
let gitRef = 'origin/main';
let runTests = true;
{
  const args = process.argv.slice(2);
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--no-run') {
      if (seen.has(flag)) err(usage);
      seen.add(flag);
      runTests = false;
      continue;
    }
    if (!['--registry', '--retired', '--baseline', '--root', '--git-ref'].includes(flag)) {
      err(usage);
    }
    if (seen.has(flag)) err(usage);
    seen.add(flag);
    const val = args[++i];
    if (val === undefined || val.startsWith('--')) err(usage);
    if (flag === '--registry') registryPath = val;
    else if (flag === '--retired') retiredPath = val;
    else if (flag === '--baseline') baselinePath = val;
    else if (flag === '--root') root = val;
    else gitRef = val;
  }
}

root = resolve(root);
registryPath = resolve(root, registryPath ?? join('test', 'locks', 'registry.json'));
retiredPath = resolve(root, retiredPath ?? join('test', 'locks', 'RETIRED.md'));

const loadJson = (path, label) => {
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    err(`cannot read ${label} ${path}`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    err(`cannot parse ${label} ${path}`);
  }
};

const parseRegistry = (data, label) => {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    err(`${label} must be an object`);
  }
  if (!Array.isArray(data.entries)) err(`${label} needs an entries array`);
  const ids = new Set();
  const entries = [];
  for (const row of data.entries) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      err(`${label} entry must be an object`);
    }
    const id = row.id;
    const source = row.source;
    const tests = row.tests;
    if (typeof id !== 'string' || id.trim() === '') err(`${label} entry needs a non-empty id`);
    if (ids.has(id)) err(`${label} repeats id ${id}`);
    ids.add(id);
    if (typeof source !== 'string' || source.trim() === '') err(`${label} entry ${id} needs a source`);
    if (!Array.isArray(tests) || tests.length === 0) {
      out(`FAIL registry entry "${id}" has no tests`, 1);
    }
    const listed = [];
    for (const t of tests) {
      if (t === null || typeof t !== 'object' || Array.isArray(t)) {
        err(`${label} entry ${id} has a test that is not an object`);
      }
      if (typeof t.file !== 'string' || t.file.trim() === '' || typeof t.name !== 'string' || t.name.trim() === '') {
        err(`${label} entry ${id} needs file and name on every test`);
      }
      const renamedFrom = t.renamed_from;
      if (renamedFrom !== undefined) {
        if (typeof renamedFrom !== 'string' || renamedFrom.trim() === '') {
          err(`${label} entry ${id} has renamed_from that is not a non-empty string`);
        }
        if (renamedFrom === t.name) err(`${label} entry ${id} has renamed_from equal to its own name: ${t.name}`);
      }
      listed.push({ file: t.file, name: t.name, renamedFrom });
    }
    entries.push({ id, source, tests: listed });
  }
  return entries;
};

const current = parseRegistry(loadJson(registryPath, 'registry'), 'registry');

let retiredText = '';
try {
  retiredText = readFileSync(retiredPath, 'utf8');
} catch {
  err(`cannot read retired list ${retiredPath}`);
}

// A RETIRED.md line counts only when it is a list item, cites an owner ruling
// and carries every wanted token as an exact backticked span (never a substring).
const retiredTokens = [];
for (const line of retiredText.split('\n')) {
  if (!/^\s*[-*]\s/.test(line) || !/owner ruling/i.test(line)) continue;
  retiredTokens.push(new Set([...line.matchAll(/`([^`]+)`/g)].map((m) => m[1])));
}
const retiredCites = (...tokens) => retiredTokens.some((set) => tokens.every((t) => set.has(t)));

const loadBaseline = () => {
  if (baselinePath !== undefined) {
    if (!existsSync(baselinePath)) err(`cannot read baseline ${baselinePath}`);
    return parseRegistry(loadJson(baselinePath, 'baseline'), 'baseline');
  }
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (git(['rev-parse', '--verify', '--quiet', `${gitRef}^{commit}`]).status !== 0) {
    err(`--git-ref ${gitRef} does not resolve to a commit`);
  }
  const shown = git(['show', `${gitRef}:test/locks/registry.json`]);
  if (shown.status !== 0) {
    const listing = git(['ls-tree', '--name-only', gitRef, '--', 'test/locks/registry.json']);
    if (listing.status === 0 && listing.stdout.trim() === '') return [];
    err(`cannot read test/locks/registry.json from ${gitRef}`);
  }
  try {
    return parseRegistry(JSON.parse(shown.stdout), 'baseline');
  } catch {
    err(`cannot parse baseline from ${gitRef}`);
  }
};

const testKey = (t) => `${t.file}\u0000${t.name}`;

// Rule 56: no locked test silently disappears. Tests are identified by exact
// (file, name). Returns { fails, reports } for every baseline entry still present.
const compareTests = (currentEntries, baselineEntries) => {
  const fails = [];
  const reports = [];
  const byId = new Map(currentEntries.map((e) => [e.id, e]));
  for (const entry of currentEntries) {
    const listedKeys = new Set(entry.tests.map(testKey));
    for (const t of entry.tests) {
      if (t.renamedFrom !== undefined && listedKeys.has(testKey({ file: t.file, name: t.renamedFrom }))) {
        fails.push(`FAIL entry "${entry.id}" renamed_from names a test still listed: ${t.file} :: ${t.renamedFrom}`);
      }
    }
  }
  for (const base of baselineEntries) {
    const now = byId.get(base.id);
    if (now === undefined) continue;
    const nowKeys = new Set(now.tests.map(testKey));
    const recorded = new Set(
      now.tests.filter((t) => t.renamedFrom !== undefined).map((t) => testKey({ file: t.file, name: t.renamedFrom })),
    );
    const netLoss = now.tests.length < base.tests.length;
    for (const lost of base.tests) {
      const key = testKey(lost);
      if (nowKeys.has(key) || recorded.has(key)) continue;
      if (retiredCites(base.id, lost.name)) continue;
      if (netLoss) {
        fails.push(
          `FAIL entry "${base.id}" lost ${lost.file} :: ${lost.name} (${base.tests.length} -> ${now.tests.length} tests) without a RETIRED.md line that cites the entry id, the test name and an owner ruling`,
        );
      } else {
        reports.push(
          `REPORT entry "${base.id}" replaced ${lost.file} :: ${lost.name} (${base.tests.length} -> ${now.tests.length} tests)`,
        );
      }
    }
  }
  return { fails, reports };
};

const baseline = loadBaseline();
const currentIds = new Set(current.map((e) => e.id));
const failures = [];
for (const row of baseline) {
  if (currentIds.has(row.id)) continue;
  if (!retiredCites(row.id)) {
    failures.push(`FAIL registry lost "${row.id}" without a RETIRED.md line that cites an owner ruling`);
  }
}
const compared = compareTests(current, baseline);
failures.push(...compared.fails);
if (failures.length > 0) {
  console.error(failures.map((f) => `locks-guard: ${f}`).join('\n'));
  process.exit(1);
}
for (const line of compared.reports) console.log(`locks-guard: ${line}`);

if (!runTests) {
  out(`OK ${current.length} entries (no-run)`, 0);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const parseTap = (text) => {
  const results = [];
  for (const line of text.split('\n')) {
    const m = /^(not )?ok \d+ - (.*)$/.exec(line);
    if (!m) continue;
    let name = m[2];
    let skip = false;
    const hash = name.lastIndexOf(' # ');
    if (hash >= 0) {
      const dir = name.slice(hash + 3);
      name = name.slice(0, hash);
      skip = /^(SKIP|TODO)\b/i.test(dir);
    }
    name = name.replace(/\\(.)/g, '$1');
    results.push({ name, ok: !m[1], skip });
  }
  return results;
};

const matchTap = (listed, tapName) =>
  tapName === listed || tapName.endsWith(listed) || tapName.includes(listed);

const parseSeamTrace = (text) => {
  const byName = new Map();
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/^#\s*/, '');
    if (!line.startsWith('LOCK_SEAM_B64 ')) continue;
    try {
      const obj = JSON.parse(Buffer.from(line.slice('LOCK_SEAM_B64 '.length).trim(), 'base64').toString('utf8'));
      if (typeof obj.name === 'string') {
        const prev = byName.get(obj.name) ?? { copy: 0, image: 0 };
        byName.set(obj.name, { copy: prev.copy + (obj.copy ?? 0), image: prev.image + (obj.image ?? 0) });
      }
    } catch {
      // ignore malformed diagnostic lines
    }
  }
  return byName;
};

const PROBE = resolve(HERE, 'lock-seam-probe.mjs');

const byFile = new Map();
for (const entry of current) {
  for (const t of entry.tests) {
    const list = byFile.get(t.file) ?? [];
    list.push({ ...t, id: entry.id });
    byFile.set(t.file, list);
  }
}

let ran = 0;
for (const [file, listed] of byFile) {
  const abs = resolve(root, file);
  if (!existsSync(abs)) {
    out(`FAIL listed test missing: ${file} :: ${listed[0].name}`, 1);
  }
  const unique = [...new Map(listed.map((t) => [t.name, t])).values()];
  const pattern = unique.map((t) => `^${escapeRe(t.name)}$`).join('|');
  const env = { ...process.env };
  // node:test sets these on children; the inner runner then emits no TAP rows.
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_TEST_WORKER_ID;
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--import',
      PROBE,
      '--test',
      '--test-concurrency=1',
      '--test-reporter',
      'tap',
      '--test-name-pattern',
      pattern,
      abs,
    ],
    { cwd: root, encoding: 'utf8', env, maxBuffer: 20 * 1024 * 1024 },
  );
  const tap = `${result.stdout}\n${result.stderr}`;
  const parsed = parseTap(tap);
  const seams = parseSeamTrace(tap);
  for (const t of unique) {
    const hits = parsed.filter((p) => matchTap(t.name, p.name));
    if (hits.length === 0) {
      out(`FAIL listed test missing: ${file} :: ${t.name}`, 1);
    }
    if (hits.some((p) => p.skip)) {
      out(`FAIL listed test skipped: ${file} :: ${t.name}`, 1);
    }
    if (hits.some((p) => !p.ok)) {
      out(`FAIL listed test failed: ${file} :: ${t.name}`, 1);
    }
    const seam = seams.get(t.name);
    if (!seam || seam.copy + seam.image === 0) {
      out(`FAIL listed test did not use CopyJobStore or ImageJobStore: ${file} :: ${t.name}`, 1);
    }
    ran += 1;
  }
}

out(`OK ${current.length} entries, ${ran} tests`, 0);
