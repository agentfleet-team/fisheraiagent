// Browser test for the poster page (agentfleet-team/fisheraiagent#141, #142,
// #151, #157): a real Chromium against the poster service with a fake OIDC
// provider and fake provider APIs. No network, no real key.
// Run: npm run test:web (requires `npx playwright-core install chromium` once).
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createAuth, createOidcClient } from '../../src/auth.js';
import { createImageModel } from '../../src/poster/imagemodels.js';
import { createCopyModel } from '../../src/poster/models.js';
import { createVisionModel } from '../../src/poster/visionmodels.js';
import { activeTemplates } from '../../src/poster/templates.js';
import { createPosterService } from '../../src/poster/service.js';
import { fakeImageProviderFetch, fakeProviderFetch, fakeVisionProviderFetch, type FakeCall } from '../fakes-poster.js';
import { FakeOidcProvider, freePort } from '../fakes.js';
import { TEST_PICTURE, TEST_PICTURE_B64 } from '../poster-image-helpers.js';

const BRAND = readFileSync(new URL('../fixtures/poster/brand.txt', import.meta.url), 'utf8');
// The fake model's reply must hold for the brief and the brand each case
// submits. Most cases send a brief without "350 ml stoneware", so the one
// REQUEST quote of the shared draft becomes a BRAND quote the brand text holds.
const GOOD = (() => {
  const draft = JSON.parse(readFileSync(new URL('../fixtures/poster/draft-good.json', import.meta.url), 'utf8'));
  for (const v of draft.versions) {
    for (const p of v.selling_points) {
      if (p.source === 'REQUEST') Object.assign(p, { feature: '350 ml', source: 'BRAND', quote: 'Our mugs hold 350 ml' });
    }
  }
  assert.ok(BRAND.includes('Our mugs hold 350 ml'));
  return JSON.stringify(draft);
})();
const KEY = 'WEB-POSTER-KEY-OPENAI-q1w2';
const MODELS = { gemini: 'gem-model', openai: 'oai-model', xai: 'xai-model' } as const;
const SHOTS = fileURLToPath(new URL('./out/', import.meta.url));
const READY = '#job-form[data-ready]';

let server: Server;
let oidc: FakeOidcProvider;
let browser: Browser;
let base = '';
const calls: FakeCall[] = [];
const invited = new Set(['alice@example.com']);
// Texts the fake provider answers; each job's fake starts at index 0, so a
// test sets the whole array before each submission.
const TEXTS: string[] = [GOOD];
const JUDGE: string[] = [];
const setTexts = (...texts: string[]) => TEXTS.splice(0, TEXTS.length, ...texts);

before(async () => {
  oidc = new FakeOidcProvider();
  await oidc.start();
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = createPosterService({
    auth: createAuth({
      client: createOidcClient({
        clientId: oidc.clientId,
        clientSecret: oidc.clientSecret,
        issuer: oidc.issuer,
        redirectUri: `${base}/auth/callback`,
      }),
      sessionSecret: 'test-session-secret-0123456789',
    }),
    invited: () => invited,
    models: MODELS,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: MODELS[provider],
        fetchImpl: fakeProviderFetch({ provider, apiKey: KEY, texts: TEXTS, calls, localize: (lines) => lines.map((l) => `EN ${l}`) }, MODELS[provider]),
      }),
    imageModels: MODELS,
    imageModelFactory: (provider, apiKey) =>
      createImageModel({
        provider,
        apiKey,
        model: MODELS[provider],
        fetchImpl: fakeImageProviderFetch({ provider, apiKey: KEY, images: [TEST_PICTURE_B64], calls }, MODELS[provider]),
      }),
    // The check node's judge: a fresh fake per job, replying with JUDGE.
    visionModelFactory: (provider, apiKey) =>
      createVisionModel({
        provider,
        apiKey,
        model: MODELS[provider],
        fetchImpl: fakeVisionProviderFetch({ provider, apiKey: KEY, texts: JUDGE, calls }, MODELS[provider]),
      }),
    logSink: () => undefined,
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  mkdirSync(SHOTS, { recursive: true });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await oidc.stop();
});

// Saving is asynchronous (IndexedDB), so a check on the view waits for it.
const waitText = (page: Page, selector: string, re: RegExp) =>
  page.waitForFunction(([sel, src]) => new RegExp(src).test(document.querySelector(sel)?.textContent ?? ''), [selector, re.source] as const);

// The saved brand profile lives in IndexedDB: one record with the history
// store and the working photo references.
const readProfileRecord = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ store: { versions: { profile: { photos?: unknown[]; industry?: string; locale?: string } }[] }; photos: { product?: string }[] }>((resolve, reject) => {
        const open = indexedDB.open('poster-brand', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('kv').objectStore('kv').get('profile');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        };
      }),
  );

const readPosterRecord = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ versions: { check?: { status: string } }[]; adopted: number }>((resolve, reject) => {
        const open = indexedDB.open('poster-brand', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('kv').objectStore('kv').get('posterVersions');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        };
      }),
  );

test('an invited member signs in, stores brand text and a key, and gets a draft', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  const providerRequests: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith(base) && !r.url().startsWith(oidc.issuer)) providerRequests.push(r.url());
  });
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'empty');
  assert.deepEqual(await page.locator('#provider-select option').allTextContents(), ['Gemini', 'OpenAI', 'xAI (Grok)']);

  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  assert.match((await page.textContent('#keys-state')) ?? '', /openai/);
  await page.click('#close-drawer');

  await page.selectOption('#provider-select', 'openai');
  await page.fill('#brief-input', 'Poster for the autumn mug launch. Highlight the 350 ml stoneware mug in moss green.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  // Three strategy-differentiated version cards, each with its angle label.
  assert.equal(await page.locator('#versions .version-card').count(), 3);
  const first = page.locator('#versions .version-card').nth(0);
  assert.equal(await first.locator('h2').textContent(), 'A mug made slowly');
  assert.equal(await first.locator(':scope > ul > li').count(), 3);
  assert.match((await first.locator('.v-label').textContent()) ?? '', /a quiet morning cup/);
  // The assumptions line marks given vs assumed, and the questions render.
  assert.match((await page.textContent('#assumptions')) ?? '', /^EN 我先這樣假設/);
  assert.equal(await page.locator('#questions > li').count(), 3);
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'copy');
  // The key went to the service only; the browser called no provider.
  assert.deepEqual(providerRequests, []);
  assert.equal(calls.at(-1)?.provider, 'openai');
  await context.close();
});

