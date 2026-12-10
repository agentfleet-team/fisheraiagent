import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Resvg } from '@resvg/resvg-js';
import { brandProfileSchema, type BrandProfile } from '../src/poster/contract.js';
import { memberWords, replyLocale } from '../src/poster/guide/replystyle.js';
import { brandSourceText } from '../src/poster/prompt.js';
import { qrCardSvg } from '../src/poster/qr.js';
import { readQr } from '../src/poster/qrcheck.js';
import { TEMPLATES } from '../src/poster/templates.js';
import { evaluateImageRuns, FIXED_BRIEFS, IMAGE_CASES, readImageSeconds, readKnownGood, replyGateInput, type ImageRun } from '../tools/canary.js';

const ROOT = join(import.meta.dirname, '..');
const CANARY = join(ROOT, 'tools', 'canary.ts');
const TOKEN = 'SEEDED-CANARY-TOKEN-7c3f7c3f7c3f';
const DEPLOYED = '2222222222222222222222222222222222222222';
const LAST_GOOD = '1111111111111111111111111111111111111111';
const JOIN_LINK = 'https://line.example.test/join/agentfleet-canary';
const OTHER_LINK = 'https://line.example.test/join/another-tenant';
const CASE_13 = 'full-bleed-mood-gradient@ig-4x5';
const CASE_14 = 'split-panel-join-qr@ig-4x5';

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

type QrFixture = 'good' | 'other_link' | 'decoy' | 'jpeg';

// How the fake bearer image route behaves; the default is a healthy service.
interface ImageFake {
  // Refuse every image POST with this status and error code.
  refuse?: { status: number; code: string };
  // Refuse only the QR template's POST with this error code (400).
  refuseQrTemplate?: string;
  // What the split-panel-join-qr PNG holds.
  qr?: QrFixture;
  // Metadata the split-panel-join-qr result reports in place of the requested template or format.
  qrResultMeta?: { template?: string; format?: string };
  gaps?: string[];
  // Image jobs the tenant may run at once; live #test members share the real cap of 2.
  maxRunning?: number;
  // Wait before answering the first poll of an image job, so its seconds are above zero.
  pollDelayMs?: number;
}

interface SeenImagePost {
  body: Record<string, unknown>;
  status: number;
}

