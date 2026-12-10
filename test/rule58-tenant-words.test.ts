import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { tenantHit } from './tenant-words.js';

const root = fileURLToPath(new URL('../', import.meta.url));

test('tenant-word scan can fail on Latin tokens and CJK substrings', () => {
  for (const [seed, text] of [['probe42', 'A PROBE42-token'], ['試寫', '今晚相約試寫。'], ['試寫紙', '今晚試寫紙張'], ['試寫紙張', '今晚試寫紙張。']]) {
    const hashes = new Set([createHash('sha256').update(seed).digest('hex')]);
    assert.equal(tenantHit(text, hashes), seed);
    assert.equal(tenantHit('ordinary vocabulary', hashes), undefined);
  }
});

test('repository text contains no tenant words', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const hits: string[] = [];
  for (const file of new Set(files)) {
    const bytes = readFileSync(new URL(file, new URL('../', import.meta.url)));
    if (bytes.includes(0)) continue;
    for (const [line, text] of bytes.toString('utf8').split('\n').entries()) {
      if (tenantHit(text) !== undefined) hits.push(`${file}:${line + 1}`);
    }
  }
  assert.deepEqual(hits, [], hits.join('\n'));
});
