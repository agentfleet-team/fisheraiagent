// The brand-strategist reply (agentfleet-team/fisheraiagent#229, port map CP-25,
// section 2.36, owner rulings 52-53): the guide file as data, the locale tone and
// length numbers, the writer prompt, the code pre-check and its removal step,
// and the job that carries the reply. Every check is first proven able to fail:
// a seeded value is asserted caught, and the clean reply is asserted to pass.
// Brands here are invented.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BrandProfile } from '../src/poster/contract.js';
import { COPY_GUIDE_BLOCK } from '../src/poster/copyprompt.js';
import { expertSection } from '../src/poster/guide/expert.js';
import { REPLY_REPAIR_SYSTEM, buildReplyRepairPrompt, fallbackReply, finalReplyGate, joinReplyParts, parseReplyRepair, replyPartsProblems, replyProblems, trimReply, type ReplyCheckInput, type ReplyParts, type ReplyProblemId } from '../src/poster/guide/replycheck.js';
import { REPLY_BANDS, REPLY_GUIDE_LINES, TONE_DEFAULTS, memberWords, replyLocale, replyPromptLines, toneFor } from '../src/poster/guide/replystyle.js';
import { CopyJobStore } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { buildDraftPrompt, buildRevisePrompt } from '../src/poster/prompt.js';
import { fakeProviderFetch, type FakeCall } from './fakes-poster.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const KEY = 'SEED-GEMINI-KEY-reply229';
const MODEL = 'gem-model';

const PROFILE_EN: BrandProfile = {
  name: 'Tidewater Tea',
  industry: 'food',
  products: [{ name: 'smoked black tea tin', contents: ['12 tea bags'] }],
  audience: [{ name: 'cold-morning commuters' }],
  position: { alternatives: ['Corner Mart'], compared: 'supermarket tea bags' },
};
const REPLY_EN =
  'You asked for the winter tin of Tidewater Tea, and the smoked black tea tin is clearly the hero of your story. ' +
  'Cold-morning commuters are not buying leaves, they are buying a calm moment before the day starts, and your reusable tin makes that moment last longer than a paper box would. ' +
  'So I led the headline with the calm of the first sip and kept the 12 tea bags in the sub headline, where a shopper can count on them. ' +
  'The copy below is the new version. Do you want the cosy angle to stay, or should I try a sharper one about refilling the tin?';

const BRIEF_ZH = '為我們的民宿「海風小築」寫週末住宿的推廣文案，主打包棟和無菜單早餐。';
const PROFILE_ZH: BrandProfile = { name: '海風小築', industry: 'lodging', products: [{ name: '包棟住宿', contents: [] }], audience: [{ name: '三代同堂家庭' }] };
const REPLY_ZH =
  '你說的是「海風小築」的週末包棟，我看了你上傳的資料，最打動人的是三代同堂家庭想要整棟都屬於自己的那份安心。' +
  '這類客人訂房最在意的是孩子和長輩不用顧慮別人，所以我把標題改成從這份自在說起，包棟與無菜單早餐放在副標。' +
  '這一版已經改好了，你可以直接看下面的草稿。你想先把重點放在包棟的自在，還是無菜單早餐的驚喜？我建議先從包棟開始。';

const inputEn = (over: Partial<ReplyCheckInput> = {}): ReplyCheckInput => ({
  locale: 'en',
  memberSource: `${GOLDEN.brief}\n${GOLDEN.brand_text}`,
  words: memberWords(GOLDEN.brief, PROFILE_EN),
  profile: PROFILE_EN,
  versionText: '',
  ...over,
});
const inputZh = (over: Partial<ReplyCheckInput> = {}): ReplyCheckInput => ({
  locale: 'zh-TW',
  memberSource: BRIEF_ZH,
  words: memberWords(BRIEF_ZH, PROFILE_ZH),
  profile: PROFILE_ZH,
  versionText: '',
  ...over,
});
const ids = (reply: string, input: ReplyCheckInput): ReplyProblemId[] => replyProblems(reply, input).map((p) => p.id);

// --- the guide as data -------------------------------------------------------

test('guide file: section 2.36 is the generated copy, listed in the index, public', () => {
  const entry = JSON.parse(readFileSync('guides/expert/index.json', 'utf8')).files['section-2-36.md'];
  assert.equal(entry.section, '2.36');
  assert.equal(entry.public, true);
  assert.match(readFileSync('guides/expert/section-2-36.md', 'utf8'), /generated_by: port_extract\.py/);
  assert.ok(expertSection('section-2-36.md').includes('Judge rubric'));
});

