// #276 and #271 (intent rule 57): the writer prompt and the member suggestions
// of a non-food member hold no food or shopfront wording, and food stays as it
// was. The writer calls are captured through the fake provider, so the check
// reads the exact request bodies a member's job sends (system and user).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkDraft } from '../src/poster/check.js';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { createCopyModel } from '../src/poster/models.js';
import { industryMenuLines, noteBlocks } from '../src/poster/guide/checks.js';
import { INDUSTRY_ROWS, industryRow } from '../src/poster/industries.js';
import { SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE, buildDraftPrompt, buildRevisePrompt } from '../src/poster/prompt.js';
import type { Assumptions, ReviseRequest } from '../src/poster/contract.js';
import { fakeProviderFetch, type FakeCall } from './fakes-poster.js';

const KEY = 'SEED-GEMINI-KEY-neutral276';
const MODEL = 'neutral-model';
const TEA = JSON.parse(readFileSync(new URL('./fixtures/poster/golden/tea.json', import.meta.url), 'utf8')) as {
  brief: string;
  brand_text: string;
  model_output: Record<string, unknown> & { versions: Record<string, unknown>[] };
};

// What a non-food writer message never holds (ticket A2). The named exceptions
// (the desire-2 rows and the "never holds" CTA line) are not on this list.
const FORBIDDEN = ['prefer food', 'real seat', 'shown as served', '訂位電話', 'invent ingredients', '無菜單料理', 'hours and menu'];
const leaks = (text: string): string[] => FORBIDDEN.filter((phrase) => text.includes(phrase));

const previous = { headline: '施工估價先規劃', sub: '工程估價與現場勘查服務', body: '安排工程估價。', selling_points: [], cta: '立即洽詢' };

async function finish(store: CopyJobStore, id: string): Promise<CopyJobView> {
  for (let i = 0; i < 400; i += 1) {
    const view = store.get('m', id);
    if (view && (view.status === 'done' || view.status === 'failed')) return view;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('job did not finish');
}

// One job through the fake provider; the writer calls it sent, as request body text.
async function writerBodies(industry: string, language: 'en' | 'zh', kind: 'draft' | 'revise'): Promise<string[]> {
  const calls: FakeCall[] = [];
  const texts = kind === 'draft' ? [JSON.stringify(TEA.model_output)] : [JSON.stringify({ changes: { headline: 'A shorter headline' } })];
  const store = new CopyJobStore({
    logSink() {},
    modelFactory: (provider, apiKey) =>
      createCopyModel({ provider, apiKey, model: MODEL, fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts, calls }, MODEL) }),
  });
  const brief = language === 'en' ? 'Make a poster for our new service.' : '為新服務做一張海報';
  const comment = language === 'en' ? 'make the sub shorter' : '改短一點';
  const base = { brief, brand_text: language === 'en' ? 'We offer a new service.' : '提供新服務', provider: 'gemini' as const, brand_profile: { industry } };
  const out = store.submit('m', kind === 'draft' ? { ...base, purpose: 'conversion' as const } : { ...base, previous, comment }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  await finish(store, out.jobId);
  assert.ok(calls.length >= 1, 'the fake provider saw a writer call');
  return calls.map((c) => c.body);
}

test('A2: the leak check can fail: each seeded phrase is caught', () => {
  for (const phrase of FORBIDDEN) assert.deepEqual(leaks(`a line with ${phrase} in it`), [phrase]);
  assert.deepEqual(leaks('a clean line'), []);
});

test('A2: captured writer messages of construction and professional services hold no food or shopfront wording', async () => {
  for (const industry of ['construction', 'professional-services']) {
    for (const language of ['en', 'zh'] as const) {
      for (const kind of ['draft', 'revise'] as const) {
        const bodies = await writerBodies(industry, language, kind);
        for (const body of bodies) {
          assert.deepEqual(leaks(body), [], `${industry} ${language} ${kind}`);
          // The named exceptions stay: the desire-2 row of the Life Force 8 table.
          assert.ok(body.includes('enjoyment of food and beverages'), `${industry} ${language} ${kind}: the desire-2 row stays`);
          // The neutral replacements of the three code residues are in the system message.
          assert.ok(body.includes('usual desires of the category or social approval'), `${industry} ${language} ${kind}: lf8 residue`);
          assert.ok(body.includes('real quantity or time limit'), `${industry} ${language} ${kind}: frames residue`);
          assert.ok(body.includes('hours and offer factual'), `${industry} ${language} ${kind}: blindspots residue`);
        }
      }
    }
  }
});

