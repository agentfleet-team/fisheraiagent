// A tenant's stored free-text industry maps to a known industry id and the
// profile still loads (agentfleet-team/fisheraiagent#266). Fakes only: the
// config route and the report tool make no network call.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAuth, createOidcClient } from '../src/auth.js';
import { INDUSTRY_IDS, brandProfileSchema } from '../src/poster/contract.js';
import { ctaBlockedProblems, ctaVerbProblems } from '../src/poster/check.js';
import { industryRow, INDUSTRY_ROWS } from '../src/poster/industries.js';
import { industryVocabularyProblems } from '../src/poster/industryvocab.js';
import { createPosterService } from '../src/poster/service.js';
import { loadStoredProfile, mapStoredIndustry } from '../src/poster/storedprofile.js';
import { industryReport } from '../tools/industry-report.js';
import { readProfile } from '../tools/canary.js';
import { freePort } from './fakes.js';

const ROOT = join(import.meta.dirname, '..');

test('A2: stored industry values map to ids and every profile loads', () => {
  const cases: [unknown, string][] = [
    ['Food', 'food'],
    ['FOOD', 'food'],
    ['  food  ', 'food'],
    ['food-and-beverage', 'food'],
    ['beverage', 'food'],
    ['餐飲', 'food'],
    ['interior design', 'interior-design'],
    ['', 'general'],
    [null, 'general'],
    [42, 'general'],
    ['software', 'professional-services'],
    ['營建', 'construction'],
    ['營造工程', 'construction'],
    ['製造', 'manufacturing'],
    ['interior_design', 'interior-design'],
    ['   ', 'general'],
    ['astrology', 'general'],
    [{ id: 'food' }, 'general'],
    ['__proto__', 'general'],
  ];
  for (const [stored, id] of cases) {
    assert.equal(mapStoredIndustry(stored), id, JSON.stringify(stored));
    const loaded = loadStoredProfile({ name: 'Keep Me', industry: stored });
    assert.ok(loaded.ok, JSON.stringify(stored));
    assert.equal(loaded.profile.industry, id);
    assert.equal(loaded.profile.name, 'Keep Me', 'the rest of the profile is kept');
  }
  for (const word of ['food-and-beverage', 'beverage']) {
    const loaded = loadStoredProfile({ industry: word });
    assert.ok(loaded.ok);
    assert.ok(industryRow(loaded.profile.industry).check_pack !== null, `${word} keeps the TW claim pack`);
  }
});

test('A2: an exact id is unchanged and an absent industry stays absent', () => {
  const exact = loadStoredProfile({ industry: 'lodging' });
  assert.ok(exact.ok);
  assert.equal(exact.industry?.changed, false);
  const absent = loadStoredProfile({ name: 'x' });
  assert.ok(absent.ok);
  assert.equal(absent.industry, undefined);
  assert.equal(absent.profile.industry, undefined);
});

test('the shared schema stays strict: an unknown industry id is still refused', () => {
  assert.equal(brandProfileSchema.safeParse({ industry: 'software' }).success, false);
  assert.equal(brandProfileSchema.safeParse({ industry: 'Food' }).success, false);
});

test('A2: another field failure still drops the profile and names only the path', () => {
  const bad = loadStoredProfile({ industry: 'software', colours: ['SEED-NOT-A-COLOUR'], 'sneaky key!': 1 });
  assert.equal(bad.ok, false);
  assert.ok(!bad.ok);
  assert.deepEqual(bad.paths, ['?', 'colours.0']);
  assert.ok(!JSON.stringify(bad).includes('SEED-NOT-A-COLOUR'));
});