test('tone and length are read from the guide: locale defaults, industry shift, bands', () => {
  assert.deepEqual(TONE_DEFAULTS, { 'zh-TW': [3, 2, 1, 3], 'zh-CN': [3, 2, 1, 2], en: [4, 2, 1, 3] });
  assert.deepEqual(REPLY_BANDS, { cjk: { min: 80, max: 180 }, en: { min: 60, max: 120 } });
  assert.deepEqual(toneFor('zh-TW', 'lodging'), [4, 2, 1, 4]);
  assert.deepEqual(toneFor('en', 'food'), [5, 2, 1, 4]);
  assert.deepEqual(toneFor('zh-TW', 'interior-design'), [3, 2, 1, 2]);
  assert.deepEqual(toneFor('en', 'manufacturing'), [4, 2, 1, 2]);
  assert.deepEqual(toneFor('zh-CN', undefined), [3, 2, 1, 2]);
  assert.deepEqual(toneFor('en', 'retail'), [4, 2, 1, 3], 'a row with no shift keeps the locale default');
  // The sliders stay inside 1..5.
  assert.deepEqual(toneFor('en', 'food'), [5, 2, 1, 4]);
});

test('locale follows the brief: traditional, simplified, other', () => {
  assert.equal(replyLocale(BRIEF_ZH), 'zh-TW');
  assert.equal(replyLocale('为我们的民宿写周末住宿的推广文案，请主打包栋和早餐。'), 'zh-CN');
  assert.equal(replyLocale(GOLDEN.brief), 'en');
});

// --- the writer prompt -------------------------------------------------------

test('writer prompt: the shared block holds the reply rules; each call adds the locale tone, the band and the member words', () => {
  for (const line of REPLY_GUIDE_LINES) assert.ok(COPY_GUIDE_BLOCK.includes(line), line.slice(0, 40));
  const block = REPLY_GUIDE_LINES.join('\n');
  for (const part of ['Reflect', 'One insight', 'What I did', 'One clear next step', 'Persona:', 'Banned:', 'Questions:']) assert.ok(block.includes(part), part);
  const zh = buildDraftPrompt({ brief: BRIEF_ZH, brand_text: '', brand_profile: PROFILE_ZH });
  assert.ok(zh.includes('zh-TW'));
  assert.ok(zh.includes('formal (1) to casual (5) = 4'), 'hospitality shifts casual by one');
  assert.ok(zh.includes('80 to 180 Chinese characters'));
  assert.ok(zh.includes('海風小築') && zh.includes('三代同堂家庭'));
  const en = buildDraftPrompt({ brief: GOLDEN.brief, brand_text: '', brand_profile: PROFILE_EN });
  assert.ok(en.includes('60 to 120 words'));
  assert.ok(en.includes('Tidewater Tea'));
  const revise = buildRevisePrompt(
    { brief: BRIEF_ZH, brand_text: '', provider: 'gemini', brand_profile: PROFILE_ZH, previous: { headline: 'a', sub: 'b', body: 'c', selling_points: [], cta: 'd' }, comment: '標題短一點' },
    { purpose: { value: 'brand', given: true }, audience: { value: 'x', given: false }, platform: { value: 'y', given: false } },
  );
  assert.ok(revise.includes('80 to 180 Chinese characters'));
});

test('writer prompt lines never carry a tenant name in the engine text', () => {
  const lines = replyPromptLines({ locale: 'en', sliders: [4, 2, 1, 3], words: [] }).join('\n') + REPLY_GUIDE_LINES.join('\n');
  assert.doesNotMatch(lines, /Tidewater|海風/);
});

// --- the pre-check: each check proven able to fail ---------------------------

test('a happy-path reply passes in English and in zh-TW', () => {
  assert.deepEqual(replyProblems(REPLY_EN, inputEn()), []);
  assert.deepEqual(replyProblems(REPLY_ZH, inputZh()), []);
});

const SEEDS: { id: ReplyProblemId; en: string; zh: string }[] = [
  { id: 'code', en: 'That is the S5 check and step 2 of the plan.', zh: '這是步驟 2，也是 P7 的規則。' },
  { id: 'code', en: 'I used the Life Force 8 appeal here.', zh: '我用了八大生命原力來寫標題。' },
  { id: 'framework', en: 'A quick SWOT would show the same gap.', zh: '做一個 SWOT 就看得出這個缺口。' },
  { id: 'ai', en: 'As an AI I cannot taste the tea.', zh: '作為 AI，我沒辦法嚐出味道。' },
  { id: 'apology', en: 'Sorry about that. Sorry again for the wait.', zh: '很抱歉讓你久等。真的不好意思。' },
  { id: 'questions', en: 'Which colour do you like? Which tin size do you prefer?', zh: '你喜歡哪個顏色？你偏好哪種尺寸？' },
  { id: 'number', en: 'About 40 percent of shoppers buy tea in winter.', zh: '大約有 40% 的客人會在冬天訂房。' },
];