// Copy checks (agentfleet-team/fisheraiagent#181): the service result may carry
// plain hints, the situational notes and an adjust block per version. The page
// shows them as text and keeps them out of the draft it sends on.
test('hints, notes and the adjust block show as plain text and stay out of the draft', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.route('**/v1/copy-jobs/*', async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    if (json.result) {
      json.result.versions[0].hints = ['HINT-LINE the body could say more'];
      json.result.versions[0].adjust = ['ADJUST-LINE try a shorter action'];
      json.result.adjust_title = 'ADJUST-TITLE';
      json.result.reminders = { title: 'REMINDERS-TITLE', items: ['REMINDER-LINE no proof was given'] };
      json.result.questions = [{ field: 'platform', text: 'Which platform?', options: ['Facebook', 'Instagram'] }];
      json.result.field_order = ['headline', 'sub', 'body', 'note', 'cta', 'feeling', 'selling_points'];
      json.result.versions[0].note = 'NOTE-LINE https://example.com/visit';
      json.result.assumptions_line = 'ASSUMPTIONS-LINE from the service';
      json.result.reply = 'REPLY-LINE <b>as text</b>';
    }
    await route.fulfill({ response: res, json });
  });
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');
  await page.fill('#brief-input', 'Poster for the autumn mug launch. Highlight the 350 ml stoneware mug in moss green.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  const first = page.locator('#versions .version-card').nth(0);
  // Hints and adjust lines show once, inside the single 'you can adjust' block.
  assert.match((await first.locator('.v-adjust').textContent()) ?? '', /ADJUST-TITLE[\s\S]*ADJUST-LINE[\s\S]*HINT-LINE|ADJUST-TITLE[\s\S]*HINT-LINE[\s\S]*ADJUST-LINE/);
  assert.doesNotMatch((await page.locator('#versions .version-card').nth(1).locator('.v-adjust').allTextContents()).join(' '), /HINT-LINE/);
  assert.match((await page.textContent('#reminders')) ?? '', /REMINDERS-TITLE[\s\S]*REMINDER-LINE/);
  // The choices of a question are a numbered list under the question.
  assert.equal(await page.locator('#questions > li > ol.q-options > li').count(), 2);
  assert.deepEqual(await page.locator('#questions .q-options li').allTextContents(), ['Facebook', 'Instagram']);
  assert.equal(await page.locator('#questions .q-options').evaluate((el) => getComputedStyle(el).listStyleType), 'decimal');
  // The card shows the fields in the order the service sends (the output template).
  const order = await first.evaluate((card) =>
    Array.from(card.children)
      .map((c) => (c.classList.contains('v-note') ? 'note' : c.tagName === 'H2' ? 'headline' : c.classList.contains('sub') ? 'sub' : c.classList.contains('cta') ? 'cta' : c.classList.contains('v-feeling') ? 'feeling' : c.tagName === 'UL' ? 'selling_points' : c.tagName === 'P' && !c.className ? 'body' : ''))
      .filter((n) => n !== ''),
  );
  assert.deepEqual(order, ['headline', 'sub', 'body', 'note', 'cta', 'feeling', 'selling_points']);
  assert.equal(await first.locator('.v-note').textContent(), 'NOTE-LINE https://example.com/visit');
  // The reply-rule lines the service wrote are the lines shown.
  assert.equal(await page.textContent('#assumptions'), 'ASSUMPTIONS-LINE from the service');
  assert.equal(await page.textContent('#strategist-reply'), 'REPLY-LINE <b>as text</b>');
  assert.equal(await page.locator('#strategist-reply b').count(), 0);
  assert.equal(await page.isHidden('#scope-line'), true);
  // Approve: the final copy holds the five copy fields only.
  await first.locator('.v-approve').click();
  const finalText = (await page.textContent('#final-text')) ?? '';
  assert.doesNotMatch(finalText, /HINT-LINE|ADJUST-LINE|NOTE-LINE/);
  await context.close();
});

// Numbered choices answered in the comment box end up as the choices
// themselves — one line can answer several questions ("1: 1, 2: 2",
// agentfleet-team/fisheraiagent#207). A comment that is answers alone
// regenerates through the draft node: three new versions, no scope line
// (agentfleet-team/fisheraiagent#210).
test('a revision that only answers numbered choices regenerates three versions with no scope line', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  let first = true;
  await page.route('**/v1/copy-jobs/*', async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    if (json.result && first) {
      first = false;
      json.result.questions = [
        { field: 'purpose', text: 'What is the poster for?', options: ['Sell or bring people in', 'Get likes and shares', 'Show what the brand stands for'] },
        { field: 'platform', text: 'Which platform?', options: ['Facebook', 'Instagram'] },
      ];
      json.result.assumptions.purpose = { value: 'social', given: false };
      json.result.assumptions.platform = { value: 'not decided', given: false };
    }
    await route.fulfill({ response: res, json });
  });
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');
  await page.fill('#brief-input', 'Poster for the autumn mug launch. Highlight the 350 ml stoneware mug in moss green.');
  setTexts(GOOD);
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  assert.equal(await page.isHidden('#scope-line'), true, 'a draft has no scope line');
  assert.equal(await page.locator('#questions > li').count(), 2);
  await page.locator('#versions .version-card').nth(0).locator('.v-revise').click();
  setTexts(GOOD);
  const revisePost = page.waitForRequest((r) => r.url().includes('/v1/copy-jobs') && r.method() === 'POST');
  await page.fill('#comment-input', '1: 1, 2: 2');
  await page.click('#revise-btn');
  await page.waitForFunction(() => document.querySelectorAll('#versions .version-card').length === 6);
  // Each number resolved against the rendered list: purpose 1 is the sell
  // label (the internal 'conversion'), platform 2 is Instagram — not Facebook.
  const reviseBody = (await revisePost).postDataJSON();
  assert.equal(reviseBody.note_facts != null, true, 'the revise request echoes the draft note_facts');
  assert.match((await page.textContent('#assumptions')) ?? '', /^EN 我先這樣假設.*目標＝促銷成交（讓人了解、聯絡或報名）（你提供）.*平台＝Instagram（你提供）/);
  assert.equal(await page.isHidden('#scope-line'), true, 'a regenerating answer round is a fresh draft, not a field-scoped change');
  assert.equal(await page.locator('#questions > li').count(), 1, 'only the still-assumed audience question stays');
  await context.close();
});

test('a job without the chosen provider key opens Settings and sends nothing', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  const before = calls.length;
  await page.fill('#brief-input', 'A poster');
  await page.click('#submit-btn');
  await page.waitForSelector('#settings-drawer:not([hidden])');
  assert.equal(calls.length, before);
  await context.close();
});

test('the drawer edits the brand profile; jobs carry it and a photo links to its product', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);

  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#product-add');
  const product = page.locator('#products-list .profile-item').first();
  await product.getByPlaceholder('Product name').fill('招牌筆記本');
  await product.locator('textarea').fill('紙張\n棉線');
  await page.click('#audience-add');
  const segment = page.locator('#audience-list .profile-item').first();
  await segment.locator('input').nth(0).fill('上班族');
  await segment.locator('input').nth(1).fill('快速方便');
  await segment.locator('input').nth(2).fill('怕踩雷');
  await page.fill('#position-word', '耐用');
  await page.fill('#position-category', '文具店');
  await page.fill('#position-ladder', 'seeded comparison');
  await page.fill('#position-proof', '店內使用再生紙張\n \n開業十年');
  await page.fill('#position-rejected', '便宜，隨便');
  await page.fill('#position-compared', '超市文具');
  await page.fill('#position-alternatives', '巷口文具店，連鎖書店');
  await page.fill('#position-availability-address', '示範路12號');
  await page.fill('#position-availability-hours', '每日 09:00-18:00');
  await page.fill('#position-availability-order', 'notebook.example/order');
  await page.fill('#position-distinctive-phrase', '好寫每一天');
  await page.fill('#position-distinctive-marks', '藍色方框');
  await page.click('#colour-add');
  await page.setInputFiles('#photos-input', { name: 'notebook.png', mimeType: 'image/png', buffer: TEST_PICTURE });
  await page.waitForSelector('#photos-preview .photo-cell select');
  await page.selectOption('#photos-preview .photo-cell select', '招牌筆記本');
  await page.click('#save-settings');
  // The "what we know" view shows the one word in plain words.
  await waitText(page, '#know-counts', /Your one word.*耐用/s);
  const summary = await page.textContent('#know-counts') ?? '';
  for (const value of ['耐用', '文具店', 'seeded comparison', '店內使用再生紙張', '便宜', '超市文具', '巷口文具店', '示範路12號', 'notebook.example/order', '好寫每一天', '藍色方框']) {
    assert.ok(summary.includes(value), 'Missing saved position detail: ' + value);
  }
  // The two gates of the one word are asked in plain words; a "no" shows a suggestion and blocks nothing.
  assert.equal(await page.locator('#guide-gates select').count(), 2);
  assert.ok(!(await page.textContent('#guide-gates'))?.includes('Promise only what you can keep'));
  await page.selectOption('#gate-delivered', 'no');
  await waitText(page, '#guide-gates', /Promise only what you can keep every day/);
  assert.equal(await page.inputValue('#position-word'), '耐用', 'a failed gate never removes the word');

  // The link lives on the stored photo.
  const stored = (await readProfileRecord(page)).photos;
  assert.equal(stored[0]?.product, '招牌筆記本');
  await page.click('#close-drawer');

  await page.selectOption('#provider-select', 'openai');
  setTexts(GOOD);
  const jobRequest = page.waitForRequest((r) => r.url().includes('/v1/copy-jobs'));
  await page.fill('#brief-input', 'Poster for the notebook launch.');
  await page.click('#submit-btn');
  const body = (await jobRequest).postDataJSON();
  assert.equal(body.brand_profile.story, BRAND.trim());
  assert.deepEqual(body.brand_profile.products, [{ name: '招牌筆記本', contents: ['紙張', '棉線'] }]);
  assert.deepEqual(body.brand_profile.audience, [{ name: '上班族', cares: '快速方便', pain: '怕踩雷' }]);
  assert.deepEqual(body.brand_profile.colours, [await page.evaluate<string>('MEMBER_PALETTE.defaultColour')]);
  assert.deepEqual(body.brand_profile.position, {
    category: '文具店',
    compared: '超市文具',
    alternatives: ['巷口文具店', '連鎖書店'],
    ladder: 'seeded comparison',
    word: '耐用',
    delivered: 'no',
    proof: ['店內使用再生紙張', '開業十年'],
    rejected: ['便宜', '隨便'],
    availability: { address: '示範路12號', hours: '每日 09:00-18:00', order: 'notebook.example/order' },
    distinctive: { phrase: '好寫每一天', marks: ['藍色方框'] },
  });
  // A copy job carries no asset bytes; assets ride only on image jobs.
  assert.ok(!('logo' in body.brand_profile) && !('photos' in body.brand_profile));
  await page.waitForSelector('#result:not([hidden])');
  await context.close();
});

