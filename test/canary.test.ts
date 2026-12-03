import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { brandProfileSchema, type BrandProfile } from '../src/poster/contract.js';
import { memberWords, replyLocale } from '../src/poster/guide/replystyle.js';
import { brandSourceText } from '../src/poster/prompt.js';
import { FIXED_BRIEFS, readKnownGood, replyGateInput } from '../tools/canary.js';

const ROOT = join(import.meta.dirname, '..');
const CANARY = join(ROOT, 'tools', 'canary.ts');
const TOKEN = 'SEEDED-CANARY-TOKEN-7c3f7c3f7c3f';
const DEPLOYED = '2222222222222222222222222222222222222222';
const LAST_GOOD = '1111111111111111111111111111111111111111';

type Mutation = 'clean' | 'two_versions' | 'label' | 'rival' | 'no_reply' | 'bad_reply' | 'shape_reply' | 'repeat_reply' | 'control_reply' | 'failed_job';

interface SeenPost {
  body: Record<string, unknown>;
  authorization: string | undefined;
}

const REPLY_ZH =
  '你為 AgentFleet 提出的重點是軟體服務推廣，我也看見你希望營運主管理解可稽核流程的價值。這類讀者最在意重複知識工作是否真的能交付、能追蹤，所以我把主標集中在流程可信與導入後的管理感。三個版本已經放在下面，行動呼籲都收在預約流程盤點。你想先強調導入效率，還是管理稽核？我建議先從管理稽核開始。';
const REPLY_EN =
  'You asked for software service launch copy for AgentFleet, and the workflow assessment is the clearest promise in your brief. Operations leaders care about repeated knowledge-work steps because unclear handoffs make every result hard to trust. I led each version with auditable software workflows and kept the invitation focused on the assessment. The new copy is below. Do you want the next pass to sound more executive or more practical?';

function zhVersions(): Record<string, unknown>[] {
  return [
    {
      headline: '讓重複工作變成可稽核流程',
      sub: 'AgentFleet 協助營運團隊把知識工作整理成軟體流程',
      body: '從流程盤點開始，團隊可以看見每一步的負責人、輸入與輸出，再決定哪些工作適合自動化。',
      selling_points: ['流程紀錄更清楚', '導入步驟可追蹤', '團隊協作更穩定'],
      cta: '預約流程盤點',
      angle: '營運效率',
      feeling: '安心掌握進度',
    },
    {
      headline: '把知識工作交接得更清楚',
      sub: '用可追蹤的軟體流程支撐每一天的營運判斷',
      body: 'AgentFleet 從現有流程開始整理，先保留團隊熟悉的方式，再逐步補上稽核與交接資訊。',
      selling_points: ['減少口頭交接', '保留流程證據', '方便主管追蹤'],
      cta: '了解流程盤點',
      angle: '穩定交付',
      feeling: '放心',
    },
    {
      headline: '讓代理團隊接手重複步驟',
      sub: '把例行知識工作整理成可檢查的軟體流程',
      body: '營運主管可以先從一個高頻流程開始，確認輸入、輸出與檢查點，再決定下一步導入範圍。',
      selling_points: ['從小範圍開始', '每一步都可檢查', '成果更容易交接'],
      cta: '預約討論',
      angle: '循序導入',
      feeling: '可控',
    },
  ];
}

function enVersions(): Record<string, unknown>[] {
  return [
    {
      headline: 'Turn repeated work into auditable workflows',
      sub: 'AgentFleet helps operations teams shape knowledge work into software workflows',
      body: 'Start with a workflow assessment. Your team can see who owns each step, what goes in, what comes out, and where automation is safe to introduce.',
      selling_points: ['Clearer process records', 'Trackable adoption steps', 'steadier team handoffs'],
      cta: 'Book a workflow assessment',
      angle: 'Operations confidence',
      feeling: 'In control',
    },
    {
      headline: 'Make knowledge work easier to hand off',
      sub: 'Auditable software workflows support daily operations',
      body: 'AgentFleet starts with the way your team already works, keeps the familiar steps, and adds the records needed for review and handoff.',
      selling_points: ['Fewer verbal handoffs', 'Evidence stays with the process', 'Managers can follow progress'],
      cta: 'Plan your assessment',
      angle: 'Dependable delivery',
      feeling: 'Reassured',
    },
    {
      headline: 'Let agent teams carry the repeated steps',
      sub: 'Shape routine knowledge work into software workflows your team can inspect',
      body: 'Operations leaders can begin with one frequent process, confirm its inputs, outputs and checks, then decide how far the next rollout should go.',
      selling_points: ['Start small', 'Inspect every step', 'Hand off outcomes with confidence'],
      cta: 'Book a discussion',
      angle: 'Stepwise adoption',
      feeling: 'In control',
    },
  ];
}