for (const seed of SEEDS) {
  test(`pre-check: ${seed.id} is caught in English and in zh-TW (seeded value fails, clean reply passes)`, () => {
    assert.deepEqual(replyProblems(REPLY_EN, inputEn()), []);
    assert.deepEqual(replyProblems(REPLY_ZH, inputZh()), []);
    assert.ok(ids(`${REPLY_EN} ${seed.en}`, inputEn()).includes(seed.id), `en ${seed.id}`);
    assert.ok(ids(`${REPLY_ZH}${seed.zh}`, inputZh()).includes(seed.id), `zh ${seed.id}`);
  });
}

test('pre-check: one apology passes, the second is caught', () => {
  assert.deepEqual(ids(`${REPLY_EN} Sorry, the first line was off.`, inputEn()), []);
  assert.ok(ids(`${REPLY_EN} Sorry, the first line was off. I apologise again.`, inputEn()).includes('apology'));
});

test('pre-check: one question plus one yes/no passes; a second open question is caught', () => {
  const yesNo = `${REPLY_EN} Is the tin size right?`;
  assert.deepEqual(ids(yesNo, inputEn()), []);
  const trimmed = `${REPLY_EN.replace('The copy below is the new version. ', '')} Is that right?`;
  assert.deepEqual(ids(trimmed, inputEn()), []);
  assert.ok(ids(`${trimmed} Which colour?`, inputEn()).includes('questions'));
  assert.ok(ids(`${trimmed} Is it blue? Is it red?`, inputEn()).includes('questions'));
});

test('pre-check: length bounds in words and in Chinese characters', () => {
  const short = 'You asked for the winter tin of Tidewater Tea. Which angle do you want?';
  assert.deepEqual(ids(short, inputEn()), ['length']);
  assert.deepEqual(ids(`${REPLY_EN} ${REPLY_EN.replace('Which', 'Whom')}`.replace(/\?/g, '.'), inputEn()), ['length']);
  assert.deepEqual(ids('你說的是「海風小築」的週末包棟。你想先寫哪一個？', inputZh()), ['length']);
  assert.deepEqual(ids(REPLY_ZH.repeat(2).replace(/？/g, '。'), inputZh()), ['length']);
});

test('pre-check: the reflect line must reuse a member word', () => {
  const opening = 'You asked for the winter tin of Tidewater Tea, and the smoked black tea tin is clearly the hero of your story. ';
  const generic = REPLY_EN.replace(opening, 'Thanks for the details, and here is a thought about what shoppers might feel in the cold. ').replace('Cold-morning commuters are', 'Shoppers are').replace('a calm moment before', 'a quiet moment before');
  assert.deepEqual(ids(generic, inputEn()), ['reflect']);
  assert.deepEqual(ids(REPLY_EN, inputEn()), []);
});

test('pre-check: a question the profile already answers is flagged; the same question passes when the profile lacks it', () => {
  const swap = (q: string): string => REPLY_EN.replace('Do you want the cosy angle to stay, or should I try a sharper one about refilling the tin?', q);
  const asked = swap('Who are your customers, and what do they care about when they buy tea?');
  assert.deepEqual(ids(asked, inputEn()), ['repeat']);
  assert.deepEqual(ids(asked, inputEn({ profile: { name: 'Tidewater Tea' } })), []);
  assert.deepEqual(ids(swap('Which products matter most for this poster, and are there signature items?'), inputEn()), ['repeat']);
  assert.deepEqual(ids(REPLY_ZH.replace('你想先把重點放在包棟的自在，還是無菜單早餐的驚喜？', '你的客人主要是誰？'), inputZh()), ['repeat']);
  assert.deepEqual(ids(REPLY_ZH.replace('你想先把重點放在包棟的自在，還是無菜單早餐的驚喜？', '你的客人主要是誰？'), inputZh({ profile: { name: '海風小築' } })), []);
});

test('pre-check: a term the member wrote is the member\'s own word', () => {
  const swot = 'A quick SWOT would show the same gap.';
  assert.ok(ids(`${REPLY_EN} ${swot}`, inputEn()).includes('framework'));
  assert.ok(!ids(`${REPLY_EN} ${swot}`, inputEn({ memberSource: `${GOLDEN.brief} Please run a SWOT.` })).includes('framework'));
});