test('industry and locale round-trip through Settings, the stored profile and the job request', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);

  await page.click('#settings-btn');
  const industryValues = await page.locator('#industry-select option').evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
  assert.deepEqual(industryValues, [
    'general',
    'food',
    'lodging',
    'retail',
    'construction',
    'manufacturing',
    'interior-design',
    'professional-services',
  ]);
  const localeValues = await page.locator('#locale-select option').evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
  assert.deepEqual(localeValues, ['zh-TW', 'zh-CN', 'en']);
  assert.notEqual(await page.getAttribute('#industry-select', 'required'), null);
  assert.equal(await page.inputValue('#industry-select'), 'general');
  assert.equal(await page.inputValue('#locale-select'), 'en');

  await page.selectOption('#industry-select', 'construction');
  await page.selectOption('#locale-select', 'zh-CN');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  await waitText(page, '#know-version', /version 1/);
  const saved = (await readProfileRecord(page)).store.versions.at(-1)?.profile;
  assert.equal(saved?.industry, 'construction');
  assert.equal(saved?.locale, 'zh-CN');
  await page.click('#close-drawer');

  await page.reload();
  await page.waitForSelector(READY);
  await page.click('#settings-btn');
  assert.equal(await page.inputValue('#industry-select'), 'construction');
  assert.equal(await page.inputValue('#locale-select'), 'zh-CN');
  await page.click('#close-drawer');

  await page.selectOption('#provider-select', 'openai');
  setTexts(GOOD);
  const jobRequest = page.waitForRequest((r) => r.url().includes('/v1/copy-jobs') && r.method() === 'POST');
  await page.fill('#brief-input', 'Poster for the formwork hire launch.');
  await page.click('#submit-btn');
  const body = (await jobRequest).postDataJSON();
  assert.equal(body.brand_profile.industry, 'construction');
  assert.equal(body.brand_profile.locale, 'zh-CN');
  await page.waitForSelector('#result:not([hidden])');
  await context.close();
});

const brandSetupGrows = async (pad: number) => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.selectOption('#provider-select', 'openai');

  await page.click('#settings-btn');
  await page.fill('#key-openai', KEY);
  await page.fill('#brand-input', BRAND);
  assert.match(await page.textContent('#know-version') ?? '', /Nothing saved yet/);
  const files = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ name: `d${i}.png`, mimeType: 'image/png', buffer: Buffer.concat([TEST_PICTURE, Buffer.from([i + Date.now() % 251]), Buffer.alloc(pad)]) }));
  await page.setInputFiles('#photos-input', files(3));
  await page.waitForFunction(() => document.querySelectorAll('#photos-preview .photo-cell').length === 3);
  const descriptions = ['red notebook', 'green pen', 'paper clips'];
  for (let i = 0; i < 3; i++) await page.locator('#photos-preview .photo-cell input[type="text"]').nth(i).fill(descriptions[i] ?? '');
  await page.click('#save-settings');
  await waitText(page, '#know-version', /version 1/);
  await page.click('#close-drawer');

  setTexts(GOOD);
  const first = page.waitForRequest((r) => r.url().includes('/v1/copy-jobs'));
  await page.fill('#brief-input', 'Poster for the notebook launch.');
  await page.click('#submit-btn');
  assert.equal((await first).postDataJSON().brand_profile_version, 1);
  await page.waitForSelector('#result:not([hidden])');

  // Two more photos join the three; nothing is replaced.
  await page.click('#settings-btn');
  await page.setInputFiles('#photos-input', files(2).map((f, i) => ({ ...f, buffer: Buffer.concat([f.buffer, Buffer.from([200 + i])]) })));
  await page.waitForFunction(() => document.querySelectorAll('#photos-preview .photo-cell').length === 5);
  await page.click('#save-settings');
  await waitText(page, '#know-version', /version 2/);
  assert.equal(await page.locator('#know-photos .know-photo').count(), 5);
  const captions = await page.locator('#know-photos figcaption').allTextContents();
  assert.ok(captions[0]?.includes('red notebook'), captions.join('|'));
  assert.equal(await page.locator('#know-history li').count(), 2);
  assert.match((await page.locator('#know-history li').first().textContent()) ?? '', /^v2 .*\+2 photos/);
  await page.click('#close-drawer');

  setTexts(GOOD);
  const second = page.waitForRequest((r) => r.url().includes('/v1/copy-jobs'));
  await page.fill('#brief-input', 'Another poster for the notebook.');
  await page.click('#submit-btn');
  assert.equal((await second).postDataJSON().brand_profile_version, 2);
  await page.waitForFunction(() => !document.querySelector('#submit-btn')?.hasAttribute('disabled'));

  // The history survives a reload, and version 1 stays readable in storage.
  await page.reload();
  await page.waitForSelector(READY);
  const { store } = await readProfileRecord(page);
  assert.equal(store.versions.length, 2);
  assert.equal(store.versions[0].profile.photos.length, 3);
  assert.equal(store.versions[1].profile.photos.length, 5);
  // The page reads both versions back: the view still shows version 2 with five photos.
  await page.click('#settings-btn');
  await waitText(page, '#know-version', /version 2/);
  assert.equal(await page.locator('#know-photos .know-photo').count(), 5);
  assert.equal(await page.locator('#know-history li').count(), 2);
  await page.click('#close-drawer');

  // A product the briefs name that has no photo becomes the one hint; linking a photo clears it.
  await page.click('#settings-btn');
  await page.click('#product-add');
  await page.locator('#products-list .profile-item').first().getByPlaceholder('Product name').fill('notebook');
  await page.click('#save-settings');
  await waitText(page, '#guide-next h4', /photo of notebook/);
  // One suggestion only: the guide shows it, and no second copy of the advice exists.
  assert.equal(await page.locator('#guide-next h4:visible').count(), 1);
  assert.equal(await page.locator('#know-next').count(), 0);
  assert.equal(await page.getByText(/photo of notebook/i).and(page.locator(':visible')).count(), 1);
  await page.selectOption('#photos-preview .photo-cell select >> nth=0', 'notebook');
  await page.click('#save-settings');
  await page.waitForFunction(() => !/photo of notebook/i.test(document.querySelector('#guide-next')?.textContent ?? ''));
  await context.close();
};