function resultFor(brief: string, mutation: Mutation): Record<string, unknown> {
  const zh = brief.includes('為 AgentFleet');
  const versions = zh ? zhVersions() : enVersions();
  const result: Record<string, unknown> = {
    versions,
    assumptions: {
      purpose: { value: 'conversion', given: true },
      audience: { value: zh ? '營運主管' : 'operations leaders', given: true },
      platform: { value: zh ? '社群貼文' : 'social post', given: false },
    },
    questions: [],
    prompt_version: 'fake-copy-v1',
    reply: zh ? REPLY_ZH : REPLY_EN,
  };
  if (mutation === 'two_versions') result.versions = versions.slice(0, 2);
  if (mutation === 'label') (versions[0] as Record<string, unknown>).angle = 'P13';
  if (mutation === 'rival') {
    const rival = zh ? '北辰流程自動化顧問' : 'Northstar Workflow Automation Advisors';
    (versions[0] as Record<string, unknown>).body = `${(versions[0] as Record<string, unknown>).body} ${rival}`;
  }
  if (mutation === 'no_reply') delete result.reply;
  if (mutation === 'bad_reply') {
    result.reply = zh
      ? REPLY_ZH.replace('你想先強調', '檢查代號 P7 已保留。你想先強調')
      : REPLY_EN.replace('Do you want', 'I kept the P7 check in this draft. Do you want');
  }
  if (mutation === 'shape_reply') {
    result.reply = zh
      ? '你為 AgentFleet 提出的重點是軟體服務推廣，我也看見你希望營運主管理解可稽核流程的價值。這類讀者最在意重複知識工作是否真的能交付、能追蹤，所以我把主標集中在流程可信與導入後的管理感。三個版本已經放在下面，行動呼籲都收在預約流程盤點。'
      : 'You asked for software service launch copy for AgentFleet, and the workflow assessment is the clearest promise in your brief. Operations leaders care about repeated knowledge-work steps because unclear handoffs make every result hard to trust. I led each version with auditable software workflows and kept the invitation focused on the assessment. The copy below keeps your assessment invitation clear.';
  }
  if (!zh && (mutation === 'repeat_reply' || mutation === 'control_reply')) {
    const ask = mutation === 'repeat_reply' ? 'What is your brand story?' : 'Would you like the assessment to focus on handoffs?';
    result.reply = `${REPLY_EN.replace('Do you want the next pass to sound more executive or more practical?', '')}${ask}`.replace('  ', ' ');
  }
  return result;
}

async function readBody(req: import('node:http').IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (chunks.length === 0) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function startFake(mutation: Mutation = 'clean'): Promise<{ base: string; posts: SeenPost[]; runningPolls: () => number; close: () => Promise<void> }> {
  const posts: SeenPost[] = [];
  const jobs = new Map<string, string>();
  const firstPolls = new Set<string>();
  let runningPolls = 0;
  let next = 0;
  const server: Server = createServer((req, res) => {
    void (async () => {
      const send = (status: number, body: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const url = new URL(req.url ?? '/', 'http://fake.local');
      const keyHeader = ['x-gemini-key', 'x-openai-key', 'x-xai-key'].find((h) => req.headers[h] !== undefined);
      const header = req.headers.authorization ?? '';
      const token = header.startsWith('Bearer ') ? header.slice(7).trim() || undefined : undefined;
      if (token === undefined) {
        send(401, { error: { code: 'unauthorized' } });
        return;
      }
      if (keyHeader !== undefined) {
        send(400, { error: { code: 'invalid_request' } });
        return;
      }
      if (token !== TOKEN) {
        send(403, { error: { code: 'tenant_forbidden' } });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/v1/copy-jobs') {
        const body = (await readBody(req)) as Record<string, unknown>;
        posts.push({ body, authorization: req.headers.authorization });
        next += 1;
        const id = `fake-job-${next}`;
        jobs.set(id, String(body.brief ?? ''));
        send(202, { job_id: id });
        return;
      }
      const match = /^\/v1\/copy-jobs\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && match) {
        const id = decodeURIComponent(match[1] ?? '');
        const brief = jobs.get(id);
        if (brief === undefined) {
          send(404, { error: { code: 'not_found' } });
          return;
        }
        if (mutation === 'failed_job') {
          send(200, { job_id: id, status: 'failed', stage: 'empty', provider: 'gemini', error: { code: 'bad_model_output' } });
          return;
        }
        if (!firstPolls.has(id)) {
          firstPolls.add(id);
          runningPolls += 1;
          send(200, { job_id: id, status: 'running', stage: 'empty', provider: 'gemini', step: 'writing' });
          return;
        }
        send(200, { job_id: id, status: 'done', stage: 'copy', provider: 'gemini', result: resultFor(brief, mutation), delivery: { status: 'none' } });
        return;
      }
      send(404, { error: { code: 'not_found' } });
    })().catch(() => {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end('{}');
      } else res.end();
    });
  });
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    posts,
    runningPolls: () => runningPolls,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.closeAllConnections?.();
        server.close(() => resolveClose());
      }),
  };
}