test('A2: the "never holds" CTA line for a non-food industry stays in the user message', async () => {
  const row = industryRow('professional-services');
  const body = (await writerBodies('professional-services', 'zh', 'draft'))[0] ?? '';
  const line = row.cta_blocked.length === 0 ? undefined : `A call to action never holds ${row.cta_blocked.join(', ')} for this brand.`;
  assert.ok(line !== undefined && body.includes(line), 'the row blocks the food verbs and the user message names them');
});

// --- #286 A2: the shopfront wording that stays out of every non-food writer message ---------------------
// The scan reads calls[0] only (system and user). The repair call echoes the fake
// reply, which holds "a counter card in the shop", so a scan of every call turns
// red for a reason that is not in the prompt.

const SHOPFRONT = ['recipes', 'appetite', 'walk in', 'group booking', 'last sitting', 'store visit with friends', 'the shop', 'shops', 'a shop', 'capacity-limited shops', 'hours and menu'];
const shopLeaks = (text: string): string[] => SHOPFRONT.filter((phrase) => text.toLowerCase().includes(phrase));

test('#286 A2: the shopfront leak check can fail: each seeded phrase is caught', () => {
  for (const phrase of SHOPFRONT) assert.ok(shopLeaks(`a line with ${phrase} in it`).includes(phrase), phrase);
  assert.deepEqual(shopLeaks('a clean line'), []);
});

test('#286 A2: the first writer call of five non-food industries holds no shopfront wording', async () => {
  for (const industry of ['construction', 'professional-services', 'manufacturing', 'interior-design', 'general']) {
    for (const language of ['en', 'zh'] as const) {
      for (const kind of ['draft', 'revise'] as const) {
        const first = (await writerBodies(industry, language, kind))[0] ?? '';
        const where = `${industry} ${language} ${kind}`;
        assert.deepEqual(shopLeaks(first), [], where);
        // The named exceptions stay: the desire-2 row, the "never holds" CTA line (a row that blocks verbs) and how to order.
        assert.ok(first.includes('enjoyment of food and beverages'), `${where}: the desire-2 row stays`);
        assert.ok(first.includes('how to order'), `${where}: how to order stays`);
        assert.ok(industryRow(industry).cta_blocked.length > 0, `${where}: the industry row blocks CTA verbs`);
        assert.ok(first.includes('A call to action never holds'), `${where}: the CTA ban line stays`);
        // The neutral replacements.
        assert.ok(first.includes('a confirmed count or a confirmed deadline'), `${where}: B15`);
        assert.ok(first.includes('an easy first step'), `${where}: angle example`);
        assert.ok(first.includes('where to find the business'), `${where}: find-and-buy`);
      }
    }
  }
});

// --- #286 A3: menu 5 in the request prompt -------------------------------------------------------------

const menuRow = (prompt: string, start: string): string => prompt.split('\n').find((l) => l.startsWith(start)) ?? '';
const RAW_OPTIONS = ['walk in', 'group booking', 'map or profile', 'message/chat'];

test('#286 A3: the CTA destination row of the draft and revise request is in the industry wording', () => {
  for (const build of [draftPrompt, revisePrompt]) {
    const food = menuRow(build('food'), '| 5 CTA destination |');
    assert.ok(food.includes('Come to the shop'));
    assert.ok(food.includes('Book as a group'));
    for (const industry of ['construction', 'manufacturing', 'interior-design']) {
      const row = menuRow(build(industry), '| 5 CTA destination |');
      assert.ok(row.includes('Visit the site') && row.includes('Arrange a group visit'), industry);
      assert.ok(!row.includes('shop'), industry);
    }
    const services = menuRow(build('professional-services'), '| 5 CTA destination |');
    assert.ok(services.includes('Visit in person'));
    assert.ok(!services.includes('shop'));
    for (const industry of ['food', 'construction', 'professional-services', 'general']) {
      const row = menuRow(build(industry), '| 5 CTA destination |');
      for (const raw of RAW_OPTIONS) assert.ok(!row.includes(raw), `${industry}: no raw option key ${raw}`);
    }
  }
});

