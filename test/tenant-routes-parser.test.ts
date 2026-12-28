import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { parseTenantsJson } from '../src/tenants.js';

const MUSE_TOKEN = 'fixture-routes-muse-secret';
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

test('A5: each wrong shape of routes is refused at load', () => {
  const doc = (routes: unknown) =>
    JSON.stringify({ tenants: [{ id: 'muse', caller: { token_sha256: digest(MUSE_TOKEN) }, routes }] });
  const wrong: [string, unknown][] = [
    ['a string', 'x_read'],
    ['an object', { x_read: true }],
    ['a number', 1],
    ['null', null],
    ['an empty list', []],
    ['an unknown name', ['x_read', 'transcripts']],
    ['a name with other case', ['X_READ']],
    ['a name with a space', [' x_read']],
    ['a name twice', ['x_read', 'x_read']],
    ['a non-string member', ['x_read', 7]],
    ['a null member', [null]],
    ['a list in a list', [['x_read']]],
  ];
  for (const [label, routes] of wrong) {
    assert.throws(
      () => parseTenantsJson(doc(routes), 'test'),
      (err: unknown) =>
        err instanceof Error && 'code' in err && err.code === 'invalid_config' && /tenants\[0\]: routes must be/.test(err.message),
      label,
    );
  }
  const [parsed] = parseTenantsJson(doc(['x_read', 'jobs', 'messages']), 'test');
  assert.deepEqual(parsed.routes, ['x_read', 'jobs', 'messages']);
  const [open] = parseTenantsJson(JSON.stringify({ tenants: [{ id: 'open' }] }), 'test');
  assert.equal('routes' in open, false);
});