test('the aliases cover every UI label in web-poster/app.js, English and zh', () => {
  const app = readFileSync(join(ROOT, 'web-poster', 'app.js'), 'utf8');
  const blocks = [...app.matchAll(/industryValues: \{([^}]*)\}/g)];
  assert.equal(blocks.length, 2, 'one industryValues block per UI language');
  for (const block of blocks) {
    const entries = [...(block[1] ?? '').matchAll(/'?([a-z-]+)'?: '([^']+)'/g)];
    assert.equal(entries.length, INDUSTRY_IDS.length);
    for (const [, id, label] of entries) assert.equal(mapStoredIndustry(label), id, `${label}`);
  }
});

test('A6: every key GET /v1/config serves is in the Config schema of src/poster/openapi.yaml', async () => {
  const port = await freePort();
  const server: Server = createPosterService({
    auth: createAuth({
      client: createOidcClient({ clientId: 'c', clientSecret: 's', issuer: 'http://127.0.0.1:1', redirectUri: `http://127.0.0.1:${port}/auth/callback` }),
      sessionSecret: 'test-session-secret-0123456789',
    }),
    invited: () => new Set<string>(),
    models: { gemini: 'g', openai: 'o', xai: 'x' },
    imageModels: { gemini: 'g', openai: 'o', xai: 'x' },
    modelFactory: () => {
      throw new Error('no model call in this test');
    },
    imageModelFactory: () => {
      throw new Error('no model call in this test');
    },
    logSink: () => {},
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  try {
    const served: unknown = await (await fetch(`http://127.0.0.1:${port}/v1/config`)).json();
    const spec = readFileSync(join(ROOT, 'src', 'poster', 'openapi.yaml'), 'utf8');
    const start = spec.indexOf('\n    Config:');
    const end = spec.indexOf('\n    ErrorBody:');
    assert.ok(start > 0 && end > start);
    const config = spec.slice(start, end);
    const keys = new Set<string>();
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (typeof value === 'object' && value !== null) {
        for (const [key, inner] of Object.entries(value)) {
          keys.add(key);
          if (key !== 'thumb') walk(inner);
        }
      }
    };
    walk(served);
    for (const required of ['industries', 'locales', 'max_products', 'max_product_contents', 'max_audience_segments', 'max_audience_chars', 'max_colours']) {
      assert.ok(keys.has(required), `the service no longer serves ${required}`);
    }
    const specHas = (key: string): boolean => new RegExp(`(^|[\\s{,])${key.replace(/[-]/g, '\\-')}:`, 'm').test(config);
    // The check can fail: a key the spec does not hold is caught.
    assert.equal(specHas('SEED_KEY_NOT_IN_SPEC'), false);
    for (const key of keys) assert.ok(specHas(key), `the Config schema lacks ${key}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('A5: tools/canary.ts reads a profile whose industry is software and maps it as the service does', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fa-266-'));
  try {
    const file = join(dir, 'profile.json');
    const stored = { name: 'AgentFleet', story: 'We build agent teams.', industry: 'software' };
    writeFileSync(file, JSON.stringify(stored));
    const fromCanary = await readProfile(file);
    const fromService = loadStoredProfile(stored);
    assert.ok(fromService.ok);
    assert.equal(fromCanary.industry, 'professional-services');
    assert.deepEqual(fromCanary, fromService.profile);
    writeFileSync(file, JSON.stringify({ ...stored, colours: ['nope'] }));
    await assert.rejects(readProfile(file), /not a valid brand profile/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const SECRETS = {
  hashA: sha256('seed-report-token-a'),
  hashB: sha256('seed-report-token-b'),
  guild: '9988776655443322110',
  channel: '1100223344556677889',
  folder: 'SEEDfolderID0123456789abcdefghij',
  brand: 'SEED Brand Name Atelier',
  story: 'SEED story sentence for the report fixture.',
  email: 'seed-member@example.com',
};

function fixtureDoc(): string {
  return JSON.stringify({
    tenants: [
      {
        id: 'alpha',
        discord_guild_id: SECRETS.guild,
        discord_channel_ids: [SECRETS.channel],
        web_emails: [SECRETS.email],
        caller: { token_sha256: SECRETS.hashA },
        destination: { type: 'google-drive', folder_id: SECRETS.folder },
        poster: { provider: 'gemini', brand_profile: { name: SECRETS.brand, story: SECRETS.story, industry: 'software' } },
      },
      {
        id: 'beta',
        caller: { token_sha256: SECRETS.hashB },
        poster: { provider: 'gemini', brand_profile: { name: SECRETS.brand, industry: '\tFood\n', colours: ['bad'] } },
      },
      { id: 'gamma', poster: { provider: 'gemini', brand_profile: { story: SECRETS.story } } },
      { id: 'delta', poster: 'broken' },
      { id: 'epsilon' },
    ],
  });
}

function leaks(text: string): string[] {
  return Object.values(SECRETS).filter((v) => text.includes(v));
}

test('A7: the report prints only its columns and none of the seeded values', () => {
  // The leak check can fail first: a seeded line is caught.
  assert.deepEqual(leaks(`x ${SECRETS.brand} y ${SECRETS.hashA}`).sort(), [SECRETS.brand, SECRETS.hashA].sort());
  const report = industryReport(fixtureDoc());
  assert.deepEqual(leaks(report.lines.join('\n')), []);
  assert.equal(report.clean, false);
  assert.deepEqual(report.lines.map((l) => l.split('\t')), [
    ['tenant', 'raw_industry', 'mapped_id', 'loads', 'failing_paths', 'error'],
    ['alpha', '"software"', 'professional-services', 'yes', '-', '-'],
    ['beta', '"\\tFood\\n"', '-', 'no', 'colours.0', '-'],
    ['gamma', '(absent)', 'general', 'yes', '-', '-'],
    ['delta', '-', '-', 'no', 'poster', '-'],
    ['epsilon', '-', '-', 'no_poster', '-', '-'],
  ]);
});

test('A7: a document-level error prints a fixed code and no document text', () => {
  const broken = industryReport(`{"tenants":[{"id":"ok"},{"id":"bad","caller":{"token_sha256":"${SECRETS.hashA}x"}}]}`);
  assert.equal(broken.clean, false);
  assert.equal(broken.lines[1], '-\t-\t-\t-\t-\tinvalid_document at tenants[1]');
  assert.deepEqual(leaks(broken.lines.join('\n')), []);
  assert.equal(industryReport('not json').lines[1], '-\t-\t-\t-\t-\tnot_valid_json');
});

test('A7: the script reads stdin only, prints the columns, and refuses an argument', () => {
  const run = (args: string[], input: string) =>
    spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'tools', 'industry-report.ts'), ...args], { input, encoding: 'utf8', timeout: 60000, cwd: ROOT });
  const ok = run([], fixtureDoc());
  assert.equal(ok.status, 1, 'a profile that does not load makes the exit code 1');
  assert.deepEqual(leaks(`${ok.stdout}${ok.stderr}`), []);
  assert.equal(ok.stdout.split('\n')[1], 'alpha\t"software"\tprofessional-services\tyes\t-\t-');
  const clean = run([], JSON.stringify({ tenants: [{ id: 'one', poster: { provider: 'gemini', brand_profile: { industry: 'food' } } }] }));
  assert.equal(clean.status, 0);
  const refused = run(['--file', 'x'], fixtureDoc());
  assert.equal(refused.status, 2);
  assert.equal(refused.stdout, '');
});

test('every industry row lists its aliases as trimmed lowercase words held by one row only', () => {
  const seen = new Map<string, string>(INDUSTRY_ROWS.map((r) => [r.id, r.id]));
  for (const row of INDUSTRY_ROWS) {
    for (const alias of row.aliases) {
      assert.equal(alias, alias.trim().toLowerCase());
      assert.equal(seen.get(alias), undefined, `${alias} is held twice`);
      seen.set(alias, row.id);
    }
  }
});

// #277 (intent rule 57): the free-text words of the construction, manufacturing, interior-design
// and food rows reach their real row; the ambiguous words stay general.
const ALIAS_WORDS: [string, string][] = [
  ...['營造', '營造業', '建築', 'contractor'].map((w): [string, string] => [w, 'construction']),
  ...['工廠', '製造業', 'manufacturer'].map((w): [string, string] => [w, 'manufacturing']),
  ...['裝修', '室內裝修', '裝潢', '室內裝潢'].map((w): [string, string] => [w, 'interior-design']),
  ...['火鍋店', '火鍋', '餐廳', '餐飲業', 'restaurant', 'food & beverage'].map((w): [string, string] => [w, 'food']),
];

test('277-A1: each new word, also with spaces and capitals, maps to its row and its profile loads', () => {
  for (const [word, id] of ALIAS_WORDS) {
    assert.equal(mapStoredIndustry(word), id, word);
    assert.equal(loadStoredProfile({ industry: word }).profile.industry, id, word);
  }
  assert.equal(mapStoredIndustry(' Contractor '), 'construction');
  assert.equal(mapStoredIndustry(' FOOD & Beverage\t'), 'food');
  assert.equal(loadStoredProfile({ industry: ' Contractor ' }).profile.industry, 'construction');
});

test('277-A2: 火鍋店 and food & beverage keep the TW claim pack', () => {
  for (const word of ['火鍋店', 'food & beverage']) {
    const loaded = loadStoredProfile({ industry: word });
    assert.ok(loaded.ok, word);
    assert.equal(loaded.profile.industry, 'food');
    assert.equal(industryRow(loaded.profile.industry).check_pack, 'food-and-beverage', word);
  }
});

test('277-A3: a stored 營造 tenant gets the construction CTA menu and the dining-term check', () => {
  const stored = loadStoredProfile({ name: 'Mill', industry: '營造' });
  assert.ok(stored.ok);
  const industry = stored.profile.industry;
  assert.equal(industry, 'construction');
  const cta = { cta: '立即洽詢' };
  assert.deepEqual(ctaBlockedProblems(cta, industry), []);
  assert.deepEqual(ctaVerbProblems(cta, 'conversion', '為鋼模租賃寫一張海報', industry), []);
  // The same CTA on the general row is refused: the seed that proves the check can fail.
  assert.equal(ctaVerbProblems(cta, 'conversion', '為鋼模租賃寫一張海報', 'general').length, 1);
  const problems = industryVocabularyProblems([['headline', '火鍋暖心夜'], ['sub', '鋼模租賃兩天到貨']], industry, '為鋼模租賃寫一張海報');
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? '', /headline/);
});

test('277-A4: the industry report of exact ids and absent values is the same lines as before', () => {
  const doc = JSON.stringify({
    tenants: [
      { id: 'agentfleet', poster: { provider: 'gemini', brand_profile: { industry: 'professional-services' } } },
      { id: 'podcast-a' },
      { id: 'tenant-b', poster: { provider: 'gemini', brand_profile: { story: 'x' } } },
    ],
  });
  assert.deepEqual(industryReport(doc).lines.map((l) => l.split('\t')), [
    ['tenant', 'raw_industry', 'mapped_id', 'loads', 'failing_paths', 'error'],
    ['agentfleet', '"professional-services"', 'professional-services', 'yes', '-', '-'],
    ['podcast-a', '-', '-', 'no_poster', '-', '-'],
    ['tenant-b', '(absent)', 'general', 'yes', '-', '-'],
  ]);
});

test('277-A5: the ambiguous and longer words stay general', () => {
  for (const word of ['工程', '軟體工程', '建築師', '營造公司', '火鍋店老闆', 'ｒｅｓｔａｕｒａｎｔ']) {
    assert.equal(mapStoredIndustry(word), 'general', word);
  }
});

test('277-A6: the request body schema still refuses a free-text industry word', () => {
  for (const [word] of ALIAS_WORDS) assert.equal(brandProfileSchema.safeParse({ industry: word }).success, false, word);
});
