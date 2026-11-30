import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { CopyJobStore } from '../src/poster/jobs.ts';
import { menuOptions } from '../src/poster/guide/checks.ts';
import { checkDraft, memberTextProblem } from '../src/poster/check.ts';
import { parseComment } from '../src/poster/comment.ts';
import { SCORE_SYSTEM_PROMPT, buildScorePrompt, leanRules } from '../src/poster/score.ts';
import { JUDGE_SYSTEM_PROMPT } from '../src/poster/judge.ts';
import { LOCALIZE_SYSTEM_PROMPT } from '../src/poster/localize.ts';
import { expertSection } from '../src/poster/guide/expert.ts';
import { SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE } from '../src/poster/prompt.ts';
import { passingScore } from './fakes-poster.ts';

const golden = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const input = { brief: golden.brief, brand_text: golden.brand_text, provider: 'gemini' as const, purpose: 'conversion' as const };
const sources = { brief: input.brief, brandText: input.brand_text, givenPurpose: input.purpose };
const original = golden.model_output;
const previous = {
  headline: original.versions[0].headline, sub: original.versions[0].sub,
  body: original.versions[0].body, cta: original.versions[0].cta, selling_points: [],
};
async function run(payload, texts, scoreFor = () => passingScore()) {
  const writer = [];
  const store = new CopyJobStore({ logSink: () => undefined, modelFactory: () => async ({ system, prompt }) => {
    if (system === SCORE_SYSTEM_PROMPT) return JSON.stringify({ scores: Array.from({ length: (prompt.match(/<version index=/g) ?? []).length }, (_, i) => scoreFor(i)) });
    if (system === JUDGE_SYSTEM_PROMPT) return JSON.stringify({ judgments: original.versions.map((v, i) => ({ index: i + 1, desire: v.life_forces[0] })) });
    if (system === LOCALIZE_SYSTEM_PROMPT) {
      const lines = prompt.split('<lines>\n')[1].split('\n</lines>')[0].split('\n').map(l => l.replace(/^\d+\. /, ''));
      return JSON.stringify({ lines });
    }
    writer.push(prompt);
    return texts[Math.min(writer.length - 1, texts.length - 1)];
  } });
  const accepted = store.submit('member', payload, 'synthetic-verifier-key');
  assert.equal(accepted.kind, 'accepted');
  for (let i = 0; i < 100; i++) {
    const view = store.get('member', accepted.jobId);
    if (view?.status === 'done' || view?.status === 'failed') return { view, writer };
    await new Promise(r => setTimeout(r, 5));
  }
  throw Error('job timed out');
}

test('1 numbered open-choice answer reaches writer', async () => {
  const action = { field: 'action', text: 'Where should they go?', options: menuOptions('action', 'conversion') };
  assert.ok(action.options[1]);
  assert.equal(parseComment('1: 2', [action]).openAnswers.get('action'), action.options[1]);
  const actionJob = await run({ ...input, previous, questions: [action], comment: '1: 2' }, [JSON.stringify(original)]);
  assert.equal(actionJob.view.status, 'done');
  assert.ok(actionJob.writer[0].includes(action.options[1]), 'writer must receive the selected destination');
  assert.ok(!actionJob.writer[0].includes('<previous_draft>'), 'an answers-only comment regenerates through the draft node');
  assert.equal(actionJob.view.result.versions.length, 3);
  assert.ok(!actionJob.view.result.questions.some(q => q.field === 'action'));
});

test('2 proposition quality failure ships as a hint', async () => {
  const twoOffers = structuredClone(original);
  twoOffers.brief.proposition.value = 'A warm cup. A refillable tin.';
  const proposition = checkDraft(JSON.stringify(twoOffers), sources);
  assert.ok(proposition.problems.some(p => p.includes('proposition is more than one sentence')));
  const propositionJob = await run(input, [JSON.stringify(twoOffers)]);
  assert.equal(propositionJob.view.status, 'done', JSON.stringify(propositionJob.view.error));
  assert.ok(propositionJob.view.result.versions.some(v => v.hints?.length), 'the failed proposition check needs a member hint');
});

test('3 one rubric consumer and visible fields', async () => {
  const rubric = expertSection('section-2-11.md').trim();
  assert.equal(SCORE_SYSTEM_PROMPT.split(leanRules(rubric)).length, 2, 'the rubric rules are in the scorer prompt once, with the lean reason rule');
  assert.ok([SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE].every(p => !p.includes(rubric)));
  const claim = buildScorePrompt({ ...sources, purpose: 'conversion', versions: [{ ...previous, angle: 'Available only today', note: 'example.com' }] });
  assert.match(claim, /angle: Available only today/);
  assert.match(claim, /note: example.com/);
});

test('7 English literal revision shows both reply lines', async () => {
  const literalJob = await run({ ...input, previous, comment: 'headline: A warmer winter cup' }, []);
  assert.equal(literalJob.view.status, 'done');
  assert.equal(literalJob.view.result.versions[0].headline, 'A warmer winter cup');
  assert.equal(literalJob.writer.length, 0);
  assert.ok(literalJob.view.result.assumptions_line, 'the English assumptions line is missing');
  assert.match(literalJob.view.result.scope_line ?? '', /headline|title/i);
});

test('8 failed optional repair retains grounded candidate', async () => {
  const long = structuredClone(original);
  long.versions[0].body = 'A warm cup. A reusable tin. A quiet evening.';
  const firstCheck = checkDraft(JSON.stringify(long), sources);
  assert.equal(firstCheck.kind, 'advisory');
  assert.equal(firstCheck.candidate.unsupported.length, 0);
  assert.ok(firstCheck.candidate.versions[0].hints.length);
  const quality = await run(input, [JSON.stringify(long), '{"versions":[]}']);
  assert.equal(quality.view.status, 'done', JSON.stringify(quality.view.error));
  assert.ok(quality.view.result.versions[0].hints?.length);
});

test('9 code beside CJK stays out of hints', async () => {
  const bad = '請補上K1的內容';
  const leak = await run(input, [JSON.stringify(original)], i => {
    const score = passingScore();
    if (i === 0) score.checks.K1 = { pass: false, reason: bad };
    return score;
  });
  assert.equal(leak.view.status, 'done');
  assert.ok(!JSON.stringify(leak.view.result).includes('K1'), 'member result exposes the checklist row ID');
  assert.ok(memberTextProblem('請補上3.aida的內容'));
});