const IMAGE_FORMATS = ['ig-4x5'];
const IMAGE_BODY_KEYS = new Set(['copy_job_id', 'version', 'template', 'format', 'deliver_to']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function pngOfSvg(inner: string[]): Buffer {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350"><rect width="1080" height="1350" fill="#336699"/>${inner.join('')}</svg>`;
  return Buffer.from(new Resvg(svg).render().asPng());
}

const qrBox = (): readonly [number, number, number, number] => {
  const zone = TEMPLATES['split-panel-join-qr']?.formats['ig-4x5']?.zones.find((z) => z.kind === 'qr');
  assert.ok(zone, 'the template has a qr zone');
  return zone.box;
};

// A poster with a QR card at the template's real box. `outside` also draws a
// card with another link away from the box (the decoy).
function qrPoster(inBox: string, outside?: string): Buffer {
  const [bx, by, bw] = qrBox();
  const parts = qrCardSvg(inBox, Math.round(bx * 1080), Math.round(by * 1350), Math.floor(bw * 1080));
  const extra = outside === undefined ? [] : qrCardSvg(outside, 20, 20, 300);
  return pngOfSvg([...parts, ...extra]);
}

const PNG_PLAIN = pngOfSvg([]);
const PNG_QR_GOOD = qrPoster(JOIN_LINK);
const PNG_QR_OTHER = qrPoster(OTHER_LINK);
const PNG_QR_DECOY = qrPoster(OTHER_LINK, JOIN_LINK);
const JPEG_BYTES = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF fake jpeg body, long enough to be base64 text')]);

function qrPng(kind: QrFixture): Buffer {
  if (kind === 'other_link') return PNG_QR_OTHER;
  if (kind === 'decoy') return PNG_QR_DECOY;
  if (kind === 'jpeg') return JPEG_BYTES;
  return PNG_QR_GOOD;
}

async function startFake(
  mutation: Mutation = 'clean',
  image: ImageFake = {},
): Promise<{
  base: string;
  posts: SeenPost[];
  imagePosts: SeenImagePost[];
  copyIds: Map<string, string>;
  runningPolls: () => number;
  close: () => Promise<void>;
}> {
  const posts: SeenPost[] = [];
  const imagePosts: SeenImagePost[] = [];
  const imageJobs = new Map<string, { template: string; format: string; polled: boolean }>();
  const jobs = new Map<string, string>();
  const firstPolls = new Set<string>();
  let runningPolls = 0;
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
        const id = randomUUID();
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
      if (req.method === 'POST' && url.pathname === '/v1/image-jobs') {
        const body = (await readBody(req)) as Record<string, unknown>;
        const reply = (status: number, payload: unknown): void => {
          imagePosts.push({ body, status });
          send(status, payload);
        };
        const template = typeof body.template === 'string' ? body.template : undefined;
        const format = typeof body.format === 'string' ? body.format : 'ig-4x5';
        const strict =
          typeof body.copy_job_id === 'string' &&
          UUID.test(body.copy_job_id) &&
          Object.keys(body).every((key) => IMAGE_BODY_KEYS.has(key)) &&
          (template === undefined || TEMPLATES[template]?.status === 'active') &&
          IMAGE_FORMATS.includes(format);
        if (!strict) return reply(400, { error: { code: 'invalid_request' } });
        if (!jobs.has(body.copy_job_id as string)) return reply(404, { error: { code: 'not_found' } });
        if (image.refuse !== undefined) return reply(image.refuse.status, { error: { code: image.refuse.code } });
        if (template === 'split-panel-join-qr' && image.refuseQrTemplate !== undefined) return reply(400, { error: { code: image.refuseQrTemplate } });
        const running = [...imageJobs.values()].filter((job) => !job.polled).length;
        if (running >= (image.maxRunning ?? 1)) return reply(429, { error: { code: 'too_many_jobs' } });
        const id = randomUUID();
        imageJobs.set(id, { template: template ?? 'full-bleed-bottom-band', format, polled: false });
        return reply(202, { job_id: id });
      }
      const imageMatch = /^\/v1\/image-jobs\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && imageMatch) {
        const id = decodeURIComponent(imageMatch[1] ?? '');
        const job = imageJobs.get(id);
        if (job === undefined) {
          send(404, { error: { code: 'not_found' } });
          return;
        }
        if (!firstPolls.has(id)) {
          firstPolls.add(id);
          await new Promise((resolveDelay) => setTimeout(resolveDelay, image.pollDelayMs ?? 0));
          send(200, { job_id: id, status: 'running', stage: 'empty', provider: 'gemini' });
          return;
        }
        job.polled = true;
        const png = job.template === 'split-panel-join-qr' ? qrPng(image.qr ?? 'good') : PNG_PLAIN;
        const meta = job.template === 'split-panel-join-qr' ? (image.qrResultMeta ?? {}) : {};
        send(200, {
          job_id: id,
          status: 'done',
          stage: 'image',
          provider: 'gemini',
          result: {
            mime_type: 'image/png',
            png: png.toString('base64'),
            format: meta.format ?? job.format,
            layout: meta.template ?? job.template,
            template: meta.template ?? job.template,
            template_version: 1,
            width: 1080,
            height: 1350,
            gaps: image.gaps ?? ['logo', 'photos'],
          },
        });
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
    imagePosts,
    copyIds: jobs,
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

function writeKnownGood(dir: string, seconds = 30, imageSeconds?: Record<string, number>): string {
  const path = join(dir, 'known-good.json');
  writeFileSync(path, `${JSON.stringify({ schema: 'known-good.v1', commit: LAST_GOOD, seconds, ...(imageSeconds === undefined ? {} : { image_seconds: imageSeconds }) })}\n`);
  return path;
}

// A synthetic test tenant profile; the real one is extracted at run time.
function writeProfile(dir: string): string {
  const path = join(dir, 'profile.json');
  writeFileSync(path, `${JSON.stringify({ name: 'AgentFleet', industry: 'professional-services', story: 'AgentFleet builds software for brand teams and keeps each client brand data apart.', join_link: JOIN_LINK })}\n`);
  return path;
}

function canaryArgs(base: string, dir: string, seconds = 30, imageSeconds?: Record<string, number>): { args: string[]; receipt: string } {
  const receipt = join(dir, 'receipt.json');
  return {
    receipt,
    args: ['--url', base, '--receipt', receipt, '--commit', DEPLOYED, '--profile', writeProfile(dir), '--known-good', writeKnownGood(dir, seconds, imageSeconds), '--poll-ms', '1', '--timeout-ms', '5000'],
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
    assert.equal(doc.checks?.length, 17);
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

// ---- Bearer image checks (templates 1.3 and 1.4, #254) ----

interface Receipt {
  checks: { id: string; brief: string; pass: boolean; detail?: string; seconds?: number; limit_seconds?: number }[];
}

const BOTH_SECONDS = { [CASE_13]: 600, [CASE_14]: 600 };
const FORBIDDEN_IN_OUTPUT = [TOKEN, 'iVBOR', '/9j/'];
const leaks = (text: string): string[] => FORBIDDEN_IN_OUTPUT.filter((needle) => text.includes(needle));

function rowsOf(receipt: string, id: string): Receipt['checks'] {
  return (JSON.parse(readFileSync(receipt, 'utf8')) as Receipt).checks.filter((check) => check.id === id);
}

const IMAGE_IDS = ['image_job_completed', 'template_1_3_rendered', 'qr_present', 'qr_decodes_to_link', 'image_latency_within_known_good'];

test('the output scan can fail: seeded token, PNG and JPEG prefixes are caught', () => {
  assert.deepEqual(leaks(`x ${TOKEN} iVBORw0KGgo /9j/4AAQ`), FORBIDDEN_IN_OUTPUT);
  assert.deepEqual(leaks('clean text'), []);
});

test('A1 A10 A11: a healthy image route passes every row, posts exactly three keys one case after the other, and leaks no token or image bytes', async () => {
  const fake = await startFake();
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir, 30, BOTH_SECONDS);
    const run = await runCanary(args);
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, /CANARY PASS/);
    const checks = (JSON.parse(readFileSync(receipt, 'utf8')) as Receipt).checks;
    assert.equal(checks.length, 12 + 7);
    assert.equal(checks.every((check) => check.pass), true);
    assert.deepEqual(
      checks.slice(12).map((check) => `${check.id}@${check.brief}`),
      [
        `image_job_completed@${CASE_13}`,
        `template_1_3_rendered@${CASE_13}`,
        `image_latency_within_known_good@${CASE_13}`,
        `image_job_completed@${CASE_14}`,
        `qr_present@${CASE_14}`,
        `qr_decodes_to_link@${CASE_14}`,
        `image_latency_within_known_good@${CASE_14}`,
      ],
    );
    const englishCopyId = [...fake.copyIds].find(([, brief]) => brief.includes('Northstar'))?.[0];
    assert.ok(englishCopyId);
    assert.equal(fake.imagePosts.length, 2);
    assert.deepEqual(fake.imagePosts.map((post) => post.body), IMAGE_CASES.map((c) => ({ copy_job_id: englishCopyId, template: c.template, format: c.format })));
    for (const post of fake.imagePosts) assert.deepEqual(Object.keys(post.body).sort(), ['copy_job_id', 'format', 'template']);
    assert.deepEqual(leaks(readFileSync(receipt, 'utf8')), []);
    assert.deepEqual(leaks(run.stdout), []);
    assert.deepEqual(leaks(run.stderr), []);
  } finally {
    await fake.close();
  }
});

test('A1 a healthy canary with one image baseline emits six passing image rows', async () => {
  const fake = await startFake();
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir, 30, { [CASE_14]: 600 });
    const run = await runCanary(args);
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const checks = (JSON.parse(readFileSync(receipt, 'utf8')) as Receipt).checks;
    assert.equal(checks.length, 12 + 6);
    assert.equal(checks.every((check) => check.pass), true);
    assert.deepEqual(
      checks.slice(12).map((check) => `${check.id}@${check.brief}`),
      [
        `image_job_completed@${CASE_13}`,
        `template_1_3_rendered@${CASE_13}`,
        `image_job_completed@${CASE_14}`,
        `qr_present@${CASE_14}`,
        `qr_decodes_to_link@${CASE_14}`,
        `image_latency_within_known_good@${CASE_14}`,
      ],
    );
  } finally {
    await fake.close();
  }
});

