// Brand profile versions (agentfleet-team/fisheraiagent#160): every save is a
// numbered, append-only version; a job names the version it used; the "what
// we know" view and its one next-addition hint come from the saved data.
// The versions module is the browser file itself, loaded under node.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCopyJobRequest, parseImageJobRequest } from '../src/poster/contract.js';
import { approvedCopyHash } from '../src/poster/contract.js';
import { createAuth, createOidcClient } from '../src/auth.js';
import { createImageModel } from '../src/poster/imagemodels.js';
import { createCopyModel } from '../src/poster/models.js';
import { createPosterService } from '../src/poster/service.js';
import { fakeImageProviderFetch, fakeProviderFetch } from './fakes-poster.js';
import { cookiePair, FakeOidcProvider, freePort } from './fakes.js';
import { TEST_DRAFT, TEST_PICTURE_B64 } from './poster-image-helpers.js';
import { readFileSync } from 'node:fs';

await import('../web-poster/brand-versions.js');

interface Photo {
  mime_type: string;
  data: string;
  product?: string;
  description?: string;
}
interface Wire {
  products?: { name: string; contents: string[] }[];
  photos?: Photo[];
  story?: string;
  industry?: string;
  locale?: string;
}
interface Store {
  assets: Record<string, unknown>;
  versions: { version: number; saved_at: string; profile: unknown }[];
}
interface BV {
  emptyStore(): Store;
  parseStore(raw: unknown): Store;
  commit(store: Store, wire: Wire, now: number): number | null;
  read(store: Store, version: number): Wire | null;
  defaultLocale(): string;
  summary(store: Store, version: number): { photos: unknown[]; products: unknown[] } | null;
  history(store: Store): { version: number; changes: { field: string; delta: number }[] }[];
  logJob(log: unknown[], entry: unknown): unknown[];
  suggest(store: Store, log: { brief: string }[]): { kind: string; product: string } | null;
  prune(store: Store, working: string[]): void;
}
const BV = (globalThis as unknown as { BrandVersions: BV }).BrandVersions;

// Distinct bytes per photo number; the module compares bytes, not names.
const photo = (n: number, extra: Partial<Photo> = {}): Photo => ({
  mime_type: 'image/png',
  data: Buffer.from(`photo-bytes-${n}`).toString('base64'),
  ...extra,
});
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 1);

test('three photos then two more: version 2 holds five photos and version 1 still reads three', () => {
  const store = BV.emptyStore();
  const three = [1, 2, 3].map((n) => photo(n, { description: `dish ${n}` }));
  assert.equal(BV.commit(store, { photos: three }, T0), 1);
  const five = [...three, photo(4, { description: 'dish 4' }), photo(5)];
  assert.equal(BV.commit(store, { photos: five }, T0 + DAY), 2);
  assert.equal(store.versions.length, 2);
  assert.equal(BV.read(store, 2)?.photos?.length, 5);
  const v1 = BV.read(store, 1);
  assert.equal(v1?.photos?.length, 3);
  assert.deepEqual(v1?.photos, three);
  assert.equal(store.versions[0]?.saved_at, new Date(T0).toISOString());
  assert.equal(store.versions[1]?.saved_at, new Date(T0 + DAY).toISOString());
  assert.equal(BV.summary(store, 2)?.photos.length, 5);
});

test('history is append-only: a save never edits an earlier version, and the same profile adds none', () => {
  const store = BV.emptyStore();
  BV.commit(store, { story: 'one', photos: [photo(1)] }, T0);
  const v1Before = JSON.stringify(store.versions[0]);
  BV.commit(store, { story: 'two', photos: [photo(1), photo(2)] }, T0 + DAY);
  assert.equal(JSON.stringify(store.versions[0]), v1Before);
  assert.equal(BV.commit(store, { story: 'two', photos: [photo(1), photo(2)] }, T0 + 2 * DAY), 2, 'no change, no new version');
  assert.equal(store.versions.length, 2);
  // A photo kept across versions holds its bytes once.
  assert.equal(Object.keys(store.assets).length, 2);
  // Removing a photo is a new version too; the old one stays readable.
  assert.equal(BV.commit(store, { story: 'two', photos: [photo(2)] }, T0 + 3 * DAY), 3);
  assert.equal(BV.read(store, 2)?.photos?.length, 2);
  assert.deepEqual(BV.history(store).map((h) => h.version), [3, 2, 1]);
  assert.deepEqual(BV.history(store)[1]?.changes, [{ field: 'photos', delta: 1 }]);
});

test('an empty profile makes no version and never blocks: commit returns null', () => {
  const store = BV.emptyStore();
  assert.equal(BV.commit(store, {}, T0), null);
  assert.equal(store.versions.length, 0);
  assert.equal(BV.suggest(store, [{ brief: 'anything' }]), null);
});

