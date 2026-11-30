// Browser test for the poster page (agentfleet-team/fisheraiagent#141, #142):
// a real Chromium against the poster service with a fake OIDC provider and
// fake provider APIs. No network, no real key.
// Run: npm run test:web (requires `npx playwright-core install chromium` once).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright-core';
import { createAuth, createOidcClient } from '../../src/auth.js';
import { createImageModel } from '../../src/poster/imagemodels.js';
import { createCopyModel } from '../../src/poster/models.js';
import { createPosterService } from '../../src/poster/service.js';
import { fakeImageProviderFetch, fakeProviderFetch, type FakeCall } from '../fakes-poster.js';
import { FakeOidcProvider, freePort } from '../fakes.js';
import { TEST_PICTURE_B64 } from '../poster-image-helpers.js';

const GOOD = readFileSync(new URL('../fixtures/poster/draft-good.json', import.meta.url), 'utf8');
const BRAND = readFileSync(new URL('../fixtures/poster/brand.txt', import.meta.url), 'utf8');
const KEY = 'WEB-POSTER-KEY-OPENAI-q1w2';
const MODELS = { gemini: 'gem-model', openai: 'oai-model', xai: 'xai-model' } as const;

let server: Server;
let oidc: FakeOidcProvider;
let browser: Browser;
let base = '';
const calls: FakeCall[] = [];
const invited = new Set(['alice@example.com']);
// Texts the fake provider answers; each job's fake starts at index 0, so a
// test sets the whole array before each submission.
const TEXTS: string[] = [GOOD];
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
        fetchImpl: fakeProviderFetch({ provider, apiKey: KEY, texts: TEXTS, calls }, MODELS[provider]),
      }),
    imageModels: MODELS,
    imageModelFactory: (provider, apiKey) =>
      createImageModel({
        provider,
        apiKey,
        model: MODELS[provider],
        fetchImpl: fakeImageProviderFetch({ provider, apiKey: KEY, images: [TEST_PICTURE_B64], calls }, MODELS[provider]),
      }),
    logSink: () => undefined,
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await oidc.stop();
});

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
  await page.waitForSelector('#job-form:not([hidden])');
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
  assert.equal(await page.textContent('#r-headline'), 'A mug made slowly');
  assert.equal(await page.locator('#r-points li').count(), 3);
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'copy');
  // The key went to the service only; the browser called no provider.
  assert.deepEqual(providerRequests, []);
  assert.equal(calls.at(-1)?.provider, 'openai');
  await context.close();
});

test('a job without the chosen provider key opens Settings and sends nothing', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector('#job-form:not([hidden])');
  const before = calls.length;
  await page.fill('#brief-input', 'A poster');
  await page.click('#submit-btn');
  await page.waitForSelector('#settings-drawer:not([hidden])');
  assert.equal(calls.length, before);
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
const tabCount = (page: import('playwright-core').Page) => page.locator('#versions .version-tab').count();

test('revisions: brief -> 2 revisions -> approve v2 byte for byte; refresh keeps versions', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US', acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector('#job-form:not([hidden])');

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
  assert.equal(await tabCount(page), 1);
  // The strategy shows in one muted line under the version tabs.
  const strategyLine = (await page.textContent('#r-strategy')) ?? '';
  assert.ok(await page.isVisible('#r-strategy'));
  assert.match(strategyLine, /AIDA/);
  assert.match(strategyLine, /comfortable living, social approval/);

  setTexts(JSON.stringify({ changes: { headline: 'Autumn mugs, thrown slowly' } }));
  await page.fill('#comment-input', 'Punch up only the headline.');
  await page.click('#revise-btn');
  await page.waitForFunction(() => document.querySelectorAll('#versions .version-tab').length === 2);
  assert.equal((await page.textContent('#revise-target'))?.includes('v2'), true);
  // A revision keeps the strategy unless the comment asks to change it.
  assert.equal(await page.textContent('#r-strategy'), strategyLine);

  setTexts(JSON.stringify({ changes: { cta: 'Reserve your autumn mug' } }));
  await page.fill('#comment-input', 'Change the call to action.');
  await page.click('#revise-btn');
  await page.waitForFunction(() => document.querySelectorAll('#versions .version-tab').length === 3);

  // v2 = the first draft with only the headline changed; byte-identical elsewhere.
  const { strategy: goodStrategy, ...goodDraft } = JSON.parse(GOOD);
  const v2: Draft = { ...goodDraft, headline: 'Autumn mugs, thrown slowly' };
  const expected = md(v2);

  // Pick v2, not the latest, and approve it. Approval makes no provider call.
  await page.locator('#versions .version-tab').nth(1).click();
  assert.equal(await page.textContent('#r-headline'), 'Autumn mugs, thrown slowly');
  const callsBefore = calls.length;
  await page.click('#approve-btn');
  await page.waitForSelector('#final:not([hidden])');
  assert.equal(await page.textContent('#final-version'), 'v2');
  assert.equal(await page.textContent('#final-text'), expected);
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'approved');
  assert.equal(calls.length, callsBefore);

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#final-download')]);
  assert.equal(download.suggestedFilename(), 'poster-copy-v2.md');
  const downloadPath = await download.path();
  assert.ok(downloadPath);
  assert.equal(readFileSync(downloadPath, 'utf8'), expected);

  await page.click('#final-copy');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expected);

  await page.reload();
  await page.waitForSelector('#job-form:not([hidden])');
  assert.equal(await tabCount(page), 3);
  assert.equal(await page.textContent('#final-text'), expected);
  // The stored versions hold each draft as returned, byte for byte.
  const stored = JSON.parse((await page.evaluate(() => localStorage.getItem('poster.versions'))) ?? '[]');
  assert.equal(stored.length, 3);
  assert.deepEqual(stored[1].draft, v2);
  assert.deepEqual(stored[1].strategy, goodStrategy);
  await context.close();
});

test('an approved copy becomes a poster the member can download', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US', acceptDownloads: true });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector('#job-form:not([hidden])');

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
  await page.click('#approve-btn');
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

test('a poster version can be recomposed, picture-revised and adopted', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US', acceptDownloads: true });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector('#job-form:not([hidden])');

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
  await page.click('#approve-btn');
  await page.waitForSelector('#final:not([hidden])');

  // The format picker is fed from /v1/config.
  assert.deepEqual(await page.locator('#format-select option').allTextContents(), [
    'Instagram post (4:5)',
    'Story (9:16)',
  ]);

  await page.click('#image-btn');
  await page.waitForSelector('#poster:not([hidden])', { timeout: 20_000 });
  assert.equal(await page.locator('#iversions .version-tab').count(), 1);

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
  await page.reload();
  await page.waitForSelector('#job-form:not([hidden])');
  assert.equal(await page.locator('#iversions .version-tab').count(), 4);
  assert.equal(await page.isVisible('#final'), true);
  assert.match((await page.locator('#iversions .version-tab').nth(0).textContent()) ?? '', /adopted/);
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'adopted');
  await context.close();
});

test('a cleared browser starts empty with no error', async () => {
  oidc.email = 'alice@example.com';
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  await page.goto(base);
  await page.click('#signin-link');
  await page.waitForSelector('#job-form:not([hidden])');
  assert.equal(await tabCount(page), 0);
  assert.ok(await page.isHidden('#result'));
  assert.ok(await page.isHidden('#final'));
  assert.ok(await page.isHidden('#status'));
  assert.equal(await page.getAttribute('#stage', 'data-stage'), 'empty');
  assert.equal(await page.inputValue('#brief-input'), '');
  await context.close();
});