test('A2: a 429 on the image POST fails image_job_completed with post_status_429, one POST per case, no retry, and prints the rollback commit', async () => {
  const fake = await startFake('clean', { refuse: { status: 429, code: 'too_many_jobs' } });
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, new RegExp(`CANARY_ROLLBACK_COMMIT ${LAST_GOOD}`));
    assert.equal(fake.imagePosts.length, 2);
    const rows = rowsOf(receipt, 'image_job_completed');
    assert.equal(rows.length, 2);
    assert.equal(rows.every((row) => !row.pass && row.detail === 'post_status_429'), true);
  } finally {
    await fake.close();
  }
});

test('A3: a 1.4 result that is JPEG bytes fails qr_decodes_to_link with not_png', async () => {
  const fake = await startFake('clean', { qr: 'jpeg' });
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    const rows = rowsOf(receipt, 'qr_decodes_to_link');
    assert.deepEqual(rows.map((row) => [row.pass, row.detail]), [[false, 'not_png']]);
    assert.deepEqual(leaks(run.stdout), []);
  } finally {
    await fake.close();
  }
});

test('A1b: a 1.4 result with template full-bleed-bottom-band fails with template_mismatch', async () => {
  const fake = await startFake('clean', { qrResultMeta: { template: 'full-bleed-bottom-band' } });
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir, 30, BOTH_SECONDS);
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.doesNotMatch(run.stdout, /CANARY PASS/);
    assert.deepEqual(rowsOf(receipt, 'qr_decodes_to_link').map((row) => [row.pass, row.detail]), [[false, 'template_mismatch']]);
  } finally {
    await fake.close();
  }
});