test('brand setup grows: three photos, a job, two more photos, a job; the view shows version 2 with five photos', () => brandSetupGrows(0));

test('brand setup grows with photos of about 900 KB each and both versions survive a reload', () => brandSetupGrows(900_000));

test('a profile saved in localStorage by the earlier page moves into IndexedDB once', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  const slowdown = Number(process.env.POSTER_CPU_SLOWDOWN ?? '1');
  if (slowdown > 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
  }
  await page.goto(base);
  await page.evaluate(
    ({ data }) => {
      const asset = { mime_type: 'image/png', data };
      localStorage.setItem('poster.photos', JSON.stringify([{ ...asset, description: 'old notebook' }]));
      localStorage.setItem('poster.products', JSON.stringify([{ name: 'notebook', contents: [] }]));
    },
    { data: TEST_PICTURE_B64 },
  );
  await page.reload();
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.waitForSelector('html[data-profile-migrated]', { state: 'attached' });
  const record = await readProfileRecord(page);
  assert.equal(record.photos.length, 1);
  assert.equal(await page.evaluate(() => localStorage.getItem('poster.photos')), null);
  await page.click('#settings-btn');
  assert.equal(await page.locator('#photos-preview .photo-cell').count(), 1);
  assert.equal(await page.locator('#photos-preview .photo-cell input[type="text"]').inputValue(), 'old notebook');
  await context.close();
});

test('a failed save shows one plain line and keeps the previous saved version', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.setInputFiles('#photos-input', { name: 'a.png', mimeType: 'image/png', buffer: TEST_PICTURE });
  await page.waitForFunction(() => document.querySelectorAll('#photos-preview .photo-cell').length === 1);
  await page.click('#save-settings');
  await waitText(page, '#know-version', /version 1/);

  // The next write fails: the saved version must stay at version 1.
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('quota', 'QuotaExceededError');
    };
  });
  await page.setInputFiles('#photos-input', { name: 'b.png', mimeType: 'image/png', buffer: Buffer.concat([TEST_PICTURE, Buffer.from([7])]) });
  await page.waitForFunction(() => document.querySelectorAll('#photos-preview .photo-cell').length === 2);
  await page.waitForFunction(() => /could not save/i.test(document.getElementById('assets-state')?.textContent ?? ''));
  await page.click('#save-settings');
  await waitText(page, '#status', /could not save/i);
  await waitText(page, '#know-version', /version 1/);
  await context.close();
  // A reload (fresh context, same profile dir is not shared) would show version 1; the record is checked below.
});

test('an empty profile never blocks a job and names no version', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  // POSTER_CPU_SLOWDOWN=4 runs the check under a 4x CPU slowdown.
  const slowdown = Number(process.env.POSTER_CPU_SLOWDOWN ?? '1');
  if (slowdown > 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
  }
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.selectOption('#provider-select', 'openai');
  await page.click('#settings-btn');
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  await page.click('#close-drawer');
  setTexts(GOOD);
  // Both waiters register before the submit: a response event only reaches a
  // waiter that already exists, so one created after the request fires can
  // miss a fast 202 and hang until the timeout (agentfleet-team/fisheraiagent#174).
  const req = page.waitForRequest((r) => r.url().includes('/v1/copy-jobs') && r.method() === 'POST');
  const accepted = page.waitForResponse((r) => r.url().includes('/v1/copy-jobs') && r.request().method() === 'POST');
  await page.fill('#brief-input', 'Poster for the notebook launch.');
  await page.click('#submit-btn');
  const body = (await req).postDataJSON();
  assert.ok(!('brand_profile_version' in body));
  assert.deepEqual(body.brand_profile, { industry: 'general', locale: 'en' });
  // The service accepted it: an empty profile blocks nothing.
  assert.equal((await accepted).status(), 202);
  await context.close();
});

test('an uninvited member sees the fixed not-invited page', async () => {
  oidc.email = 'mallory@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector('h1');
  assert.equal(await page.textContent('h1'), 'Not invited yet');
  await context.close();
});

interface Draft {
  headline: string;
  sub: string;
  body: string;
  selling_points: string[];
  cta: string;
}
const md = (d: Draft) =>
  [`# ${d.headline}`, '', d.sub, '', d.body, '', ...d.selling_points.map((p) => `- ${p}`), '', d.cta, ''].join('\n');
const cardCount = (page: import('playwright-core').Page) => page.locator('#versions .version-card').count();

test('revisions: brief -> literal + model revisions -> approve v4 byte for byte; refresh keeps versions', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US', acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);

  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');

  setTexts(GOOD);
  await page.fill('#brief-input', 'Poster for the autumn mug launch. Highlight the 350 ml stoneware mug in moss green.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  assert.equal(await cardCount(page), 3);
  // The assumptions line marks given vs assumed; the questions render numbered.
  assert.match((await page.textContent('#assumptions')) ?? '', /^EN 我先這樣假設/);
  assert.equal(await page.locator('#questions > li').count(), 3);

  // Pick v1 as the revision base: its Revise button selects the card.
  await page.locator('#versions .version-card').nth(0).locator('.v-revise').click();
  assert.match((await page.textContent('#revise-target')) ?? '', /v1 · a quiet morning cup/);

  // A literal "field: text" comment is applied verbatim with no model call.
  let callsBefore = calls.length;
  await page.fill('#comment-input', 'headline: Autumn mugs, thrown slowly');
  await page.click('#revise-btn');
  await page.waitForFunction(() => document.querySelectorAll('#versions .version-card').length === 4);
  assert.equal(calls.length, callsBefore);
  const card4 = page.locator('#versions .version-card').nth(3);
  assert.equal(await card4.locator('h2').textContent(), 'Autumn mugs, thrown slowly');
  // A literal revision keeps the base version's angle label.
  assert.match((await card4.locator('.v-label').textContent()) ?? '', /a quiet morning cup/);

  // A direction comment goes to the model and returns one new version.
  setTexts(JSON.stringify({ changes: { cta: 'Reserve your autumn mug' }, angle: 'a quicker ask' }));
  await page.fill('#comment-input', 'Change the call to action.');
  await page.click('#revise-btn');
  await page.waitForFunction(() => document.querySelectorAll('#versions .version-card').length === 5);
  const card5 = page.locator('#versions .version-card').nth(4);
  assert.equal(await card5.locator('.cta span').textContent(), 'Reserve your autumn mug');
  assert.match((await card5.locator('.v-label').textContent()) ?? '', /a quicker ask/);

  // v4 = v1's draft with only the headline changed; byte-identical elsewhere.
  const { angle, feeling, life_forces, considered, headline_leads, hook, formula, selling_points, ...v1Rest } = JSON.parse(GOOD).versions[0];
  const v1Draft = { ...v1Rest, selling_points: selling_points.map((p: { feature: string; benefit: string }) => `${p.feature}: ${p.benefit}`) };
  const v4: Draft = { ...v1Draft, headline: 'Autumn mugs, thrown slowly' };
  const expected = md(v4);

  // Approve v4, not the latest. Approval makes no provider call.
  callsBefore = calls.length;
  await card4.locator('.v-approve').click();
  await page.waitForSelector('#final:not([hidden])');
  assert.equal(await page.textContent('#final-version'), 'v4');
  assert.equal(await page.textContent('#final-text'), expected);
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'approved');
  assert.equal(calls.length, callsBefore);

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#final-download')]);
  assert.equal(download.suggestedFilename(), 'poster-copy-v4.md');
  const downloadPath = await download.path();
  assert.ok(downloadPath);
  assert.equal(readFileSync(downloadPath, 'utf8'), expected);

  await page.click('#final-copy');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expected);

  await page.reload();
  await page.waitForSelector(READY);
  assert.equal(await cardCount(page), 5);
  assert.equal(await page.textContent('#final-text'), expected);
  // The stored versions hold each draft and label as returned, byte for byte.
  const stored = JSON.parse((await page.evaluate(() => localStorage.getItem('poster.versions'))) ?? '[]');
  assert.equal(stored.length, 5);
  assert.deepEqual(stored[3].draft, v4);
  assert.equal(stored[3].angle, 'a quiet morning cup');
  assert.equal('strategy' in stored[3], false);
  await context.close();
});