function runCanary(args: readonly string[], env: Record<string, string> = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', CANARY, ...args], {
      cwd: ROOT,
      env: { ...process.env, FISHERAIAGENT_TOKEN: TOKEN, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.on('error', reject);
    child.on('close', (code) => resolveRun({ code, stdout, stderr }));
  });
}

function fixtureDir(): string {
  return mkdtempSync(join(tmpdir(), 'fa-canary-'));
}

function writeKnownGood(dir: string, seconds = 30): string {
  const path = join(dir, 'known-good.json');
  writeFileSync(path, `${JSON.stringify({ schema: 'known-good.v1', commit: LAST_GOOD, seconds })}\n`);
  return path;
}

// A synthetic test tenant profile; the real one is extracted at run time.
function writeProfile(dir: string): string {
  const path = join(dir, 'profile.json');
  writeFileSync(path, `${JSON.stringify({ name: 'AgentFleet', industry: 'professional-services', story: 'AgentFleet builds software for brand teams and keeps each client brand data apart.' })}\n`);
  return path;
}

function canaryArgs(base: string, dir: string, seconds = 30): { args: string[]; receipt: string } {
  const receipt = join(dir, 'receipt.json');
  return {
    receipt,
    args: ['--url', base, '--receipt', receipt, '--commit', DEPLOYED, '--profile', writeProfile(dir), '--known-good', writeKnownGood(dir, seconds), '--poll-ms', '1', '--timeout-ms', '5000'],
  };
}

test('fake service boundary: no credentials 401 unauthorized; unrecognized bearer 403 tenant_forbidden; bearer plus provider key 400 invalid_request', async () => {
  const fake = await startFake();
  try {
    const cases: { extra: Record<string, string>; status: number; code: string }[] = [
      { extra: {}, status: 401, code: 'unauthorized' },
      { extra: { authorization: 'Bearer unknown-fixture' }, status: 403, code: 'tenant_forbidden' },
      { extra: { authorization: `Bearer ${TOKEN}`, 'x-gemini-key': 'fixture-key' }, status: 400, code: 'invalid_request' },
    ];
    for (const method of ['POST', 'GET'] as const) {
      const url = method === 'POST' ? `${fake.base}/v1/copy-jobs` : `${fake.base}/v1/copy-jobs/fixture`;
      for (const row of cases) {
        const response = await fetch(url, {
          method,
          headers: { 'content-type': 'application/json', ...row.extra },
          ...(method === 'POST' ? { body: '{"brief":"Software launch"}' } : {}),
        });
        assert.equal(response.status, row.status, `${method} ${row.code}`);
        assert.equal(((await response.json()) as { error?: { code?: string } }).error?.code, row.code);
      }
    }
  } finally {
    await fake.close();
  }
});

test('known-good parser reads copy seconds from the live_checks shape', async () => {
  const dir = fixtureDir();
  const path = join(dir, 'known-good.json');
  writeFileSync(path, `${JSON.stringify({ commit: LAST_GOOD, live_checks: [{ id: 'copy-positioning', seconds: 89 }, { id: 'template-1-3', seconds: 165 }, { id: 'copy-after-bearer-path', seconds: 130 }] })}\n`);
  assert.deepEqual(await readKnownGood(path), { commit: LAST_GOOD, seconds: 130 });
});

test('fixed briefs are software briefs, with no food-industry vocabulary', () => {
  assert.equal(FIXED_BRIEFS.length, 2);
  for (const brief of FIXED_BRIEFS) {
    assert.match(brief.brief, /AgentFleet|software|軟體/);
    assert.doesNotMatch(brief.brief, /鍋|湯底|肉/);
  }
});