test('A1c: a 1.4 result with format ig-1x1 fails with template_mismatch even with a valid QR', async () => {
  const fake = await startFake('clean', { qrResultMeta: { format: 'ig-1x1' } });
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.deepEqual(rowsOf(receipt, 'qr_decodes_to_link').map((row) => [row.pass, row.detail]), [[false, 'template_mismatch']]);
  } finally {
    await fake.close();
  }
});

test('A4: a 1.4 QR card that encodes another link fails qr_decodes_to_link', async () => {
  const fake = await startFake('clean', { qr: 'other_link' });
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.deepEqual(rowsOf(receipt, 'qr_decodes_to_link').map((row) => [row.pass, row.detail]), [[false, 'link_mismatch']]);
  } finally {
    await fake.close();
  }
});

test('decoy: the right link outside the QR box and a wrong link in the card fails, though a whole-image read finds the link', async () => {
  assert.ok((await readQr(PNG_QR_DECOY)).includes(JOIN_LINK), 'the decoy must hold the link somewhere in the image');
  const fake = await startFake('clean', { qr: 'decoy' });
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.deepEqual(rowsOf(receipt, 'qr_decodes_to_link').map((row) => [row.pass, row.detail]), [[false, 'link_mismatch']]);
  } finally {
    await fake.close();
  }
});