test('#286 A3: the shared system prompt holds no CTA destination row', () => {
  for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) {
    assert.ok(!system.includes('5 CTA destination'));
    assert.ok(!system.includes('Come to the shop'));
  }
});

// --- A6: the proof row of the request prompt -------------------------------------------------------

const assumed: Assumptions = { purpose: { value: 'conversion', given: true }, audience: { value: '業主', given: false }, platform: { value: 'Facebook', given: false } };
const draftPrompt = (industry: string): string => buildDraftPrompt({ brief: 'A poster', brand_text: 'text', purpose: 'conversion', brand_profile: { industry } });
const revisePrompt = (industry: string): string =>
  buildRevisePrompt({ brief: 'A poster', brand_text: 'text', provider: 'gemini', brand_profile: { industry }, previous, comment: 'shorter' } as ReviseRequest, assumed);

test('A6: the proof row of the draft and revise request lists the photo in the industry wording', () => {
  for (const build of [draftPrompt, revisePrompt]) {
    const food = build('food');
    assert.ok(food.includes('A photo of the product as served'));
    assert.ok(!food.includes('A photo of the real product or finished work'));
    for (const industry of ['construction', 'professional-services', 'general']) {
      const text = build(industry);
      assert.ok(text.includes('A photo of the real product or finished work'), industry);
      assert.ok(!text.includes('as served'), industry);
    }
  }
});

test('A6: the proof row keeps its decision cell and the closing sentence as the guide writes them', () => {
  const row = draftPrompt('construction').split('\n').find((l) => l.startsWith('| 8 Proof |')) ?? '';
  assert.ok(row.includes(`"Decide '4 none' only when they already said none."`));
  assert.ok(row.includes('"Never invent a star, a quote, or a crossed-out price."'));
  assert.ok(row.includes('A real customer review, pasted in'));
});

// --- #296: menu 7 in the request prompt ----------------------------------------------------------------

const CHANNEL_REMARK = '(size UNVERIFIED for Threads, print, FB Stories/Reels)';
const optionsCell = (row: string): string => row.split('|')[4] ?? '';

test('#296: the channel row of the draft and revise request is in the industry wording', () => {
  for (const build of [draftPrompt, revisePrompt]) {
    assert.equal(optionsCell(menuRow(build('food'), '| 7 Channel |')).trim(), 'Facebook; Instagram; LINE; Google business page; Printed material in the shop; Threads');
    for (const industry of ['construction', 'manufacturing', 'interior-design', 'professional-services', 'general', 'lodging', 'retail']) {
      const text = build(industry);
      assert.equal(optionsCell(menuRow(text, '| 7 Channel |')).trim(), 'Facebook; Instagram; LINE; Google business page; Printed material; Threads', industry);
      assert.ok(!text.includes('in-store print'), `${industry}: no raw option key`);
    }
  }
});

test('#296: the channel remark stays in the request, outside the options cell', () => {
  for (const build of [draftPrompt, revisePrompt]) {
    for (const industry of ['food', 'construction']) {
      const text = build(industry);
      assert.equal(text.split(CHANNEL_REMARK).length, 2, `${industry}: the remark once`);
      assert.ok(!optionsCell(menuRow(text, '| 7 Channel |')).includes('UNVERIFIED'), `${industry}: not in the options cell`);
    }
  }
});

test('#296: the shared system prompt holds no channel row and no in-store print', () => {
  for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) {
    assert.ok(!system.includes('7 Channel'));
    assert.ok(!system.includes('in-store print'));
  }
});

test('#296: the first construction writer call holds no in-store print; the food call holds its label', async () => {
  for (const kind of ['draft', 'revise'] as const) {
    const construction = (await writerBodies('construction', 'en', kind))[0] ?? '';
    assert.ok(!construction.includes('in-store print'), kind);
    assert.ok(construction.includes('Printed material; Threads'), kind);
    const food = (await writerBodies('food', 'en', kind))[0] ?? '';
    assert.ok(food.includes('Printed material in the shop'), kind);
    assert.ok(food.includes(CHANNEL_REMARK) && construction.includes(CHANNEL_REMARK), kind);
  }
});

