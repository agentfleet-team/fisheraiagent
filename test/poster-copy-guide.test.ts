// Copy guide v1a (agentfleet-team/fisheraiagent#179): the ported marketing
// knowledge is shared versioned data and the copy prompt carries it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memberTextProblem } from '../src/poster/check.js';
import { COPY_GUIDE_BLOCK, COPY_PROMPT_VERSION, GUIDE_DATA_VERSIONS } from '../src/poster/copyprompt.js';
import { BLIND_SPOTS } from '../src/poster/guide/blindspots.js';
import { FRAME_LIBRARY } from '../src/poster/guide/frames.js';
import { LEARNED_WANTS, LF8_SELECTION_RULES, LIFE_FORCE_8 } from '../src/poster/guide/lf8.js';
import { SOURCES } from '../src/poster/guide/sources.js';
import { SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE } from '../src/poster/prompt.js';

const sourceIds = new Set(SOURCES.map((s) => s.id));

test('guide: Life Force 8 holds eight rows with a use and an avoid line, all in the prompt', () => {
  assert.deepEqual(LIFE_FORCE_8.map((f) => f.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const f of LIFE_FORCE_8) {
    assert.ok(f.use_when !== '' && f.avoid_when !== '', String(f.id));
    assert.ok(COPY_GUIDE_BLOCK.includes(`${f.id} = ${f.name}.`), f.name);
    assert.ok(COPY_GUIDE_BLOCK.includes(f.use_when), f.name);
    assert.ok(COPY_GUIDE_BLOCK.includes(f.avoid_when), f.name);
  }
  for (const rule of LF8_SELECTION_RULES) assert.ok(COPY_GUIDE_BLOCK.includes(rule), rule);
});

test('guide: the headline leads with the chosen desire, a discount is no ninth desire, never all eight', () => {
  assert.match(COPY_GUIDE_BLOCK, /headline leads with the chosen desire, not with a second one/);
  assert.match(COPY_GUIDE_BLOCK, /first number in "life_forces" is the lead desire/);
  assert.match(COPY_GUIDE_BLOCK, /A discount does not add a ninth desire/);
  assert.match(COPY_GUIDE_BLOCK, /Never write toward all eight/);
});

test('guide: nine learned wants are secondary, marked LOW, and in the prompt', () => {
  assert.equal(LEARNED_WANTS.length, 9);
  for (const w of LEARNED_WANTS) {
    assert.equal(w.confidence, 'LOW', w.id);
    assert.ok(COPY_GUIDE_BLOCK.includes(w.name), w.name);
  }
  assert.match(COPY_GUIDE_BLOCK, /Secondary appeals \(internal, optional, supporting only, never the lead\)/);
  assert.match(COPY_GUIDE_BLOCK, /unconfirmed \(LOW\)/);
});

test('guide: every frame has definition, use and guardrail, and the prompt carries them', () => {
  assert.equal(new Set(FRAME_LIBRARY.map((f) => f.id)).size, FRAME_LIBRARY.length);
  assert.equal(FRAME_LIBRARY.length, 20);
  for (const f of FRAME_LIBRARY) {
    assert.ok(f.definition !== '' && f.use_when !== '' && f.guardrail !== '', f.id);
    assert.ok(COPY_GUIDE_BLOCK.includes(`- ${f.id}: ${f.definition}. Use when ${f.use_when}. Guardrail: ${f.guardrail}.`), f.id);
  }
});

test('guide: copy blind spots reach the prompt, image and setup rules stay out of it', () => {
  for (const b of BLIND_SPOTS) {
    assert.equal(COPY_GUIDE_BLOCK.includes(b.rule), b.applies_to.includes('copy'), b.id);
  }
  assert.ok(BLIND_SPOTS.some((b) => b.applies_to.includes('image') && !b.applies_to.includes('copy')));
  assert.ok(BLIND_SPOTS.some((b) => b.applies_to.includes('setup')));
});

test('guide: the member never sees a framework name, a code or a rubric term', () => {
  for (const f of FRAME_LIBRARY.filter((x) => ['AIDA', 'AIDCA', 'AIDMA', 'AISAS', 'BAB', '4U', 'StoryBrand', 'JTBD'].includes(x.id))) {
    assert.ok(memberTextProblem(`A line about ${f.id} for you`) !== undefined, f.id);
  }
  assert.ok(memberTextProblem('Funnel: tofu stage') !== undefined);
  assert.equal(memberTextProblem('Dinner with friends, booked in one message'), undefined);
  // The prompt tells the model to keep the names internal.
  assert.match(COPY_GUIDE_BLOCK, /never name or number them to the member/);
  assert.match(COPY_GUIDE_BLOCK, /Never ask the member about them and never name them/);
});

test('guide: every data row names a source in the ledger, and the ledger is generic', () => {
  for (const row of [...LIFE_FORCE_8, ...LEARNED_WANTS, ...FRAME_LIBRARY, ...BLIND_SPOTS]) {
    assert.ok(sourceIds.has(row.source), `${row.source} is not in the ledger`);
  }
  assert.equal(sourceIds.size, SOURCES.length);
  for (const s of SOURCES) {
    assert.ok(['HIGH', 'LOW', 'UNVERIFIED'].includes(s.confidence), s.id);
    assert.ok(!/github\.com/.test(s.ref + s.note), `${s.id} links a repository`);
  }
  const used = new Set([...LIFE_FORCE_8, ...LEARNED_WANTS, ...FRAME_LIBRARY, ...BLIND_SPOTS].map((r) => r.source));
  for (const id of sourceIds) assert.ok(used.has(id), `${id} is in the ledger but no row cites it`);
});

test('guide: no repository link or price in the guide data or the prompt', () => {
  const text = JSON.stringify([LIFE_FORCE_8, LEARNED_WANTS, FRAME_LIBRARY, BLIND_SPOTS, SOURCES]) + COPY_GUIDE_BLOCK;
  // The leak check proves it can fail first: seeded values are caught.
  const probe = /github\.com|NT\$|\$\d/iu;
  for (const seed of ['see https://github.com/x/y', 'costs NT$ 300', 'costs $5']) {
    assert.ok(probe.test(seed), seed);
  }
  assert.equal(probe.test(text), false);
});

test('guide: the draft and revise prompts carry the ported content, and the version moves with it', () => {
  for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) {
    assert.ok(system.includes(COPY_GUIDE_BLOCK));
  }
  assert.equal(COPY_PROMPT_VERSION, 'copy-guide-v1a');
  assert.deepEqual(Object.keys(GUIDE_DATA_VERSIONS).sort(), ['blindspots', 'frames', 'lf8']);
  for (const v of Object.values(GUIDE_DATA_VERSIONS)) assert.match(v, /-v\d/);
});

test('guide: the output contract still asks for exactly the same keys', () => {
  for (const key of ['headline', 'sub', 'body', 'selling_points', 'cta', 'angle', 'feeling', 'life_forces']) {
    assert.ok(SYSTEM_PROMPT.includes(`"${key}"`), key);
  }
  assert.match(SYSTEM_PROMPT, /exactly 3 objects/);
});