test('A5: a 400 join_link_required on the 1.4 POST gives qr_present the detail join_link_required', async () => {
  const fake = await startFake('clean', { refuseQrTemplate: 'join_link_required' });
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.deepEqual(rowsOf(receipt, 'qr_present').map((row) => [row.pass, row.detail]), [[false, 'join_link_required']]);
    assert.deepEqual(rowsOf(receipt, 'image_job_completed').map((row) => [row.pass, row.detail]), [[true, undefined], [false, 'post_status_400']]);
  } finally {
    await fake.close();
  }
});

test('A6: gaps that hold only the logo, with a valid QR, pass qr_present', async () => {
  const fake = await startFake('clean', { gaps: ['logo'] });
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    assert.deepEqual(rowsOf(receipt, 'qr_present').map((row) => row.pass), [true]);
  } finally {
    await fake.close();
  }
});

test('a join_link gap on the 1.4 result fails qr_present', async () => {
  const fake = await startFake('clean', { gaps: ['logo', 'join_link'] });
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.deepEqual(rowsOf(receipt, 'qr_present').map((row) => [row.pass, row.detail]), [[false, 'join_link_gap']]);
  } finally {
    await fake.close();
  }
});

test('a profile without join_link fails qr_decodes_to_link with no_expected_link', async () => {
  const fake = await startFake();
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const profilePath = args[args.indexOf('--profile') + 1] as string;
    writeFileSync(profilePath, `${JSON.stringify({ name: 'AgentFleet', industry: 'professional-services' })}\n`);
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.deepEqual(rowsOf(receipt, 'qr_decodes_to_link').map((row) => [row.pass, row.detail]), [[false, 'no_expected_link']]);
  } finally {
    await fake.close();
  }
});

test('a failed copy job leaves both image cases not_run with no image POST', async () => {
  const fake = await startFake('failed_job');
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.equal(fake.imagePosts.length, 0);
    assert.deepEqual(rowsOf(receipt, 'image_job_completed').map((row) => [row.pass, row.detail]), [[false, 'not_run'], [false, 'not_run']]);
  } finally {
    await fake.close();
  }
});

test('the fake bearer image route rejects what the real route rejects: unknown keys, a non-UUID id, an unknown template', async () => {
  const fake = await startFake();
  try {
    const copy = await fetch(`${fake.base}/v1/copy-jobs`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ brief: 'x', purpose: 'conversion' }) });
    const copyId = ((await copy.json()) as { job_id: string }).job_id;
    const bodies: unknown[] = [
      { copy_job_id: copyId, template: 'split-panel-join-qr', format: 'ig-4x5', extra_key: '1' },
      { copy_job_id: copyId, comment: 'recompose' },
      { copy_job_id: 'fake-job-1', template: 'split-panel-join-qr' },
      { copy_job_id: copyId, template: '1.4' },
    ];
    for (const body of bodies) {
      const response = await fetch(`${fake.base}/v1/image-jobs`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(response.status, 400, JSON.stringify(body));
    }
    assert.deepEqual(fake.imagePosts.map((post) => post.status), [400, 400, 400, 400]);
  } finally {
    await fake.close();
  }
});

test('N7 oracle: the fake refuses a second image job while one runs, so the canary must run them one after the other', async () => {
  const fake = await startFake();
  try {
    const copy = await fetch(`${fake.base}/v1/copy-jobs`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ brief: 'x', purpose: 'conversion' }) });
    const copyId = ((await copy.json()) as { job_id: string }).job_id;
    const post = (): Promise<Response> =>
      fetch(`${fake.base}/v1/image-jobs`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ copy_job_id: copyId, template: 'split-panel-join-qr', format: 'ig-4x5' }) });
    assert.equal((await post()).status, 202);
    assert.equal((await post()).status, 429);
  } finally {
    await fake.close();
  }
});

function imageRun(template: string, seconds: number): ImageRun {
  return {
    template,
    format: 'ig-4x5',
    seconds,
    view: { status: 'done', result: { png: PNG_QR_GOOD.toString('base64'), template, format: 'ig-4x5', gaps: ['logo'] } },
  };
}