test('#296: rows 5 and 8 of the request are byte-identical to main for food and construction', () => {
  // The baseline is the rows of industryMenuLines on main (cc7fd4e); the channel remark is not in these rows.
  const rowsOf = (industry: string): string[] => industryMenuLines(industry).filter((l) => l.startsWith('| 5 ') || l.startsWith('| 8 '));
  assert.deepEqual(rowsOf('food'), ["| 5 CTA destination | conversion: ask (destination changes the QR); social: ask (\"the metric follows the verb\"); brand: ask | the sentence names the destination | conversion: Send a message; Open the map or the shop page; Come to the shop; Book as a group; social: Save the post, Tag a friend, Leave a comment; brand: A soft invitation; No call to action. \"A booking verb on a social or brand poster means go back to menu 1.\" |", "| 8 Proof | \"before any conversion copy, unless the colleague already said there is no proof\" | \"Decide '4 none' only when they already said none.\" | A photo of the product as served; A real customer review, pasted in; Real offer facts: item, price, dates; Nothing to show yet. \"Never invent a star, a quote, or a crossed-out price.\" |"]);
  assert.deepEqual(rowsOf('construction'), ["| 5 CTA destination | conversion: ask (destination changes the QR); social: ask (\"the metric follows the verb\"); brand: ask | the sentence names the destination | conversion: Send a message; Open the map or the brand page; Visit the site; Arrange a group visit; social: Save the post, Tag a friend, Leave a comment; brand: A soft invitation; No call to action. \"A booking verb on a social or brand poster means go back to menu 1.\" |", "| 8 Proof | \"before any conversion copy, unless the colleague already said there is no proof\" | \"Decide '4 none' only when they already said none.\" | A photo of the real product or finished work; A real customer review, pasted in; Real offer facts: item, price, dates; Nothing to show yet. \"Never invent a star, a quote, or a crossed-out price.\" |"]);
});

// --- A4: the destinations of the 2.12 suggestion (#271) ---------------------------------------------

const FACTS = { purpose: 'social', proof_supplied: true, channel_named: true, date_named: true, audience_named: true, laws: [] as string[] };
const suggestion = (industry: string | undefined): string[] => noteBlocks({ ...FACTS, ...(industry === undefined ? {} : { industry }) }, false).suggestions('收藏起來');

test('A4: the food social suggestion is the line it was before the change', () => {
  // Pinned from main cfe9466 (the 2.12 row held "[預約]、查看地圖或到店", which fillSlots prints after the space).
  assert.ok(suggestion('food').includes('行動：收藏起來，可改為 預約、查看地圖或到店'));
});

test('A4: every row fills the 2.12 destination slot from its own value; no slot or literal 去處 ships', () => {
  const expected: Record<string, string> = {
    general: '預約或私訊',
    food: '預約、查看地圖或到店',
    lodging: '預約或查看地圖',
    retail: '查看地圖或到店',
    construction: '洽詢或預約估價',
    manufacturing: '洽詢或索取型錄',
    'interior-design': '預約丈量或參觀作品',
    'professional-services': '預約諮詢',
  };
  assert.deepEqual(INDUSTRY_ROWS.map((r) => r.id), Object.keys(expected));
  for (const row of INDUSTRY_ROWS) {
    assert.equal(row.cta_destinations, expected[row.id]);
    const lines = suggestion(row.id).filter((l) => l.startsWith('行動：'));
    assert.deepEqual(lines, [`行動：收藏起來，可改為 ${expected[row.id]}`], row.id);
  }
  for (const text of [...suggestion(undefined), ...suggestion('unknown-industry')]) assert.ok(!text.includes('去處') && !/[\[\]]/.test(text));
});

test('A4: construction and manufacturing suggestions hold no shopfront wording', () => {
  for (const industry of ['construction', 'manufacturing']) {
    const text = suggestion(industry).join('\n');
    assert.ok(text.includes('行動：'), `${industry}: the action line is there`);
    for (const word of ['到店', '查看地圖', '去處']) assert.ok(!text.includes(word), `${industry}: ${word}`);
  }
});

// --- A5: the note pattern (2.9) ---------------------------------------------------------------------

function noteResult(note: string, industry: string, brief = `${TEA.brief} ${note}`): boolean {
  const raw = JSON.stringify({ ...TEA.model_output, versions: TEA.model_output.versions.map((v, i) => (i === 0 ? { ...v, note } : v)) });
  return checkDraft(raw, { brief, brandText: TEA.brand_text, givenPurpose: 'conversion', industry }).ok;
}

