// Browser test for the poster page (agentfleet-team/fisheraiagent#141): a real
// Chromium against the poster service with a fake OIDC provider and fake
// provider APIs. No network, no real key.
// Run: npm run test:web (requires `npx playwright-core install chromium` once).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright-core';
import { createAuth, createOidcClient } from '../../src/auth.js';
import { createCopyModel } from '../../src/poster/models.js';
import { createPosterService } from '../../src/poster/service.js';
import { fakeProviderFetch, type FakeCall } from '../fakes-poster.js';
import { FakeOidcProvider, freePort } from '../fakes.js';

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
        fetchImpl: fakeProviderFetch({ provider, apiKey: KEY, texts: [GOOD], calls }, MODELS[provider]),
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