test('A8: image latency over 1.2 times the known-good image seconds fails with the limit', async () => {
  const rows = await evaluateImageRuns([imageRun('full-bleed-mood-gradient', 5), imageRun('split-panel-join-qr', 13)], { [CASE_14]: 10 }, JOIN_LINK);
  const latency = rows.filter((row) => row.id === 'image_latency_within_known_good');
  assert.deepEqual(latency.map((row) => [row.brief, row.pass, row.detail, row.seconds, row.limit_seconds]), [[CASE_14, false, 'latency_over_limit', 13, 12]]);
});

test('A8 end to end: a tiny image_seconds fails the run and prints the rollback commit', async () => {
  const fake = await startFake('clean', { pollDelayMs: 60 });
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir, 30, { ...BOTH_SECONDS, [CASE_14]: 0.001 });
    const run = await runCanary(args);
    assert.equal(run.code, 1, `${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, new RegExp(`CANARY_ROLLBACK_COMMIT ${LAST_GOOD}`));
    assert.deepEqual(rowsOf(receipt, 'image_latency_within_known_good').map((row) => [row.brief, row.pass]), [[CASE_13, true], [CASE_14, false]]);
  } finally {
    await fake.close();
  }
});

test('A9: a known-good file without image_seconds prints a note and writes no image latency rows', async () => {
  const fake = await startFake();
  const dir = fixtureDir();
  try {
    const { args, receipt } = canaryArgs(fake.base, dir);
    const run = await runCanary(args);
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, /CANARY NOTE image latency check skipped: no image_seconds in known-good/);
    assert.deepEqual(rowsOf(receipt, 'image_latency_within_known_good'), []);
  } finally {
    await fake.close();
  }
});

test('A7 and N5: readKnownGood returns only commit and seconds, also when the file holds image_seconds', async () => {
  const dir = fixtureDir();
  const path = writeKnownGood(dir, 130, BOTH_SECONDS);
  assert.deepEqual(await readKnownGood(path), { commit: LAST_GOOD, seconds: 130 });
});

test('readImageSeconds reads the top-level image_seconds, never live_checks', async () => {
  const dir = fixtureDir();
  assert.deepEqual(await readImageSeconds(writeKnownGood(dir, 30, { [CASE_14]: 10.5 })), { [CASE_14]: 10.5 });
  const cookie = join(dir, 'cookie.json');
  writeFileSync(cookie, `${JSON.stringify({ commit: LAST_GOOD, live_checks: [{ id: 'template-1-3', seconds: 165 }, { id: CASE_14, seconds: 9 }] })}\n`);
  assert.equal(await readImageSeconds(cookie), undefined);
});

for (const [label, value] of [
  ['an array', []],
  ['a zero value', { [CASE_14]: 0 }],
  ['a text value', { [CASE_14]: '10' }],
  ['a key without a format', { 'split-panel-join-qr': 10 }],
] as const) {
  test(`readImageSeconds rejects image_seconds that is ${label}`, async () => {
    const path = join(fixtureDir(), 'bad.json');
    writeFileSync(path, `${JSON.stringify({ commit: LAST_GOOD, seconds: 30, image_seconds: value })}\n`);
    await assert.rejects(readImageSeconds(path), /image_seconds/);
  });
}

for (const [label, value, code] of [
  ['below the provider timeout', '240000', 2],
  ['above the range', '600001', 2],
  ['in range', '241000', 0],
] as const) {
  test(`--image-timeout-ms ${label}`, async () => {
    const fake = await startFake();
    const dir = fixtureDir();
    try {
      const { args } = canaryArgs(fake.base, dir);
      const run = await runCanary([...args, '--image-timeout-ms', value]);
      assert.equal(run.code, code, `${run.stdout}\n${run.stderr}`);
    } finally {
      await fake.close();
    }
  });
}