test('pre-check: each framework name in a sentence is judged on its own', () => {
  const mixed = 'We chose AIDA and SWOT.';
  // The member owns SWOT only: AIDA is still a leak.
  assert.ok(ids(`${REPLY_EN} ${mixed}`, inputEn({ memberSource: `${GOLDEN.brief} Please run a SWOT.` })).includes('code'), 'AIDA unowned beside owned SWOT');
  // The member owns both: no finding.
  assert.deepEqual(ids(`${REPLY_EN} ${mixed}`, inputEn({ memberSource: `${GOLDEN.brief} We ran AIDA and SWOT.` })), []);
});

test('pre-check: a reply of valid length that shows no insight, change or next step fails the shape check', () => {
  const shapeless = `You asked for Copper Fern. ${'I have the brief in front of me and can see the page clearly. '.repeat(5)}`;
  const input = inputEn({ memberSource: 'Copper Fern poster.', words: ['Copper Fern'], profile: undefined });
  assert.ok(ids(shapeless, input).includes('shape'));
  assert.deepEqual(replyProblems(REPLY_EN, inputEn()), []);
  assert.deepEqual(replyProblems(REPLY_ZH, inputZh()), []);
});

test('pre-check: a reply still below the band has no safe form left after removal', () => {
  const short = 'You asked for Copper Fern. Would you like another angle?';
  const input = inputEn({ memberSource: 'Copper Fern poster.', words: ['Copper Fern'], profile: undefined });
  assert.deepEqual(ids(short, input), ['length']);
  assert.equal(trimReply(short, input), undefined);
});

test('fallback: the guide reply passes the same pre-check in every locale, for a missing reply and for a literal revision', () => {
  for (const input of [inputEn(), inputZh(), inputZh({ locale: 'zh-CN' }), inputEn({ words: [] })]) {
    const fb = fallbackReply(input);
    const lit = fallbackReply(input, true);
    assert.ok(fb !== undefined && lit !== undefined);
    assert.deepEqual(replyProblems(fb, input), []);
    assert.deepEqual(replyProblems(lit, input), []);
    assert.equal(finalReplyGate(fb, input), fb);
    assert.equal(finalReplyGate(lit, input), lit);
  }
});

test('shape by construction: typed four-part reply checks each field and joins in order', () => {
  const parts: ReplyParts = {
    reflect: 'You asked for the winter tin of Tidewater Tea, and the smoked black tea tin is clearly the hero of your story.',
    insight: 'Cold-morning commuters are buying a calm moment before the day starts because your reusable tin makes that ritual last.',
    action: 'I led the headline with that calm first sip and kept the 12 tea bags in the sub headline.',
    next: 'Do you want the cosy angle to stay, or should I try a sharper one about refilling the tin?',
  };
  assert.deepEqual(replyPartsProblems(parts, inputEn()), []);
  assert.equal(joinReplyParts(parts, 'en'), [parts.reflect, parts.insight, parts.action, parts.next].join(' '));
  // Missing field is caught.
  assert.ok(replyPartsProblems({ reflect: parts.reflect, insight: parts.insight, action: parts.action }, inputEn()).some((p) => p.id === 'shape'));
  // Two-sentence insight is caught.
  assert.ok(replyPartsProblems({ ...parts, insight: `${parts.insight} Second sentence here.` }, inputEn()).some((p) => p.id === 'shape'));
  // Reflect without a member word is caught.
  assert.ok(replyPartsProblems({ ...parts, reflect: 'Thanks for sending your notes over for this poster.' }, inputEn()).some((p) => p.id === 'reflect'));
  // Action with a framework name is caught.
  assert.ok(replyPartsProblems({ ...parts, action: 'I applied SWOT to rewrite the headline.' }, inputEn()).some((p) => p.id === 'framework'));
  // Next without a question or options is caught.
  assert.ok(replyPartsProblems({ ...parts, next: 'The copy is ready below.' }, inputEn()).some((p) => p.id === 'shape'));
});