test('an approved copy becomes a poster the member can download', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US', acceptDownloads: true });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);

  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');

  setTexts(GOOD);
  await page.fill('#brief-input', 'Poster for the autumn mug launch.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  // The image button only works after approval.
  await page.locator('#versions .version-card').nth(0).locator('.v-approve').click();
  await page.waitForSelector('#final:not([hidden])');

  const callsBefore = calls.length;
  await page.click('#image-btn');
  await page.waitForSelector('#poster:not([hidden])', { timeout: 20_000 });
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'image');
  assert.match((await page.getAttribute('#poster-img', 'src')) ?? '', /^blob:/);
  // No assets were uploaded, so the gaps line names them.
  assert.match((await page.textContent('#poster-gaps')) ?? '', /logo/);
  // The image provider got one call with no member key in the body.
  const imageCall = calls.slice(callsBefore).find((c) => c.url.includes('/images/'));
  assert.ok(imageCall);
  assert.ok(!imageCall.body.includes(KEY));

  // Adopt marks the version and downloads it — no provider call.
  const callsBeforeAdopt = calls.length;
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#adopt-btn')]);
  assert.equal(download.suggestedFilename(), 'poster-v1-ig-4x5.png');
  const downloadPath = await download.path();
  assert.ok(downloadPath);
  // A real PNG came back.
  assert.deepEqual([...readFileSync(downloadPath).subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'adopted');
  assert.equal(calls.length, callsBeforeAdopt);
  await context.close();
});

test('a style-only photo set shows the missing-product note as plain words (IM-05)', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.setInputFiles('#photos-input', { name: 'mood.png', mimeType: 'image/png', buffer: TEST_PICTURE });
  await page.waitForSelector('#photos-preview .photo-cell select');
  await page.selectOption('#photos-preview .photo-cell select >> nth=1', 'style');
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');
  setTexts(GOOD);
  await page.fill('#brief-input', 'Poster for the autumn mug launch.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  await page.locator('#versions .version-card').nth(0).locator('.v-approve').click();
  await page.waitForSelector('#final:not([hidden])');
  await page.click('#image-btn');
  await page.waitForSelector('#poster:not([hidden])', { timeout: 20_000 });
  const note = (await page.textContent('#poster-gaps')) ?? '';
  assert.match(note, /only style photos were added/);
  assert.doesNotMatch(note, /product_|PRODUCT|_/);
  await context.close();
});

test('a poster version can be recomposed, picture-revised and adopted', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US', acceptDownloads: true });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);

  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');

  setTexts(GOOD);
  await page.fill('#brief-input', 'Poster for the autumn mug launch.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  await page.locator('#versions .version-card').nth(0).locator('.v-approve').click();
  await page.waitForSelector('#final:not([hidden])');

  // The format picker is fed from /v1/config.
  assert.deepEqual(await page.locator('#format-select option').allTextContents(), [
    'Instagram post (4:5)',
    'Story (9:16)',
    'Square post (1:1)',
    'Business profile square (1:1)',
    'Landscape canvas (3:2 picture, cropped)',
  ]);

  // The template picker: one card per active template, the default for
  // conversion preselected; a purpose filter with no match empties the grid;
  // picking a card selects it.
  const active = activeTemplates();
  assert.deepEqual(
    await page.locator('#template-grid .template-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-template')).sort()),
    active.map((t) => t.id).sort(),
  );
  assert.equal(await page.locator('#template-grid .template-card[aria-checked="true"]').getAttribute('data-template'), 'full-bleed-bottom-band');
  assert.equal(await page.locator('#template-grid .template-card svg rect').count() > 4, true);
  assert.ok((await page.locator('#category-select option').allTextContents()).includes('general'));
  await page.selectOption('#category-select', 'general');
  assert.equal(await page.locator('#template-grid .template-card').count(), active.filter((t) => t.category.includes('general')).length);
  await page.selectOption('#purpose-select', '');
  await page.locator('#template-grid .template-card[data-template="hero-top-band"]').click();
  assert.equal(await page.locator('#template-grid .template-card[aria-checked="true"]').getAttribute('data-template'), 'hero-top-band');

  await page.click('#image-btn');
  await page.waitForSelector('#poster:not([hidden])', { timeout: 20_000 });
  assert.equal(await page.locator('#iversions .version-tab').count(), 1);
  assert.equal(await page.inputValue('#e-template'), 'hero-top-band');

  // A text revision recomposes with zero provider calls.
  await page.fill('#e-headline', 'Edited headline');
  let callsBefore = calls.length;
  await page.click('#recompose-btn');
  await page.waitForFunction(() => document.querySelectorAll('#iversions .version-tab').length === 2);
  assert.equal(calls.length, callsBefore);
  assert.equal(await page.inputValue('#e-headline'), 'Edited headline');

  // A picture revision calls the image provider once, through the page.
  await page.fill('#pic-comment', 'make the background warmer');
  await page.click('#picture-revise-btn');
  await page.waitForFunction(() => document.querySelectorAll('#iversions .version-tab').length === 3);
  assert.equal(calls.slice(callsBefore).filter((c) => c.url.includes('/images/')).length, 1);

  // Changing the format picker without recomposing, then revising the
  // picture, keeps the revised version's own format.
  await page.selectOption('#e-format', 'story-9x16');
  await page.fill('#pic-comment', 'add a soft glow');
  await page.click('#picture-revise-btn');
  await page.waitForFunction(() => document.querySelectorAll('#iversions .version-tab').length === 4);
  assert.match((await page.textContent('#poster-version')) ?? '', /v4 · ig-4x5/);

  // Pick v1 back and adopt it: the download name carries the version and format.
  await page.locator('#iversions .version-tab').nth(0).click();
  callsBefore = calls.length;
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#adopt-btn')]);
  assert.equal(download.suggestedFilename(), 'poster-v1-ig-4x5.png');
  assert.equal(calls.length, callsBefore);

  // The chain persists: a reload restores the versions and the adopted tag.
  await page.waitForFunction(() => document.documentElement.dataset.posterAdopted === '1');
  await page.reload();
  await page.waitForSelector(READY);
  assert.equal(await page.locator('#iversions .version-tab').count(), 4);
  assert.equal(await page.isVisible('#final'), true);
  assert.match((await page.locator('#iversions .version-tab').nth(0).textContent()) ?? '', /adopted/);
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'adopted');
  await context.close();
});

