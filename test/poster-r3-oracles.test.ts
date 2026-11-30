import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { checkDraft } from '../src/poster/check.ts';
import { OWNER_LF8 } from '../src/poster/guide/expert.ts';
import { buildScorePrompt } from '../src/poster/score.ts';

const f = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const [first, ...rest] = f.model_output.versions;

function ships(headline: string, echo: boolean): boolean {
  const result = checkDraft(JSON.stringify({ ...f.model_output, versions: [{ ...first, headline }, ...rest] }), {
    brief: f.brief + (echo ? ' ' + headline : ''),
    brandText: f.brand_text,
    givenPurpose: f.purpose,
  });
  return result.ok || result.kind === 'advisory';
}

test('F1: a strategy label is refused even when the brief holds it; ordinary phrases pass', () => {
  const failures: unknown[] = [];
  for (const label of ['生命原力一：求生存', '加分原力', '第3項原力', 'Life Force 3', 'LF-3']) {
    for (const echo of [false, true]) {
      if (ships('想' + label + '就從這裡開始', echo)) failures.push({ label, echo });
    }
  }
  for (const phrase of ['享受美食', '追求效率']) assert.ok(ships(phrase, false));
  assert.ok(ships('Pack of 3', true));
  assert.deepEqual(failures, []);
});

test('F3: each scorer version block carries its chosen lead and avoid rule', () => {
  const ids = [8, 2];
  const prompt = buildScorePrompt({
    brief: 'A tea campaign', brandText: '', purpose: 'conversion',
    versions: ids.map((id) => ({ headline: 'Tea', sub: 'A quiet cup', body: 'Tea for the evening.', cta: 'Come by', selling_points: [], life_forces: [id] })),
  });
  const blocks = [...prompt.matchAll(/<version index="\d+">([\s\S]*?)<\/version>/g)];
  assert.equal(blocks.length, ids.length);
  for (const [i, id] of ids.entries()) {
    const row = OWNER_LF8.find((c) => c.id === id)!;
    const lines = blocks[i]![1]!.trim().split('\n');
    assert.ok(lines.includes('avoid_rule: ' + row.avoid_rule));
    const field = lines.find((l) => /^(?:life_force|lead):\s*/i.test(l));
    assert.ok(field, 'chosen lead on the scorer wire');
    const value = field.replace(/^[^:]+:\s*/, '');
    assert.ok(value === String(id) || value.includes(row.owner_name));
  }
});