test('pre-check: reversed order is caught as shape; framework ownership is whole-word only', () => {
  const input: ReplyCheckInput = {
    locale: 'en',
    words: ['Copper Fern'],
    profile: undefined,
    memberSource: 'Copper Fern poster.',
    versionText: '',
  };
  const lead = 'You asked for Copper Fern, with a poster that could feel familiar to the people who already stop by in the morning.';
  const insight = 'The regulars have a reason to pause because the first cup is a quiet moment before work and the rest of the day can wait.';
  const action = 'I changed the headline to open with the quiet first cup and placed the brand underneath in a smaller line.';
  const step = 'Would you like me to try a shorter headline?';
  const ordered = [lead, insight, action, step].join(' ');
  const reversed = [lead, action, insight, step].join(' ');
  assert.deepEqual(ids(ordered, input), []);
  assert.deepEqual(ids(reversed, input), ['shape']);
  assert.deepEqual(ids(`${ordered} We chose SWOT and STP.`, { ...input, memberSource: 'Copper Fern poster. SWOT.' }), ['framework']);
  assert.deepEqual(ids(`${ordered} We chose SWOT and STP.`, { ...input, memberSource: 'Copper Fern poster. SWOT. STPencils.' }), ['framework']);
  assert.ok(ids(`${ordered} We chose AIDA.`, { ...input, memberSource: 'Copper Fern poster. AIDAnce.' }).includes('code'));
});

// --- removal after the repair -----------------------------------------------

test('removal: failing sentences are dropped, the rest ships; nothing banned survives', () => {
  const bad = `${REPLY_EN} As an AI I cannot taste the tea.`;
  const out = trimReply(bad, inputEn());
  assert.ok(out !== undefined);
  assert.doesNotMatch(out, /As an AI/);
  assert.deepEqual(replyProblems(out, inputEn()), []);
  // A second open question is the one removed.
  const two = trimReply(`${REPLY_EN} Which colour do you like?`, inputEn());
  assert.ok(two !== undefined && !two.includes('colour'));
  // Too long: whole sentences leave from the end.
  const long = `${REPLY_EN} ${'The tin keeps the tea fresh for the whole winter and then some more. '.repeat(4)}`;
  const cut = trimReply(long, inputEn());
  assert.ok(cut !== undefined);
  assert.deepEqual(replyProblems(cut, inputEn()).filter((p) => p.id === 'length'), []);
  // Nothing safe left: no reply.
  assert.equal(trimReply('As an AI I am sorry. I am sorry again.', inputEn()), undefined);
  // A reply still below the band after removal has no safe form: undefined, and the job decides between the fallback and no reply.
  assert.equal(trimReply('You asked for the winter tin of Tidewater Tea. Which angle do you want?', inputEn()), undefined);
});

test('repair call: one targeted prompt with the reply as data; the answer is one strict JSON key', () => {
  const problems = replyProblems(`${REPLY_EN} As an AI I cannot taste the tea.`, inputEn());
  const prompt = buildReplyRepairPrompt('REPLY-SEED', problems, ['Tidewater Tea'], 'en');
  assert.ok(prompt.includes('<reply>\nREPLY-SEED\n</reply>') && prompt.includes('60 to 120 words') && prompt.includes('AI or a model'));
  assert.ok(REPLY_REPAIR_SYSTEM.includes('{"reply": {"reflect": string, "insight": string, "action": string, "next": string}}'));
  assert.deepEqual(
    parseReplyRepair('{"reply": {"reflect": " A ", "insight": " B ", "action": " C ", "next": " D? "}}'),
    { reflect: 'A', insight: 'B', action: 'C', next: 'D?' },
  );
  assert.equal(parseReplyRepair('{"reply": " Hello there "}'), 'Hello there');
  assert.equal(parseReplyRepair('```json\n{"reply":"Hi"}\n```'), 'Hi');
  for (const bad of ['{"reply": 3}', '{"reply": "x", "extra": 1}', '{"text": "x"}', 'not json', '{"reply": ""}', '{"reply": {"reflect": "A"}}', `{"reply": "${'a'.repeat(1201)}"}`]) assert.equal(parseReplyRepair(bad), undefined, bad);
});

// --- the job -----------------------------------------------------------------

const withReply = (reply: unknown): string => JSON.stringify({ ...GOLDEN.model_output, ...(reply === undefined ? {} : { reply }) });