test('the change menu offers three numbered one-variable changes beside the free text (IM-17)', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);

  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');

  setTexts(GOOD);
  await page.fill('#brief-input', 'Poster for the autumn mug launch.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  await page.locator('#versions .version-card').nth(0).locator('.v-approve').click();
  await page.waitForSelector('#final:not([hidden])');
  await page.click('#image-btn');
  await page.waitForSelector('#poster:not([hidden])', { timeout: 20_000 });

  // Exactly three numbered plain-language buttons, beside the free-text field.
  const buttons = page.locator('#pic-suggestions .suggest-btn');
  assert.equal(await buttons.count(), 3);
  // The generated change-menu section orders the axes: light, composition, mood.
  assert.deepEqual(await buttons.allTextContents(), ['1. Change the light', '2. Try another composition', '3. Try another mood']);
  assert.equal(await page.isEditable('#pic-comment'), true);

  // Each button, on the first version, is a single edit: one provider call
  // whose comment is exactly the suggestion, carrying the approved copy.
  for (let i = 0; i < 3; i += 1) {
    await page.locator('#iversions .version-tab').nth(0).click();
    const callsBefore = calls.length;
    const [req] = await Promise.all([
      page.waitForRequest((r) => r.url().includes('/v1/image-jobs') && r.method() === 'POST'),
      page.locator('#pic-suggestions .suggest-btn').nth(i).click(),
    ]);
    await page.waitForFunction((n) => document.querySelectorAll('#iversions .version-tab').length === n, i + 2);
    assert.equal(calls.slice(callsBefore).filter((c) => c.url.includes('/images/')).length, 1, `button ${i + 1} was not a single edit`);
    const body = req.postDataJSON();
    assert.match(body.comment, /^(Try another composition|Change the light|Try another mood): /);
    assert.deepEqual(body.copy, body.previous.copy, 'the approved copy rides through unchanged');
  }
  await context.close();
});

test('a cleared browser starts empty with no error', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  assert.equal(await cardCount(page), 0);
  assert.ok(await page.isHidden('#result'));
  assert.ok(await page.isHidden('#final'));
  assert.ok(await page.isHidden('#status'));
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'empty');
  assert.equal(await page.inputValue('#brief-input'), '');
  await context.close();
});

// The visible children of #workspace, top to bottom — the order the stage
// layout produces, independent of the DOM order.
// Stage changes animate (FLIP glide, section-in) and getBoundingClientRect
// reports the animated position. Measure only once the page has no running
// animation, the state the page itself exposes.
const settled = (page: Page) =>
  page.waitForFunction(() => document.getAnimations().length === 0, null, { timeout: 5000 });

const visualOrder = async (page: Page) => {
  await settled(page);
  return page.evaluate(() =>
    [...document.querySelectorAll('#workspace > *')]
      .filter((el) => !el.hasAttribute('hidden'))
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
      .map((el) => el.id || el.tagName.toLowerCase()),
  );
};

const noHorizScroll = async (page: Page, stage: string) => {
  const [scrollWidth, innerWidth] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  assert.ok(scrollWidth <= innerWidth, `${stage}: horizontal scroll ${scrollWidth} > ${innerWidth}`);
};

// First meaningful paint (issue #149, #151): the shell renders from the
// HTML — the input box is up before the config call resolves.
test('first paint shows the brief input before /v1/config resolves', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);

  // Hold the config response; the painted shell must not wait on it.
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/config', async (route) => {
    await hold;
    await route.continue();
  });
  await page.reload();
  // The config request is in flight and held — the input is already up.
  await page.waitForRequest('**/v1/config');
  assert.ok(await page.isVisible('#brief-input'), 'brief input hidden while /v1/config is pending');
  release();
  await page.waitForSelector(READY);
  await context.close();
});

// One control style (issue #149, #151): every input, textarea, select and
// password field carries the same border, ground, ink and radius.
test('every input shares the one control style', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  const styleOf = (id: string) =>
    page.evaluate((elId) => {
      const cs = getComputedStyle(document.getElementById(elId)!);
      return [
        cs.backgroundColor,
        cs.borderTopWidth,
        cs.borderTopStyle,
        cs.borderTopColor,
        cs.borderTopLeftRadius,
        cs.color,
      ];
    }, id);
  const expected = await styleOf('brief-input');
  for (const id of [
    'comment-input',
    'pic-comment',
    'e-headline',
    'e-sub',
    'e-points',
    'e-body',
    'e-cta',
    'provider-select',
    'format-select',
    'e-format',
    'key-gemini',
    'key-openai',
    'key-xai',
    'brand-input',
  ]) {
    assert.deepEqual(await styleOf(id), expected, `#${id} does not share the control style`);
  }
  await context.close();
});

// Stage-driven layout (intent rule 5, #151): walk every stage and assert
// the element order, the centred empty input and no horizontal scroll.
// Leaves one screenshot per stage and width in test/web/out/ (git-ignored).
async function checkStages(page: Page, tag: string) {
  oidc.email = 'alice@example.com';
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  const shot = async (stage: string) => {
    await settled(page);
    await page.screenshot({ path: join(SHOTS, `poster-${stage}-${tag}.png`), fullPage: true });
  };

  // empty: the input box is centred, Google-home style.
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'empty');
  // A member with an empty profile also sees the welcome, below the input.
  assert.deepEqual(await visualOrder(page), ['h1', 'p', 'job-form', 'welcome']);
  await settled(page);
  const form = (await page.locator('#job-form').boundingBox())!;
  const vh = page.viewportSize()!.height;
  const centre = form.y + form.height / 2;
  assert.ok(centre > vh * 0.25 && centre < vh * 0.75, `input not centred: ${centre} of ${vh}`);
  await noHorizScroll(page, 'empty');
  await shot('empty');

  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');
  setTexts(GOOD);
  await page.fill('#brief-input', 'Poster for the autumn mug launch.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');

  // copy: the input is on top; the versions and the draft fill below.
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'copy');
  assert.deepEqual(await visualOrder(page), ['h1', 'p', 'job-form', 'result']);
  await noHorizScroll(page, 'copy');
  await shot('copy');

  await page.locator('#versions .version-card').nth(0).locator('.v-approve').click();
  await page.waitForSelector('#final:not([hidden])');
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'approved');
  assert.deepEqual(await visualOrder(page), ['h1', 'p', 'job-form', 'result', 'final']);
  await noHorizScroll(page, 'approved');
  await shot('approved');

  await page.click('#image-btn');
  await page.waitForSelector('#poster:not([hidden])', { timeout: 20_000 });

  // image: the poster under review is on top; the input sits below it.
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'image');
  assert.deepEqual(await visualOrder(page), ['h1', 'p', 'poster', 'job-form', 'result', 'final']);
  await noHorizScroll(page, 'image');
  await shot('image');

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#adopt-btn')]);
  assert.match(download.suggestedFilename(), /^poster-v1-/);

  // adopted: the same order, and the adopted poster carries the final edge.
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'adopted');
  assert.deepEqual(await visualOrder(page), ['h1', 'p', 'poster', 'job-form', 'result', 'final']);
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.getElementById('poster')!).borderColor),
    await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--af-web-brand-text)';
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }),
  );
  await noHorizScroll(page, 'adopted');
  await shot('adopted');
}

test('the layout follows the stage; no horizontal scroll at phone or desktop width', async () => {
  for (const [width, height] of [
    [390, 844],
    [1280, 900],
  ]) {
    const context = await browser.newContext({
      locale: 'en-US',
      acceptDownloads: true,
      viewport: { width, height },
    });
    const page = await context.newPage();
    // POSTER_CPU_SLOWDOWN=4 runs the walk under a 4x CPU slowdown.
    const slowdown = Number(process.env.POSTER_CPU_SLOWDOWN ?? '1');
    if (slowdown > 1) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
    }
    try {
      await checkStages(page, String(width));
    } finally {
      await context.close();
    }
  }
});

