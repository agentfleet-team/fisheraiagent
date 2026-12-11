import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTenantsJson } from '../../../src/tenants.js';

test('fixture pass', () => {
  const doc = JSON.stringify({ tenants: [{ id: 'fixture', captions: 'manual' }] });
  assert.doesNotThrow(() => parseTenantsJson(doc, 'TENANTS_JSON'));
  assert.throws(() => parseTenantsJson(JSON.stringify({ tenants: [{ id: 'fixture', captions: 'always' }] }), 'TENANTS_JSON'));
});