// The job is done once its versions exist; a reply that still needs its one
// repair call lands on the stored result a moment later. `awaitReply` polls for
// that landing; a run that never delivers a reply passes `false`.
async function run(texts: string[], profile: BrandProfile = PROFILE_EN, brief: string = GOLDEN.brief, opts: { writerLimitsMs?: { reply?: number }; awaitReply?: boolean } = {}) {
  const calls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    ...(opts.writerLimitsMs === undefined ? {} : { writerLimitsMs: opts.writerLimitsMs }),
    modelFactory: (provider, apiKey) => createCopyModel({ provider, apiKey, model: MODEL, fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: apiKey === KEY ? KEY : apiKey, texts, calls }, MODEL) }),
  });
  const out = store.submit('m', { provider: 'gemini', brief, brand_text: GOLDEN.brand_text, purpose: GOLDEN.purpose, brand_profile: profile }, KEY);
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view = store.get('m', out.jobId);
  for (let i = 0; i < 400 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  if (opts.awaitReply !== false) {
    for (let i = 0; i < 200 && view?.status === 'done' && view.result?.reply === undefined; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      view = store.get('m', out.jobId);
    }
  }
  return { view, writer: calls.filter((c) => c.body.includes('<brief>')), repairs: calls.filter((c) => c.body.includes('<reply>')) };
}

test('job: a clean reply ships with the copy and costs no extra call', async () => {
  const { view, writer, repairs } = await run([withReply(REPLY_EN)]);
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(view?.result?.reply, REPLY_EN);
  assert.equal(view?.result?.versions.length, 3);
  assert.equal(writer.length, 1);
  assert.equal(repairs.length, 0);
});

test('job: a failing reply gets one targeted repair and the repaired reply ships', async () => {
  const { view, repairs } = await run([withReply(`${REPLY_EN} As an AI I cannot taste the tea.`), JSON.stringify({ reply: REPLY_EN })]);
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(repairs.length, 1);
  assert.ok(repairs[0]?.body.includes('AI or a model'));
  assert.equal(view?.result?.reply, REPLY_EN);
});

test('job: when the repair is unusable the failing sentence is removed; the copy is never blocked', async () => {
  const { view, repairs } = await run([withReply(`${REPLY_EN} As an AI I cannot taste the tea.`), 'not json at all']);
  assert.equal(view?.status, 'done');
  assert.equal(repairs.length, 1);
  assert.equal(view?.result?.versions.length, 3);
  const reply = view?.result?.reply ?? '';
  assert.doesNotMatch(reply, /As an AI/);
  assert.doesNotMatch(reply, /\bSWOT\b/i);
  assert.ok(reply.includes('Tidewater Tea'));
  assert.equal(reply, REPLY_EN);
  assert.deepEqual(replyProblems(reply, inputEn()), []);
});

test('job: a reply with nothing safe left is replaced by the guide fallback; the copy still ships', async () => {
  const { view } = await run([withReply('As an AI I am sorry. I am sorry again.'), JSON.stringify({ reply: 'As an AI I am sorry. I am sorry again.' })]);
  assert.equal(view?.status, 'done');
  const reply = view?.result?.reply;
  assert.ok(reply !== undefined);
  assert.doesNotMatch(reply, /as an ai/i);
  assert.deepEqual(replyProblems(reply, inputEn()), []);
  assert.equal(view?.result?.versions.length, 3);
});

test('job: a reply below the band after its one repair is replaced by the guide fallback', async () => {
  const short = 'You asked for tea. Which angle do you want?';
  const { view, repairs } = await run([withReply(short), JSON.stringify({ reply: short })]);
  assert.equal(view?.status, 'done');
  assert.equal(repairs.length, 1);
  assert.equal(view?.result?.versions.length, 3);
  const reply = view?.result?.reply;
  assert.ok(reply !== undefined && reply !== short);
  assert.deepEqual(replyProblems(reply, inputEn()), []);
});

test('job: a reply of the wrong type is ignored and costs no extra call', async () => {
  const { view, repairs } = await run([withReply(42)], PROFILE_EN, GOLDEN.brief, { awaitReply: false });
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(view?.result?.versions.length, 3);
  assert.equal(view?.result?.reply, undefined);
  assert.equal(repairs.length, 0);
});

test('job: a reply of valid length that shows only reflection is never delivered; the copy ships', async () => {
  const shapeless = `You asked for Copper Fern. ${'I have the brief in front of me and can see the page clearly. '.repeat(5)}`;
  // The seed is proven caught before the route is trusted to refuse it.
  assert.ok(ids(shapeless, inputEn({ memberSource: 'Copper Fern poster.', words: ['Copper Fern'], profile: undefined })).includes('shape'));
  const { view, repairs } = await run([withReply(shapeless), JSON.stringify({ reply: shapeless })]);
  assert.equal(view?.status, 'done');
  assert.equal(repairs.length, 1);
  assert.equal(view?.result?.versions.length, 3);
  const reply = view?.result?.reply;
  assert.ok(reply !== undefined && reply !== shapeless);
  assert.deepEqual(replyProblems(reply, inputEn()), []);
});