test('a remaining mismatch shows as one plain line under the poster and never blocks', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#product-add');
  const product = page.locator('#products-list .profile-item').first();
  await product.getByPlaceholder('Product name').fill('Harbor Fruit Tart');
  await product.locator('textarea').fill('3 strawberry halves\n1 mint leaf');
  await page.setInputFiles('#photos-input', { name: 'tart.png', mimeType: 'image/png', buffer: TEST_PICTURE });
  await page.waitForSelector('#photos-preview .photo-cell select');
  await page.selectOption('#photos-preview .photo-cell select', 'Harbor Fruit Tart');
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');
  setTexts(GOOD);
  await page.fill('#brief-input', 'Poster for the tart launch.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  await page.locator('#versions .version-card').nth(0).locator('.v-approve').click();
  await page.waitForSelector('#final:not([hidden])');

  // The judge finds an extra item both times: one regeneration, then the line.
  const extra = JSON.stringify({ products: [{ product: 'Harbor Fruit Tart', missing: [], extra: ['lemon slice'], count_issues: [] }] });
  JUDGE.splice(0, JUDGE.length, extra, extra);
  const before = calls.length;
  await page.click('#image-btn');
  await page.waitForSelector('#poster:not([hidden])', { timeout: 20_000 });
  assert.equal(calls.slice(before).filter((c) => c.url.includes('/images/')).length, 2, 'one regeneration, no more');
  assert.equal(await page.isVisible('#poster-check'), true);
  assert.equal((await page.textContent('#poster-check')) ?? '', 'May not match: extra lemon slice');
  await page.waitForFunction(() => document.documentElement.dataset.posterSaved === '1');
  const stored = (await readPosterRecord(page)).versions;
  assert.equal(stored[0]?.check?.status, 'mismatch');
  await page.screenshot({ path: join(SHOTS, 'poster-check-line.png'), fullPage: true });
  await context.close();
});