test('a stored profile without industry or locale reads with the defaults; chosen ids round-trip', () => {
  const store = BV.emptyStore();
  assert.equal(BV.commit(store, { story: 'legacy profile' }, T0), 1);
  const legacy = BV.read(store, 1);
  assert.equal(legacy?.industry, 'general');
  assert.equal(legacy?.locale, BV.defaultLocale());
  assert.equal(BV.commit(store, { story: 'legacy profile', industry: 'construction', locale: 'zh-CN' }, T0 + DAY), 2);
  const chosen = BV.read(store, 2);
  assert.equal(chosen?.industry, 'construction');
  assert.equal(chosen?.locale, 'zh-CN');
  assert.equal(BV.read(store, 1)?.industry, 'general', 'the old version still reads with the default');
});

test('the version a job used is the version saved before it: a job after the addition records version 2', () => {
  const store = BV.emptyStore();
  let log: unknown[] = [];
  const job = (brief: string, wire: Wire, now: number) => {
    const version = BV.commit(store, wire, now);
    log = BV.logJob(log, { brief, brand_profile_version: version });
    return version;
  };
  const three = [1, 2, 3].map((n) => photo(n));
  assert.equal(job('first poster', { photos: three }, T0), 1);
  assert.equal(job('second poster', { photos: [...three, photo(4), photo(5)] }, T0 + DAY), 2);
  assert.deepEqual(log.map((e) => (e as { brand_profile_version: number }).brand_profile_version), [1, 2]);
});

test('the next-addition hint names a product from recent briefs that has no photo', () => {
  const store = BV.emptyStore();
  const wire: Wire = {
    products: [
      { name: 'Spicy Pot', contents: [] },
      { name: 'Veggie Plate', contents: [] },
    ],
    photos: [photo(1, { product: 'Spicy Pot' })],
  };
  BV.commit(store, wire, T0);
  const log = [{ brief: 'Launch poster for the veggie plate this weekend' }, { brief: 'Spicy Pot discount' }];
  assert.deepEqual(BV.suggest(store, log), { kind: 'photo', product: 'Veggie Plate' });
  // A product no recent brief names is not suggested.
  assert.equal(BV.suggest(store, [{ brief: 'Spicy Pot discount' }]), null);
  // The hint goes away once the photo exists.
  BV.commit(store, { ...wire, photos: [...(wire.photos ?? []), photo(2, { product: 'Veggie Plate' })] }, T0 + DAY);
  assert.equal(BV.suggest(store, log), null);
  // Only the last ten jobs count as recent.
  const old = [{ brief: 'veggie plate' }, ...Array.from({ length: 10 }, () => ({ brief: 'something else' }))];
  const s2 = BV.emptyStore();
  BV.commit(s2, { products: [{ name: 'Veggie Plate', contents: [] }] }, T0);
  assert.equal(BV.suggest(s2, old), null);
  assert.deepEqual(BV.suggest(s2, old.slice(1).concat([{ brief: 'VEGGIE PLATE' }])), { kind: 'photo', product: 'Veggie Plate' });
});

test('a Latin product name matches whole words only; a CJK name matches as a substring', () => {
  const store = BV.emptyStore();
  BV.commit(store, { products: [{ name: 'tea', contents: [] }] }, T0);
  assert.deepEqual(BV.suggest(store, [{ brief: 'A poster for tea' }]), { kind: 'photo', product: 'tea' });
  assert.deepEqual(BV.suggest(store, [{ brief: 'Tea, please.' }]), { kind: 'photo', product: 'tea' });
  assert.equal(BV.suggest(store, [{ brief: 'A poster for steak' }]), null);
  assert.equal(BV.suggest(store, [{ brief: 'a poster for teapots' }]), null);
  const cjk = BV.emptyStore();
  BV.commit(cjk, { products: [{ name: '菜盤', contents: [] }] }, T0);
  assert.deepEqual(BV.suggest(cjk, [{ brief: '新品菜盤上市海報' }]), { kind: 'photo', product: '菜盤' });
  assert.equal(BV.suggest(cjk, [{ brief: '新品海報' }]), null);
});

test('the job log is capped and a damaged store reads as empty', () => {
  let log: unknown[] = [];
  for (let i = 0; i < 80; i++) log = BV.logJob(log, { brief: `b${i}` });
  assert.equal(log.length, 50);
  assert.equal((log[49] as { brief: string }).brief, 'b79');
  for (const raw of [null, 'x', 7, {}, { schema: 2, assets: {}, versions: [] }, { schema: 1, assets: [], versions: [] }]) {
    assert.equal(BV.parseStore(raw).versions.length, 0);
  }
  const store = BV.emptyStore();
  BV.commit(store, { photos: [photo(1)] }, T0);
  assert.equal(BV.parseStore(JSON.parse(JSON.stringify(store))).versions.length, 1);
});

test('prune drops only assets no version and no working photo needs', () => {
  const store = BV.emptyStore();
  BV.commit(store, { photos: [photo(1)] }, T0);
  BV.commit(store, { photos: [photo(1)] }, T0);
  (store.assets as Record<string, unknown>).a9 = { mime_type: 'image/png', data: 'AA==' };
  BV.prune(store, []);
  assert.deepEqual(Object.keys(store.assets), ['a1']);
});

