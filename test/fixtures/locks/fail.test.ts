import assert from 'node:assert/strict';
import { test } from 'node:test';

test('fixture fail', () => {
  assert.equal(1, 0);
});