test('A5: a phone note passes for food and for any other industry, and a note with no path is still refused', () => {
  for (const industry of ['food', 'construction']) {
    for (const note of ['訂位電話 02-2345-6789', '訂位電話請洽門市', '02-2345-6789', '洽詢專線 02-2345-6789', '0912-345-678']) {
      assert.equal(noteResult(note, industry), true, `${industry}: ${note}`);
    }
    // Control: the check can fail.
    assert.equal(noteResult('A nice winter cup', industry), false);
    assert.equal(noteResult('02-2345-6789', industry, TEA.brief), false, 'a phone the sources lack');
  }
});

const LAWS = ['食安法 §28', '公平法 §21'];
const CONVERSION = { purpose: 'conversion', proof_supplied: true, channel_named: true, date_named: true, audience_named: true, laws: LAWS };
const notesOf = (industry: string): string[] => noteBlocks({ ...CONVERSION, industry }, true).notes;
const FOOD_CONVERSION_NOTE = '行動要對應一個去處（預約、查看地圖或到店），海報上的 QR 會在出圖後另外合成';

test('295-A1: the food conversion note is the pinned line', () => {
  assert.equal(notesOf('food')[0], FOOD_CONVERSION_NOTE);
});

test('295-A2: every row: the conversion note holds its own destinations and the pack note opens with its label, never the raw id', () => {
  const expected: Record<string, [string, string]> = {
    general: ['一般', '預約或私訊'],
    food: ['餐飲', '預約、查看地圖或到店'],
    lodging: ['住宿', '預約或查看地圖'],
    retail: ['零售', '查看地圖或到店'],
    construction: ['營造工程', '洽詢或預約估價'],
    manufacturing: ['製造', '洽詢或索取型錄'],
    'interior-design': ['室內設計', '預約丈量或參觀作品'],
    'professional-services': ['專業服務', '預約諮詢'],
  };
  assert.deepEqual(INDUSTRY_ROWS.map((r) => r.id), Object.keys(expected));
  for (const row of INDUSTRY_ROWS) {
    const [label, destinations] = expected[row.id] ?? ['', ''];
    const notes = notesOf(row.id);
    assert.equal(notes.length, 2, row.id);
    assert.equal(notes[0], `行動要對應一個去處（${destinations}），海報上的 QR 會在出圖後另外合成`, row.id);
    assert.equal(notes[1], `${label} 廣告不能寫療效、第一／唯一／100%、虛構限量或價格（食安法 §28、公平法 §21）`, row.id);
    assert.ok(!notes.join('\n').includes(row.id), `${row.id}: raw id`);
    assert.ok(!notes.join('\n').includes('訊息、地圖、預約電話'), `${row.id}: fixed destinations`);
  }
});

test('295-A3: construction and manufacturing conversion notes hold no map, booking phone or shop visit', () => {
  for (const industry of ['construction', 'manufacturing']) {
    const note = notesOf(industry)[0] ?? '';
    assert.ok(note.startsWith('行動要對應一個去處'), industry);
    for (const word of ['地圖', '預約電話', '到店', '訊息']) assert.ok(!note.includes(word), `${industry}: ${word}`);
  }
});

test('295-A4: every row label equals the web-poster industryValues, zh and en', () => {
  const app = readFileSync(new URL('../web-poster/app.js', import.meta.url), 'utf8');
  const blocks = [...app.matchAll(/industryValues: \{([^}]*)\}/g)].map((b) => Object.fromEntries([...(b[1] ?? '').matchAll(/'?([a-z-]+)'?: '([^']+)'/g)].map((m) => [m[1], m[2]])));
  assert.equal(blocks.length, 2);
  const [en, zh] = blocks;
  assert.deepEqual(Object.fromEntries(INDUSTRY_ROWS.map((r) => [r.id, r.label.en])), en);
  assert.deepEqual(Object.fromEntries(INDUSTRY_ROWS.map((r) => [r.id, r.label.zh])), zh);
});

test('295-A5: an absent industry leaves the law note without a label', () => {
  const notes = noteBlocks(CONVERSION, true).notes;
  assert.equal(notes[0], '行動要對應一個去處（預約或私訊），海報上的 QR 會在出圖後另外合成');
  assert.equal(notes[1], '廣告不能寫療效、第一／唯一／100%、虛構限量或價格（食安法 §28、公平法 §21）');
});