// --- the job contract -------------------------------------------------------

const BRIEF = readFileSync(new URL('./fixtures/poster/brief.txt', import.meta.url), 'utf8').trim();
const BRAND = readFileSync(new URL('./fixtures/poster/brand.txt', import.meta.url), 'utf8');
const copyBase = { brief: BRIEF, brand_text: BRAND, provider: 'gemini' };
const imgBase = { copy: TEST_DRAFT, approved_hash: approvedCopyHash(TEST_DRAFT), brand_text: BRAND, provider: 'gemini' };

test('contract: brand_profile_version is an optional positive integer on both jobs; photo description is capped', () => {
  assert.ok(parseCopyJobRequest({ ...copyBase, brand_profile_version: 2 }));
  assert.ok(parseCopyJobRequest(copyBase), 'absent still parses');
  assert.ok(parseImageJobRequest({ ...imgBase, brand_profile_version: 2 }));
  assert.ok(parseCopyJobRequest({ ...copyBase, previous: TEST_DRAFT, comment: 'shorter', brand_profile_version: 3 }), 'revise');
  for (const v of [0, -1, 1.5, '2', null, 1_000_001]) {
    assert.equal(parseCopyJobRequest({ ...copyBase, brand_profile_version: v }), undefined, `copy ${String(v)}`);
    assert.equal(parseImageJobRequest({ ...imgBase, brand_profile_version: v }), undefined, `image ${String(v)}`);
  }
  const okPhoto = { mime_type: 'image/png', data: TEST_PICTURE_B64, product: 'p', description: 'x'.repeat(300) };
  assert.ok(parseCopyJobRequest({ ...copyBase, brand_profile: { photos: [okPhoto] } }));
  for (const description of ['x'.repeat(301), '', 5]) {
    assert.equal(parseCopyJobRequest({ ...copyBase, brand_profile: { photos: [{ ...okPhoto, description }] } }), undefined);
  }
});

test('service: both job views echo the version the job carried, and omit it when none was named', async () => {
  const oidc = new FakeOidcProvider();
  await oidc.start();
  const port = await freePort();
  const KEY = 'SEED-VERSION-KEY-9z8y';
  const models = { gemini: 'g', openai: 'o', xai: 'x' } as const;
  const server = createPosterService({
    auth: createAuth({
      client: createOidcClient({
        clientId: oidc.clientId,
        clientSecret: oidc.clientSecret,
        issuer: oidc.issuer,
        redirectUri: `http://127.0.0.1:${port}/auth/callback`,
      }),
      sessionSecret: 'test-session-secret-0123456789',
    }),
    invited: () => new Set(['alice@example.com']),
    models,
    imageModels: models,
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: models[provider],
        fetchImpl: fakeProviderFetch(
          { provider, apiKey: KEY, texts: [readFileSync(new URL('./fixtures/poster/draft-good.json', import.meta.url), 'utf8')], calls: [] },
          models[provider],
        ),
      }),
    imageModelFactory: (provider, apiKey) =>
      createImageModel({
        provider,
        apiKey,
        model: models[provider],
        fetchImpl: fakeImageProviderFetch({ provider, apiKey: KEY, images: [TEST_PICTURE_B64], calls: [] }, models[provider]),
      }),
    logSink: () => undefined,
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  try {
    oidc.email = 'alice@example.com';
    const base = `http://127.0.0.1:${port}`;
    const login = await fetch(`${base}/auth/login`, { redirect: 'manual' });
    const authorize = await fetch(login.headers.get('location') ?? '', { redirect: 'manual' });
    const callback = await fetch(authorize.headers.get('location') ?? '', {
      redirect: 'manual',
      headers: { cookie: cookiePair(login.headers.get('set-cookie') ?? '') },
    });
    const cookie = cookiePair(callback.headers.getSetCookie().find((x) => x.startsWith('af_session=')) ?? '');
    const send = async (path: string, body: unknown) => {
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie, 'x-gemini-key': KEY },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: (await res.json()) as any };
    };
    const poll = async (path: string, id: string) => {
      for (let i = 0; i < 500; i++) {
        const res = await fetch(`${base}${path}/${id}`, { headers: { cookie } });
        const view: any = await res.json();
        if (view.status === 'done' || view.status === 'failed') return view;
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.fail('job did not finish');
    };
    for (const [path, body] of [
      ['/v1/copy-jobs', copyBase],
      ['/v1/image-jobs', { ...imgBase, brief: BRIEF }],
    ] as const) {
      const withVersion = await send(path, { ...body, brand_profile_version: 2 });
      assert.equal(withVersion.status, 202);
      const view = await poll(path, withVersion.body.job_id);
      assert.equal(view.status, 'done', path);
      assert.equal(view.brand_profile_version, 2, path);
      const without = await send(path, body);
      const plain = await poll(path, without.body.job_id);
      assert.ok(!('brand_profile_version' in plain), `${path} omits it when none was named`);
      const bad = await send(path, { ...body, brand_profile_version: 0 });
      assert.equal(bad.status, 400, path);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await oidc.stop();
  }
});