test('job: a stalled reply repair never holds the copy; one bounded attempt at most', async () => {
  const calls: FakeCall[] = [];
  let repairCalls = 0;
  const provider = createCopyModel({ provider: 'gemini', apiKey: KEY, model: MODEL, fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: [withReply(`${REPLY_EN} As an AI I cannot taste the tea.`)], calls }, MODEL) });
  const store = new CopyJobStore({
    logSink: () => undefined,
    writerLimitsMs: { reply: 50 },
    modelFactory: () => (input) => {
      if (input.prompt.includes('<reply>')) {
        repairCalls += 1;
        return new Promise(() => undefined);
      }
      return provider(input);
    },
  });
  const out = store.submit('m', { provider: 'gemini', brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, purpose: GOLDEN.purpose, brand_profile: PROFILE_EN }, KEY);
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view = store.get('m', out.jobId);
  for (let i = 0; i < 400 && repairCalls === 0; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  // The repair call is still in flight and the copy is already delivered.
  assert.equal(repairCalls, 1);
  assert.equal(view?.status, 'done');
  assert.equal(view?.result?.versions.length, 3);
  // The one attempt hits its limit; the trimmed reply lands and there is no retry.
  for (let i = 0; i < 200 && view?.result?.reply === undefined; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  assert.equal(view?.result?.reply, REPLY_EN);
  assert.equal(repairCalls, 1);
});

test('job: no reply from the writer means no reply and no extra call', async () => {
  const { view, repairs } = await run([withReply(undefined)], PROFILE_EN, GOLDEN.brief, { awaitReply: false });
  assert.equal(view?.status, 'done');
  assert.equal(view?.result?.reply, undefined);
  assert.equal(repairs.length, 0);
});

test('job: the reply never shows an internal code even when the writer leaks one and the repair repeats it', async () => {
  const leak = `${REPLY_EN} Step 3 of the plan is done.`;
  const { view } = await run([withReply(leak), JSON.stringify({ reply: leak })]);
  assert.equal(view?.status, 'done');
  assert.doesNotMatch(JSON.stringify(view?.result?.reply ?? ''), /step 3/i);
});

test('job: a revision carries the reply of its own; a literal replacement makes no model call and gets the guide acknowledgment', async () => {
  const prev = { headline: GOLDEN.model_output.versions[0].headline, sub: GOLDEN.model_output.versions[0].sub, body: GOLDEN.model_output.versions[0].body, selling_points: [], cta: GOLDEN.model_output.versions[0].cta };
  const revise = async (comment: string, texts: string[]) => {
    const calls: FakeCall[] = [];
    const store = new CopyJobStore({
      logSink: () => undefined,
      modelFactory: (provider, apiKey) => createCopyModel({ provider, apiKey, model: MODEL, fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts, calls }, MODEL) }),
    });
    const out = store.submit('m', { provider: 'gemini', brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, brand_profile: PROFILE_EN, previous: prev, comment }, KEY);
    if (out.kind !== 'accepted') throw new Error('not accepted');
    let view = store.get('m', out.jobId);
    for (let i = 0; i < 400 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      view = store.get('m', out.jobId);
    }
    for (let i = 0; i < 200 && view?.status === 'done' && view.result?.reply === undefined; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      view = store.get('m', out.jobId);
    }
    return { view, calls };
  };
  const done = await revise('make the sub friendlier', [JSON.stringify({ changes: { sub: 'A friendlier line for the tin' }, reply: REPLY_EN })]);
  assert.equal(done.view?.status, 'done', JSON.stringify(done.view?.error));
  assert.equal(done.view?.result?.reply, REPLY_EN);
  const bad = await revise('make the sub friendlier', [JSON.stringify({ changes: { sub: 'A friendlier line for the tin' }, reply: `${REPLY_EN} As an AI I cannot taste the tea.` }), JSON.stringify({ reply: REPLY_EN })]);
  assert.equal(bad.view?.result?.reply, REPLY_EN);
  const literal = await revise('headline: A warmer cup for winter', []);
  assert.equal(literal.view?.status, 'done');
  assert.equal(literal.calls.length, 0);
  // No model call was made, so the guide acknowledges the member's own words
  // in its own voice — a reply that passes the same pre-check it stands in for.
  const ack = literal.view?.result?.reply;
  assert.ok(typeof ack === 'string' && ack !== '');
  assert.deepEqual(replyProblems(ack, inputEn({ memberSource: `${GOLDEN.brief}\n${GOLDEN.brand_text}\nheadline: A warmer cup for winter` })), []);
  // The member's text still goes in byte-exact.
  const version = literal.view?.result?.versions[0];
  assert.equal(version?.headline, 'A warmer cup for winter');
  assert.equal(version?.sub, prev.sub);
  assert.equal(version?.body, prev.body);
  assert.equal(version?.cta, prev.cta);
});