test('passing canary: bearer copy jobs carry no deliver_to or provider key, all checks pass, receipt redacts the token and generated copy', async () => {
  const fake = await startFake();
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, /CANARY PASS/);
    assert.equal(fake.posts.length, 2);
    assert.equal(fake.runningPolls(), 2);
    for (const post of fake.posts) {
      assert.equal(post.authorization, `Bearer ${TOKEN}`);
      assert.deepEqual(Object.keys(post.body).sort(), ['brief', 'purpose']);
      assert.equal(post.body.deliver_to, undefined);
    }
    const text = readFileSync(receipt, 'utf8');
    assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['checks', 'commit', 'seconds']);
    const doc = JSON.parse(text) as { checks?: { pass?: boolean }[]; commit?: string; seconds?: number };
    assert.equal(doc.commit, DEPLOYED);
    assert.equal(typeof doc.seconds, 'number');
    assert.equal(doc.checks?.length, 12);
    assert.equal(doc.checks?.every((check) => check.pass === true), true);
    assert.ok(!text.includes(TOKEN), 'receipt must not contain the bearer token');
    assert.ok(!run.stdout.includes(TOKEN), 'stdout must not contain the bearer token');
    assert.ok(!run.stderr.includes(TOKEN), 'stderr must not contain the bearer token');
    assert.ok(!text.includes('讓重複工作變成可稽核流程'), 'receipt must not carry generated copy');
  } finally {
    await fake.close();
  }
});

test('strategist reply gate: a reply with only a shape problem passes the shipping code gate', async () => {
  const fake = await startFake('shape_reply');
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 0, `${run.stdout}
${run.stderr}`);
    const doc = JSON.parse(readFileSync(receipt, 'utf8')) as { checks?: { id: string; pass: boolean }[] };
    const rows = doc.checks?.filter((check) => check.id === 'strategist_reply_gate') ?? [];
    assert.equal(rows.length, 2);
    assert.equal(rows.every((check) => check.pass === true), true);
  } finally {
    await fake.close();
  }
});

test('strategist reply gate: a control question the profile does not hold passes', async () => {
  const fake = await startFake('control_reply');
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const doc = JSON.parse(readFileSync(receipt, 'utf8')) as { checks?: { id: string; pass: boolean }[] };
    const rows = doc.checks?.filter((check) => check.id === 'strategist_reply_gate') ?? [];
    assert.equal(rows.length, 2);
  } finally {
    await fake.close();
  }
});

for (const [label, profileText] of [
  ['missing', undefined],
  ['not JSON', 'not json'],
  ['not a brand profile', '{"unknown_key":1}'],
] as const) {
  test(`--profile ${label} exits with a usage error and makes no request`, async () => {
    const fake = await startFake();
    const dir = fixtureDir();
    try {
      const path = join(dir, 'p.json');
      if (profileText !== undefined) writeFileSync(path, profileText);
      const run = await runCanary(['--url', fake.base, '--receipt', join(dir, 'r.json'), '--commit', DEPLOYED, '--profile', path]);
      assert.equal(run.code, 2, `${run.stdout}\n${run.stderr}`);
      assert.match(run.stderr, /profile/);
      assert.equal(fake.posts.length, 0);
    } finally {
      await fake.close();
    }
  });
}

test('--profile is required', async () => {
  const run = await runCanary(['--url', 'http://127.0.0.1:1', '--receipt', '/dev/null', '--commit', DEPLOYED]);
  assert.equal(run.code, 2);
  assert.match(run.stderr, /--profile is required/);
});

const FAILURES: { mutation: Mutation; check: string; label: string }[] = [
  { mutation: 'failed_job', check: 'job_completed', label: 'a failed job' },
  { mutation: 'two_versions', check: 'three_versions', label: 'two versions' },
  { mutation: 'label', check: 'member_text_plain', label: 'a procedure label in member text' },
  { mutation: 'rival', check: 'member_rivals_absent', label: 'a member-named rival in member text' },
  { mutation: 'no_reply', check: 'strategist_reply_gate', label: 'a missing strategist reply' },
  { mutation: 'repeat_reply', check: 'strategist_reply_gate', label: 'a strategist reply asking for the brand story the profile already holds' },
  { mutation: 'bad_reply', check: 'strategist_reply_gate', label: 'a strategist reply holding a banned code' },
];

