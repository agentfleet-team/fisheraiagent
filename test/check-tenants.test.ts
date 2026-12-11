// tools/check-tenants.ts refuses a tenants document the service would reject
// (agentfleet-team/fisheraiagent#96). It runs as a process; `npm run typecheck`
// checks it through tsconfig.tools.json. Fakes only: no network call.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..');
const SEED = 'LEAK-123';

const run = (input: string, args: string[] = []) =>
  spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'tools', 'check-tenants.ts'), ...args], {
    input,
    encoding: 'utf8',
    timeout: 60000,
    cwd: ROOT,
  });

const doc = (tenant: Record<string, unknown>): string => JSON.stringify({ tenants: [tenant] });
const poster = (brand_profile: unknown) => ({ provider: 'gemini', brand_profile });
const seen = (r: { stdout: string; stderr: string }): string => `${r.stdout}${r.stderr}`;

test('the leak check can fail: a seeded value in output is caught', () => {
  assert.ok(seen({ stdout: `x ${SEED}`, stderr: '' }).includes(SEED));
});

test('a poster block is not checked here: the poster gate owns it', () => {
  const r = run(doc({ id: 'a', poster: { provider: 'openai', brand_profile: {} } }));
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'check-tenants: ok\n');
});

test('a valid document with and without a poster block passes', () => {
  const valid = JSON.stringify({
    tenants: [
      { id: 'a', captions: 'manual', caller: { token_env: 'SOME_ENV_NAME' } },
      { id: 'b', poster: poster({ industry: 'food' }) },
    ],
  });
  const r = run(valid);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'check-tenants: ok\n');
  assert.equal(r.stderr, '');
});

test('a bad captions value fails and names the tenant index and field', () => {
  const r = run(doc({ id: 'a', captions: 'always' }));
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^check-tenants: tenants\[0\]: captions /);
  assert.equal(r.stderr.trimEnd().split('\n').length, 1);
});

test('no document value reaches the output on any failure', () => {
  const docs = [
    doc({ id: 'a', captions: SEED }),
    doc({ id: 'a', caller: { token_env: SEED, token_sha256: 5 } }),
    doc({ id: 'a', gemini_key_env: 7, discord_guild_id: SEED, web_emails: SEED }),
    doc({ id: 'a', captions: 'always', poster: poster({ colours: [SEED], industry: SEED }) }),
    doc({ id: SEED }),
    `{"tenants": ${SEED}`,
  ];
  for (const input of docs) {
    const r = run(input);
    assert.equal(r.status, 1);
    assert.ok(!seen(r).includes(SEED));
  }
});

test('a secret-like token_env value in a valid document is not echoed', () => {
  const r = run(doc({ id: 'a', caller: { token_env: SEED } }));
  assert.equal(r.status, 0);
  assert.ok(!seen(r).includes(SEED));
});

test('a document that is not JSON fails with the parser message', () => {
  const r = run('nope');
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'check-tenants: TENANTS_JSON: not valid JSON\n');
});

test('an extra argument exits 2', () => {
  const r = run(doc({ id: 'a' }), ['--file', 'x']);
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
});

// N1 (fisherivco/allen-ai-os#2573): the typecheck gate must fail when the
// poster imports that the delete removed come back into the deploy caller.
const APP_IMPORT = "import { parseTenantsJson } from '../src/tenants.js';\n";
const BASE_IMPORTS =
  "import { parseTenantsJson } from '../src/poster/tenants.js';\nimport { posterFailurePaths } from './industry-report.js';\n";

const typecheckTree = (caller: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'check-tenants-gate-'));
  try {
    for (const name of ['package.json', 'tsconfig.json', 'tsconfig.tools.json', 'src', 'tools']) {
      cpSync(join(ROOT, name), join(dir, name), { recursive: true });
    }
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');
    writeFileSync(join(dir, 'tools', 'check-tenants.ts'), caller);
    return spawnSync('npm', ['run', '--silent', 'typecheck'], { cwd: dir, encoding: 'utf8', timeout: 120000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test('restoring the deleted poster imports fails the build or typecheck gate', () => {
  const caller = readFileSync(join(ROOT, 'tools', 'check-tenants.ts'), 'utf8');
  assert.ok(caller.includes(APP_IMPORT), 'the caller imports the app parser');
  const green = typecheckTree(caller);
  assert.equal(green.status, 0, `${green.stdout}${green.stderr}`);
  const red = typecheckTree(caller.replace(APP_IMPORT, BASE_IMPORTS));
  assert.notEqual(red.status, 0);
  assert.match(red.stdout + red.stderr, /tools\/check-tenants\.ts\(\d+,\d+\): error TS2307: Cannot find module '\.\.\/src\/poster\/tenants\.js'/);
  assert.match(red.stdout + red.stderr, /error TS2307: Cannot find module '\.\/industry-report\.js'/);
});