test('failed save followed immediately by Generate never submits an unsaved brand version (agentfleet-team/fisheraiagent#160)', async (t) => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.selectOption('#provider-select', 'openai');
  await page.fill('#brief-input', 'Poster for the autumn mug launch. Highlight the 350 ml stoneware mug in moss green.');
  await page.click('#settings-btn');
  await page.fill('#key-openai', KEY);
  await page.fill('#brand-input', BRAND);
  await page.click('#save-settings');
  await waitText(page, '#know-version', /version 1/);
  await page.fill('#brand-input', BRAND + '\nSeasonal collection.');
  setTexts(GOOD);
  const requests: number[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/v1/copy-jobs')) {
      requests.push(request.postDataJSON()?.brand_profile_version);
    }
  });
  await page.evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('poster-brand', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const hold = db.transaction('kv', 'readwrite');
    const store = hold.objectStore('kv');
    let release = false;
    document.addEventListener('release-verifier-hold', () => { release = true; }, { once: true });
    const next = () => store.get('profile').addEventListener('success', () => {
      if (!release) next();
    });
    next();
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      const request = put.call(this, value, key);
      request.addEventListener('success', () => this.transaction.abort());
      return request;
    };
  })()`);
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.click('#submit-btn');
  await page.evaluate(() => document.dispatchEvent(new Event('release-verifier-hold')));
  await waitText(page, '#assets-state', /could not save/);
  await page.waitForFunction(() => !document.querySelector('#submit-btn').hasAttribute('disabled'));
  if (requests.length) {
    await page.waitForSelector('#result:not([hidden])');
    console.log('Completed copy job sent profile version', requests[0]);
  }
  await page.reload();
  await page.waitForSelector(READY);
  const { store } = await readProfileRecord(page);
  const versions = store.versions.map(({ version }) => version);
  assert.deepEqual(versions, [1]);
  assert.deepEqual(requests, [], 'Generate must not post an unsaved profile version after the write aborts');
});

// #175: poster versions survive a reload (they are saved in IndexedDB like
// the brand profile), and Generate after a reload makes a new version.
test('poster versions survive a reload and Generate after the reload adds a new one', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US', acceptDownloads: true });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');
  setTexts(GOOD);
  await page.fill('#brief-input', 'Poster for the autumn mug launch.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  await page.locator('#versions .version-card').nth(0).locator('.v-approve').click();
  await page.waitForSelector('#final:not([hidden])');
  const tabs = (n: number) => page.waitForFunction((k) => document.querySelectorAll('#iversions .version-tab').length === k, n);
  // A full localStorage, as with real pictures of 1-2 MB each: versions must not depend on it.
  await page.evaluate(() => { const f = 'x'.repeat(100_000); let i = 0; try { for (;;) localStorage.setItem('filler' + i++, f); } catch { /* full */ } });
  await page.click('#image-btn');
  await tabs(1);
  await page.fill('#e-headline', 'Edited headline');
  await page.click('#recompose-btn');
  await tabs(2);
  await page.fill('#pic-comment', 'make the background warmer');
  await page.click('#picture-revise-btn');
  await tabs(3);
  // Committed state is the truth: wait for the storage to hold all three.
  await page.waitForFunction(() => document.documentElement.dataset.posterSaved === '3');

  await page.reload();
  await page.waitForSelector(READY);
  await tabs(3);
  assert.match((await page.textContent('#poster-version')) ?? '', /v3 · ig-4x5/);
  assert.equal(await page.inputValue('#e-headline'), 'Edited headline');

  const callsBefore = calls.length;
  await page.click('#image-btn');
  await tabs(4);
  assert.match((await page.textContent('#poster-version')) ?? '', /v4 · ig-4x5/);
  assert.equal(await page.isHidden('#status'), true);
  assert.equal(calls.slice(callsBefore).filter((c) => c.url.includes('/images/')).length, 1);
  await page.waitForFunction(() => document.documentElement.dataset.posterSaved === '4');
  await page.reload();
  await page.waitForSelector(READY);
  await tabs(4);
  assert.match((await page.textContent('#poster-version')) ?? '', /v4 · ig-4x5/);

  // Clearing the saved settings also clears the saved posters.
  page.on('dialog', (d) => void d.accept());
  await page.click('#settings-btn');
  await page.click('#clear-settings');
  await page.waitForFunction(() => document.documentElement.dataset.posterSaved === '0');
  await page.reload();
  await page.waitForSelector(READY);
  assert.equal(await page.locator('#iversions .version-tab').count(), 0);
  await context.close();
});

test('two tabs retain their separately committed poster versions on reload (#175)', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US', acceptDownloads: true });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.click('#save-settings');
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');
  setTexts(GOOD);
  await page.fill('#brief-input', 'Poster for the autumn mug launch.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  await page.locator('#versions .version-card').nth(0).locator('.v-approve').click();
  await page.waitForSelector('#final:not([hidden])');
  const saved = (tab: Page, count: number) =>
    tab.waitForFunction((n) => document.documentElement.dataset.posterSaved === String(n), count);
  await page.click('#image-btn');
  await saved(page, 1);
  const tabB = await context.newPage();
  await tabB.goto(base);
  await tabB.waitForSelector(READY);
  await tabB.click('#image-btn');
  await saved(tabB, 2);
  await tabB.fill('#e-headline', 'Unique headline committed by tab B');
  await tabB.click('#recompose-btn');
  await saved(tabB, 3);
  await page.click('#image-btn');
  await saved(page, 4);
  await tabB.reload();
  await tabB.waitForSelector(READY);
  const tabs = tabB.locator('#iversions .version-tab');
  assert.equal(await tabs.count(), 4);
  await tabs.nth(2).click();
  assert.equal(await tabB.inputValue('#e-headline'), 'Unique headline committed by tab B');
  await context.close();
});

test('two tabs keep every brand profile version each one saved (#175)', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.click('#settings-btn');
  await page.fill('#key-openai', KEY);
  await page.fill('#brand-input', BRAND);
  await page.click('#save-settings');
  await waitText(page, '#know-version', /version 1/);
  const tabB = await context.newPage();
  await tabB.goto(base);
  await tabB.waitForSelector(READY);
  await tabB.click('#settings-btn');
  await tabB.fill('#brand-input', BRAND + '\nSaved by tab B, first.');
  await tabB.click('#save-settings');
  await waitText(tabB, '#know-version', /version 2/);
  await tabB.fill('#brand-input', BRAND + '\nSaved by tab B, second.');
  await tabB.click('#save-settings');
  await waitText(tabB, '#know-version', /version 3/);
  await page.fill('#brand-input', BRAND + '\nSaved by tab A, later.');
  await page.click('#save-settings');
  await waitText(page, '#know-version', /version 4/);
  await tabB.reload();
  await tabB.waitForSelector(READY);
  const { store } = await readProfileRecord(tabB);
  assert.deepEqual(store.versions.map(({ version }) => version), [1, 2, 3, 4]);
  await context.close();
});

test('poster notes are plain words, and versions an older page kept in localStorage move to IndexedDB (#175)', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  const copy = JSON.parse(GOOD).versions[0];
  const version = {
    png: TEST_PICTURE_B64,
    picture: { mime_type: 'image/png', data: TEST_PICTURE_B64 },
    width: 1,
    height: 1,
    gaps: ['logo'],
    copy: { headline: copy.headline, sub: copy.sub, body: copy.body, selling_points: copy.selling_points, cta: copy.cta },
    approved_hash: 'a'.repeat(64),
    format: 'ig-4x5',
    layout: 'full-bleed-bottom-band',
    flags: ['too_many:points', 'too_long:cta', 'cut:headline'],
    text_mode: 'compose',
    comment: null,
    parent: null,
  };
  await page.evaluate((v) => localStorage.setItem('poster.imageVersions', JSON.stringify([v])), version);
  await page.reload();
  await page.waitForSelector(READY);
  await page.waitForFunction(() => document.documentElement.dataset.posterSaved === '1');
  assert.equal(
    await page.textContent('#poster-gaps'),
    'Good to know (the poster is still made): no logo added yet; Selling points: only some fit this template, the rest were left out; Call to action: shortened to fit; Headline: trimmed to fit',
  );
  assert.doesNotMatch((await page.textContent('#poster-gaps')) ?? '', /too_|cut:|_/);
  assert.equal(await page.evaluate(() => localStorage.getItem('poster.imageVersions')), null);
  assert.equal((await readPosterRecord(page)).versions.length, 1);
  await context.close();
});

// Setup guide (agentfleet-team/fisheraiagent#177): an empty profile shows the
// welcome and the first next step; a save moves the progress count; the page
// text holds no framework or engineering terms; nothing blocks a poster.
test('setup guide: welcome on an empty profile, progress moves with each save, no jargon', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);

  // First visit: the welcome names three things; the form is usable at once.
  await page.waitForSelector('#welcome:not([hidden])');
  assert.equal(await page.locator('#welcome-list li').count(), 3);
  assert.equal(await page.locator('#submit-btn').isDisabled(), false);
  await page.click('#settings-btn');
  assert.match(await page.textContent('#guide-progress') ?? '', /^0 of 8 done$/);
  assert.match(await page.textContent('#guide-next h4') ?? '', /^Next step: Your brand story$/);

  // Jargon check: it can fail, then it runs on every guide text on the page.
  const banned = /\b(AIDA|PAS|BAB|4Ps?|4U|CTA|LF8|Life Force|prompt|schema|JSON|payload|framework)\b/i;
  assert.match('write a CTA', banned);
  const visible = async () => (await page.locator('#welcome, #setup-guide').allTextContents()).join('\n');
  assert.doesNotMatch(await visible(), banned);

  // One product with contents moves the count and the next step.
  await page.fill('#brand-input', BRAND);
  await page.click('#save-settings');
  await waitText(page, '#guide-progress', /^1 of 8 done$/);
  assert.match(await page.textContent('#guide-next h4') ?? '', /^Next step: A product and what comes with it$/);
  await page.click('#product-add');
  await page.locator('#products-list .profile-item').first().locator('input').first().fill('notebook');
  await page.locator('#products-list .profile-item').first().locator('textarea').first().fill('paper\nthread');
  await page.click('#save-settings');
  await waitText(page, '#guide-progress', /^2 of 8 done$/);
  assert.equal(await page.locator('#guide-items li.done').count(), 2);
  assert.doesNotMatch(await visible(), banned);
  await page.click('#close-drawer');

  // The welcome is gone once something is saved, and stays gone after a reload.
  assert.equal(await page.locator('#welcome').isHidden(), true);
  await page.reload();
  await page.waitForSelector(READY);
  assert.equal(await page.locator('#welcome').isHidden(), true);
  await context.close();
});

test('setup guide: the welcome can be dismissed and a Chinese page shows Chinese guide text', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'zh-TW' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);
  await page.waitForSelector('#welcome:not([hidden])');
  assert.match((await page.textContent('#welcome-title')) ?? '', /歡迎/);
  assert.equal(await page.locator('#welcome-list li').count(), 3);
  await page.click('#welcome-dismiss');
  await page.reload();
  await page.waitForSelector(READY);
  assert.equal(await page.locator('#welcome').isHidden(), true);
  await page.click('#settings-btn');
  assert.match(await page.textContent('#guide-progress') ?? '', /已完成 0 \/ 8 項/);
  await context.close();
});

// Template 1.4 (agentfleet-team/fisheraiagent#223): the member's join link and
// brand name are brand-profile fields saved and versioned like the rest, they
// ride the image job's brand profile, and a code-text-only template offers no
// model-text mode in the picker.
test('a member sets the join link and brand name in Settings; the QR poster job carries them and offers no model-text mode', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector(READY);

  await page.click('#settings-btn');
  await page.fill('#brand-input', BRAND);
  await page.fill('#key-openai', KEY);
  await page.fill('#brand-name', '招牌小館');
  await page.fill('#join-link', 'https://line.me/R/ti/p/@example-shop');
  await page.click('#save-settings');
  // The saved profile lists both in the "what we know" rows.
  await waitText(page, '#know-counts', /Brand name: 招牌小館/);
  assert.match((await page.textContent('#know-counts')) ?? '', /Join link: https:\/\/line\.me\/R\/ti\/p\/@example-shop/);
  await page.click('#close-drawer');
  await page.selectOption('#provider-select', 'openai');

  setTexts(GOOD);
  await page.fill('#brief-input', 'Poster for the autumn mug launch.');
  await page.click('#submit-btn');
  await page.waitForSelector('#result:not([hidden])');
  await page.locator('#versions .version-card').nth(0).locator('.v-approve').click();
  await page.waitForSelector('#final:not([hidden])');

  // The join template is code-text only: picking it disables the model
  // option and falls a stored model choice back to compose.
  await page.selectOption('#text-mode-select', 'model');
  await page.locator('#template-grid .template-card[data-template="split-panel-join-qr"]').click();
  assert.equal(await page.locator('#text-mode-select option[value="model"]').isDisabled(), true);
  assert.equal(await page.inputValue('#text-mode-select'), 'compose', 'a stored model choice falls back to compose');
  // Picking a normal template offers the model option again.
  await page.locator('#template-grid .template-card[data-template="full-bleed-bottom-band"]').click();
  assert.equal(await page.locator('#text-mode-select option[value="model"]').isDisabled(), false);
  await page.locator('#template-grid .template-card[data-template="split-panel-join-qr"]').click();

  const jobPost = page.waitForRequest((r) => r.url().includes('/v1/image-jobs') && r.method() === 'POST');
  await page.click('#image-btn');
  const body = (await jobPost).postDataJSON();
  assert.equal(body.template, 'split-panel-join-qr');
  assert.equal(body.text_mode, 'compose');
  assert.equal(body.brand_profile.join_link, 'https://line.me/R/ti/p/@example-shop');
  assert.equal(body.brand_profile.name, '招牌小館');

  // The poster comes back (the service QR-verified it); no join-link note shows.
  await page.waitForSelector('#poster:not([hidden])', { timeout: 20_000 });
  assert.doesNotMatch((await page.textContent('#poster-gaps')) ?? '', /join link|join_link/i);
  await context.close();
});