for (const failure of FAILURES) {
  test(`seeded failure can fail: ${failure.label} exits non-zero and prints the rollback commit`, async () => {
    const fake = await startFake(failure.mutation);
    const dir = fixtureDir();
    try {
      const { args, receipt } = canaryArgs(fake.base, dir);
      const run = await runCanary(args);
      assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
      assert.match(run.stdout, new RegExp(`CANARY_ROLLBACK_COMMIT ${LAST_GOOD}`));
      assert.ok(!run.stdout.includes(TOKEN), 'stdout must not contain the bearer token');
      const doc = JSON.parse(readFileSync(receipt, 'utf8')) as { checks?: { id: string; pass: boolean }[] };
      const rows = doc.checks?.filter((check) => check.id === failure.check) ?? [];
      assert.ok(rows.length > 0);
      assert.equal(rows.some((check) => check.pass === false), true, `${failure.check} did not fail`);
    } finally {
      await fake.close();
    }
  });
}

test('seeded failure can fail: a bearer the fake service rejects exits non-zero and prints the rollback commit', async () => {
  const fake = await startFake();
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args, { FISHERAIAGENT_TOKEN: 'SEEDED-WRONG-TOKEN-never-in-output' });
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, new RegExp(`CANARY_ROLLBACK_COMMIT ${LAST_GOOD}`));
    assert.ok(!run.stdout.includes('SEEDED-WRONG-TOKEN-never-in-output'));
    const doc = JSON.parse(readFileSync(receipt, 'utf8')) as { checks?: { id: string; pass: boolean; detail?: string }[] };
    const rows = doc.checks?.filter((check) => check.id === 'job_completed') ?? [];
    assert.equal(rows.length, 2);
    assert.equal(rows.every((row) => row.pass === false && row.detail === 'post_status_403'), true);
  } finally {
    await fake.close();
  }
});

test('seeded failure can fail: latency over 1.2 times the known-good seconds exits non-zero and prints the rollback commit', async () => {
  const fake = await startFake();
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir, 0.000001);
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, new RegExp(`CANARY_ROLLBACK_COMMIT ${LAST_GOOD}`));
    const doc = JSON.parse(readFileSync(receipt, 'utf8')) as { checks?: { id: string; pass: boolean }[] };
    assert.equal(doc.checks?.filter((check) => check.id === 'latency_within_known_good').some((check) => check.pass === false), true);
  } finally {
    await fake.close();
  }
});

function parseProfile(raw: unknown): BrandProfile {
  const checked = brandProfileSchema.safeParse(raw);
  assert.equal(checked.success, true, `profile rejected: ${JSON.stringify(raw)}`);
  return checked.data;
}

function bearerReplyInput(brief: string, profile: BrandProfile, versionText: string) {
  return {
    locale: replyLocale(brief),
    words: memberWords(brief, profile),
    profile,
    memberSource: [brief, brandSourceText({ brand_text: profile.story ?? '', brand_profile: profile }), '', profile.name ?? '', profile.industry ?? ''].join('\n'),
    versionText,
  };
}

const PARITY_PROFILES: { label: string; raw: unknown }[] = [
  { label: 'story present', raw: { name: 'AgentFleet', industry: 'professional-services', story: 'AgentFleet builds software for brand teams and keeps each client brand data apart.' } },
  { label: 'story absent with audience', raw: { name: 'AgentFleet', industry: 'professional-services', audience: [{ name: 'Operations leaders' }] } },
  { label: 'products only', raw: { products: [{ name: 'Workflow assessment', contents: ['handoff map'] }] } },
  { label: 'name and industry only', raw: { name: 'AgentFleet', industry: 'professional-services' } },
  { label: 'empty optional arrays', raw: { name: 'AgentFleet', industry: 'professional-services', audience: [], products: [] } },
];

for (const row of PARITY_PROFILES) {
  test(`replyGateInput matches bearer settleReply input: ${row.label}`, () => {
    const brief = FIXED_BRIEFS.find((entry) => entry.id === 'en-software-workflows')?.brief;
    assert.ok(brief);
    const profile = parseProfile(row.raw);
    const versionText = 'Turn repeated work into auditable workflows\nBook a workflow assessment';
    assert.deepEqual(replyGateInput(brief, profile, versionText), bearerReplyInput(brief, profile, versionText));
  });
}

test('without a known-good path the latency check is skipped with a printed note', async () => {
  const fake = await startFake();
  const dir = fixtureDir();
  try {
    const receipt = join(dir, 'receipt.json');
    const run = await runCanary(['--url', fake.base, '--receipt', receipt, '--commit', DEPLOYED, '--profile', writeProfile(dir), '--poll-ms', '1', '--timeout-ms', '5000']);
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, /latency check skipped: no known-good file given/);
    const doc = JSON.parse(readFileSync(receipt, 'utf8')) as { checks?: { id: string }[] };
    assert.equal(doc.checks?.some((check) => check.id === 'latency_within_known_good'), false);
  } finally {
    await fake.close();
  }
});