test('job: structured four-part reply joins in order; reversed seed gets one repair on both draft and revision paths', async () => {
  const parts: ReplyParts = {
    reflect: 'You asked for Tidewater Tea, with a poster that could feel familiar to the people who already stop by in the morning.',
    insight: 'The regulars have a reason to pause because the first cup is a quiet moment before work and the rest of the day can wait.',
    action: 'I changed the headline to open with the quiet first cup and placed the brand underneath in a smaller line.',
    next: 'Would you like me to try a shorter headline?',
  };
  const structured = await run([withReply(parts)]);
  assert.equal(structured.view?.status, 'done');
  assert.equal(structured.repairs.length, 0);
  assert.equal(structured.view?.result?.reply, joinReplyParts(parts, 'en'));

  const reversed = [parts.reflect, parts.action, parts.insight, parts.next].join(' ');
  const draftRev = await run([withReply(reversed), JSON.stringify({ reply: reversed })]);
  assert.equal(draftRev.view?.status, 'done');
  assert.equal(draftRev.repairs.length, 1);
  assert.notEqual(draftRev.view?.result?.reply, reversed);
  const draftReply = draftRev.view?.result?.reply;
  assert.ok(draftReply !== undefined);
  assert.deepEqual(replyProblems(draftReply, inputEn()), []);

  const prev = { headline: GOLDEN.model_output.versions[0].headline, sub: GOLDEN.model_output.versions[0].sub, body: GOLDEN.model_output.versions[0].body, selling_points: [], cta: GOLDEN.model_output.versions[0].cta };
  const calls: FakeCall[] = [];
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: (provider, apiKey) => createCopyModel({ provider, apiKey, model: MODEL, fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts: [JSON.stringify({ changes: { sub: 'A friendlier line for the tin' }, reply: reversed }), JSON.stringify({ reply: parts })], calls }, MODEL) }),
  });
  const out = store.submit('m', { provider: 'gemini', brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, brand_profile: PROFILE_EN, previous: prev, comment: 'make the sub friendlier' }, KEY);
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view = store.get('m', out.jobId);
  for (let i = 0; i < 400 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  for (let i = 0; i < 200 && view?.status === 'done' && view.result?.reply === undefined; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  assert.equal(calls.filter((c) => c.body.includes('<reply>')).length, 1);
  assert.equal(view?.result?.reply, joinReplyParts(parts, 'en'));
});

test('job: long brand name still produces an in-band literal acknowledgment and model fallback with zero model calls on literal', async () => {
  const prev = { headline: GOLDEN.model_output.versions[0].headline, sub: GOLDEN.model_output.versions[0].sub, body: GOLDEN.model_output.versions[0].body, selling_points: [], cta: GOLDEN.model_output.versions[0].cta };
  const brief = '為海風小築撰寫週末住宿文案，主打家庭聚會與山景。';
  for (const name of [
    '海風小築森林溪畔慢旅屋山城日光草地庭園晨間早餐手作陶藝星空露台親子友善生態體驗館'.repeat(2),
    '海風小築森林溪畔慢旅屋山城日光草地庭園晨間早餐手作陶藝星空露台親子友善生態體驗館'.repeat(3),
  ]) {
    let calls = 0;
    const store = new CopyJobStore({
      logSink: () => undefined,
      modelFactory: () => async () => {
        calls += 1;
        throw new Error('Unexpected model call');
      },
    });
    const out = store.submit('m', { provider: 'gemini', brief, brand_text: GOLDEN.brand_text, purpose: GOLDEN.purpose, brand_profile: { name }, previous: prev, comment: 'headline: 山景家庭週末' }, KEY);
    if (out.kind !== 'accepted') throw new Error('not accepted');
    let view = store.get('m', out.jobId);
    for (let i = 0; i < 200 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      view = store.get('m', out.jobId);
    }
    assert.equal(view?.status, 'done');
    assert.equal(view?.result?.versions[0]?.headline, '山景家庭週末');
    assert.equal(calls, 0);
    const ack = view?.result?.reply;
    assert.ok(ack !== undefined && ack.includes(name));
    assert.deepEqual(replyProblems(ack, { locale: 'zh-TW', words: [name], profile: { name }, memberSource: [brief, name, 'headline: 山景家庭週末'].join('\n'), versionText: '' }), []);
  }
});
