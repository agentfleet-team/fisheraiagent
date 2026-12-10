// tools/check-tenants.ts refuses a tenants document the service would reject
// (agentfleet-team/fisheraiagent#96). It runs as a process: tools/ is outside
// tsconfig. Fakes only: no network call.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

test('a poster block the parser marked invalid fails', () => {
  const r = run(doc({ id: 'a', poster: { provider: 'openai', brand_profile: {} } }));
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'check-tenants: poster profile fails at tenants[0]\n');
});

test('a brand profile that does not load fails and names the tenant index', () => {
  const r = run(doc({ id: 'a', poster: poster({ colours: [SEED] }) }));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^check-tenants: poster profile fails at tenants\[0\]\n$/);
  assert.ok(!seen(r).includes(SEED));
});

test('a secret-like unknown poster key is not echoed', () => {
  const r = run(
    JSON.stringify({
      tenants: [{ id: 'a', caller: { token_env: SEED }, poster: poster({ [SEED]: true }) }],
    }),
  );
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  const lines = r.stderr.split('\n').filter((l) => l !== '');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^check-tenants: poster profile fails at tenants\[0\]$/);
  assert.ok(!seen(r).includes(SEED));
});

test('an all-digit unknown poster key is not echoed', () => {
  const digits = '1234567890';
  const r = run(doc({ id: 'a', caller: { token_env: digits }, poster: poster({ [digits]: true }) }));
  assert.equal(r.status, 1);
  assert.ok(!seen(r).includes(digits));
  assert.equal(r.stderr, 'check-tenants: poster profile fails at tenants[0]\n');
});

test('no document value reaches the output on any failure', () => {
  const docs = [
    doc({ id: 'a', captions: SEED }),
    doc({ id: 'a', caller: { token_env: SEED, token_sha256: 5 } }),
    doc({ id: 'a', gemini_key_env: 7, discord_guild_id: SEED, web_emails: SEED }),
    doc({ id: 'a', poster: poster({ colours: [SEED], industry: SEED }) }),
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
