import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { redactError, SubrequestBudget } from "../src/budget.js";
import { parseReceiptLine, type Receipt } from "../src/receipt.js";
import { buildTickDeps, runTick, TICK_ERROR_MAX, type Env } from "../src/worker.js";

const RUNS = "research/morning-podcast/runs";
const CONFIG_PATH = "research/morning-podcast/config.json";
const DATE = "2026-11-28";
const RECORD_PATH = `${RUNS}/${DATE}.jsonl`;
const POOL_PATH = `${RUNS}/${DATE}/pool.json`;
const NOW = new Date("2026-11-27T16:05:00Z"); // 00:05 Taipei, 2026-11-28
const NOW_PICK = new Date("2026-11-27T16:30:00Z"); // 00:30: slot 1 (00:00) is open
const SECRET = `ghs_${"a1B2c3D4".repeat(5)}`;
const RESULTS_PAGE = readFileSync(new URL("../test/fixtures/results-renderer.html", import.meta.url), "utf8");

function b64(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

async function makePem(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = b64(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  return `-----${"BEGIN"} PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g)!.join("\n")}\n-----${"END"} PRIVATE KEY-----\n`;
}

const ENV: Env = {
  STATE_REPO: "fisherivco/allen-state",
  SUMMARY_REPO: "fisherivco/allen-ai-os",
  SUMMARY_ISSUE: "1878",
  GITHUB_APP_ID: "123",
  GITHUB_APP_INSTALLATION_ID: "456",
  GITHUB_APP_PRIVATE_KEY: await makePem(),
  DRY_RUN: "false",
};

function receiptLine(date: string, node: string, output: Record<string, unknown>, status = "done"): string {
  return JSON.stringify({
    v: 1,
    date,
    node,
    key: `${date}/${node}`,
    status,
    attempt: 1,
    input_sha256: null,
    output,
    error: status === "done" ? null : "err",
    at: `${date}T00:00:00.000Z`,
    by: "podcast-night@0.1.0",
  });
}

function configJson(queriesPerTopic: number): string {
  const queries = (slot: number) => Array.from({ length: queriesPerTopic }, (_, i) => `q${slot}-${i}`);
  return JSON.stringify({
    enabled: true,
    mode: "trial",
    slots: ["00:00", "01:00", "02:00"],
    content_at: "03:00",
    topics: [1, 2, 3].map((slot) => ({ slot, name: `topic ${slot}`, queries: queries(slot) })),
    backlog: [
      { video_id: "jVBlkOF8sHk", slot: 1 },
      { video_id: "hWe-j78vNpc", slot: 2 },
      { video_id: "37ROC7uPieE", slot: 3 },
    ],
  });
}

/**
 * The outbound network under the worker: the GitHub App token mint, the
 * contents API (compare-and-set, 401 on an unknown token, 409 on a stale
 * sha, 422 on a create over an existing file), the YouTube results page
 * (optionally behind a redirect) and a 503 from everything else. It counts
 * every call it sees and, like the Workers runtime, throws at the cap. It
 * refuses a redirect it is asked to follow itself: only a counting wrapper
 * may follow one.
 */
class FakeNet {
  calls = 0;
  files = new Map<string, { sha: string; text: string }>();
  mints = 0;
  comments: { body: string }[] = [];
  searchRedirect = false;
  /** After this many calls every issued token stops working once, so the next GitHub call is a 401. */
  expireTokensAfter: number | null = null;
  /** A GET of a path containing this text throws once. */
  failGetOnce: { path: string; error: Error } | null = null;
  private seq = 0;
  private valid = new Set<string>();

  constructor(private readonly capAt = Infinity) {}

  seed(path: string, text: string): void {
    this.files.set(path, { sha: `seed-${this.seq++}`, text });
  }

  receipts(): Receipt[] {
    return (this.files.get(RECORD_PATH)?.text ?? "")
      .split("\n")
      .map((line) => parseReceiptLine(line))
      .filter((r): r is Receipt => r !== null);
  }

  receipt(node: string): Receipt | undefined {
    return this.receipts().filter((r) => r.node === node).at(-1);
  }

  private json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }

  readonly fetch: typeof fetch = async (input, init) => {
    this.calls += 1;
    if (this.calls >= this.capAt) throw new Error(`Too many subrequests (call ${this.calls})`);
    if (this.expireTokensAfter !== null && this.calls > this.expireTokensAfter) {
      this.valid.clear(); // once: the renewed token works
      this.expireTokensAfter = null;
    }
    if (init?.redirect === "follow") throw new Error("the fake never follows a redirect for the caller");
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const auth = headers.get("authorization") ?? "";

    if (url.hostname === "api.github.com" && url.pathname.endsWith("/access_tokens")) {
      const body = JSON.parse(String(init?.body ?? "null")) as { repositories?: unknown[]; permissions?: object } | null;
      const jwt = auth.replace(/^Bearer /, "").split(".");
      if (method !== "POST" || jwt.length !== 3 || !jwt[0].startsWith("eyJ")) return this.json(401, {});
      if (body?.repositories?.length !== 1 || typeof body.permissions !== "object") return this.json(422, {});
      this.mints += 1;
      const token = `ghs_${String(this.mints).padStart(36, "0")}`;
      this.valid.add(token);
      return this.json(201, { token, expires_at: "2099-01-01T00:00:00Z" });
    }

    if (url.hostname === "api.github.com" && url.pathname === `/repos/${ENV.SUMMARY_REPO}/issues/${ENV.SUMMARY_ISSUE}/comments`) {
      if (!this.valid.has(auth.replace(/^Bearer /, ""))) return this.json(401, {});
      if (method === "GET") return this.json(200, this.comments);
      if (method === "POST") {
        const body = JSON.parse(String(init?.body ?? "null")) as { body?: unknown } | null;
        if (typeof body?.body !== "string" || body.body.length === 0) return this.json(422, {});
        this.comments.push({ body: body.body });
        return this.json(201, body);
      }
      return this.json(405, {});
    }

    if (url.hostname === "api.github.com" && url.pathname.includes("/contents/")) {
      if (!this.valid.has(auth.replace(/^Bearer /, ""))) return this.json(401, { message: "Bad credentials" });
      const [, , owner, repo, , ...rest] = url.pathname.split("/");
      if (`${owner}/${repo}` !== ENV.STATE_REPO) return this.json(404, {});
      const path = decodeURIComponent(rest.join("/"));
      if (method === "GET") {
        if (this.failGetOnce !== null && path.includes(this.failGetOnce.path)) {
          const { error } = this.failGetOnce;
          this.failGetOnce = null;
          throw error;
        }
        const file = this.files.get(path);
        if (file !== undefined) {
          return this.json(200, { sha: file.sha, content: Buffer.from(file.text).toString("base64") });
        }
        const prefix = `${path}/`;
        const children = [...this.files.keys()].filter((key) => key.startsWith(prefix));
        if (children.length === 0) return this.json(404, {});
        const names = new Set(children.map((key) => key.slice(prefix.length).split("/")[0]));
        return this.json(
          200,
          [...names].map((name) => ({ name, type: this.files.has(`${prefix}${name}`) ? "file" : "dir" })),
        );
      }
      if (method === "PUT") {
        const body = JSON.parse(String(init?.body ?? "null")) as { message?: string; content?: string; sha?: string } | null;
        if (typeof body?.message !== "string" || typeof body.content !== "string") return this.json(422, {});
        const current = this.files.get(path);
        if (body.sha === undefined ? current !== undefined : current?.sha !== body.sha) {
          return this.json(body.sha === undefined ? 422 : 409, {});
        }
        this.files.set(path, { sha: `sha-${this.seq++}`, text: Buffer.from(body.content, "base64").toString("utf8") });
        return this.json(current === undefined ? 201 : 200, {});
      }
    }

    if (url.hostname === "www.youtube.com" && url.pathname === "/results") {
      if (this.searchRedirect && !url.searchParams.has("hop")) {
        url.searchParams.set("hop", "1");
        return new Response(null, { status: 302, headers: { Location: url.href } });
      }
      return new Response(RESULTS_PAGE, { status: 200 });
    }
    return new Response("unavailable", { status: 503 });
  };
}

function nightsBefore(count: number): string[] {
  const end = Date.parse(`${DATE}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => new Date(end - (i + 1) * 86_400_000).toISOString().slice(0, 10));
}

function world(opts: { oldNights: number; queries: number; capAt?: number; record?: string[] }): FakeNet {
  const net = new FakeNet(opts.capAt);
  net.seed(CONFIG_PATH, configJson(opts.queries));
  const lines = opts.record ?? [receiptLine(DATE, "config", { enabled: true, mode: "trial" })];
  net.seed(RECORD_PATH, lines.join("\n") + "\n");
  nightsBefore(opts.oldNights).forEach((date, i) => {
    net.seed(`${RUNS}/${date}.jsonl`, receiptLine(date, "pick-1", { video_id: `night${String(i).padStart(2, "0")}vid`, backup_id: null }) + "\n");
  });
  return net;
}

/** The production wiring over the fake network. `startCount` pre-spends the budget. */
function tick(net: FakeNet, over: { now?: Date; startCount?: number; patch?: Partial<Parameters<typeof runTick>[0]> } = {}) {
  const deps = buildTickDeps(ENV, over.now ?? NOW, net.fetch);
  if (over.startCount !== undefined) deps.budget!.count = over.startCount;
  return { deps, run: () => runTick({ ...deps, ...over.patch }) };
}

const POOL_DONE = [
  receiptLine(DATE, "config", { enabled: true, mode: "trial" }),
  receiptLine(DATE, "pool", { count: 3, source: "worker" }),
];

describe("silent pool nights (fisheraiagent#328)", () => {
  it("A1: a pool tick makes the same few subrequests over 17 and 365 run files", async () => {
    const counts: number[] = [];
    for (const oldNights of [17, 365]) {
      const net = world({ oldNights, queries: 3 });
      const { deps, run } = tick(net);
      await run();
      expect(net.receipt("pool")?.status).toBe("done");
      expect(deps.budget?.count).toBe(net.calls); // the budget saw every call the network saw
      counts.push(net.calls);
    }
    expect(counts[1]).toBe(counts[0]);
    expect(counts[1]).toBeLessThanOrEqual(40);
  });

  it("A1b: only the recent window of nights is used; an older night's video stays eligible", async () => {
    const net = world({ oldNights: 365, queries: 1 });
    const recent = nightsBefore(1)[0];
    const old = nightsBefore(30)[29];
    net.seed(`${RUNS}/${recent}.jsonl`, receiptLine(recent, "pick-1", { video_id: "jVBlkOF8sHk", backup_id: null }) + "\n");
    net.seed(`${RUNS}/${old}.jsonl`, receiptLine(old, "pick-1", { video_id: "hWe-j78vNpc", backup_id: null }) + "\n");
    await tick(net, {
      patch: {
        search: async () => ({
          ok: true,
          entries: ["jVBlkOF8sHk", "hWe-j78vNpc"].map((id) => ({
            id, title: id, channel: "ch", durationSec: 1200, views: 1000, ageHours: 30, ageText: null, cc: true,
          })),
        }),
      },
    }).run();
    const pool = JSON.parse(net.files.get(POOL_PATH)?.text ?? "{}") as { candidates: { id: string }[] };
    const ids = pool.candidates.map((c) => c.id);
    expect(ids).not.toContain("jVBlkOF8sHk"); // used last night
    expect(ids).toContain("hWe-j78vNpc"); // used 30 nights ago, outside the window
  });

  it("A2: a tick that would pass the cap stops early and appends a failed pool receipt", async () => {
    // 3 x 20 queries = 60 searches: more than 50 subrequests in one tick.
    const net = world({ oldNights: 17, queries: 20, capAt: 50 });
    await expect(tick(net).run()).rejects.toThrow("subrequest_budget");
    expect(net.calls).toBeLessThan(50);
    const pool = net.receipt("pool");
    expect(pool?.status).toBe("failed");
    expect(pool?.error).toBe("subrequest_budget");
    expect(pool?.attempt).toBe(1);
  });

  it("A2b: the cap fake can fail: without the budget the 50th call throws, and a followed redirect is refused", async () => {
    const net = world({ oldNights: 17, queries: 20, capAt: 50 });
    let error: unknown;
    try {
      for (let i = 0; i < 60; i += 1) await net.fetch("https://www.youtube.com/results?search_query=q");
    } catch (e) {
      error = e;
    }
    expect(String(error)).toContain("Too many subrequests");
    expect(net.calls).toBe(50);
    await expect(
      world({ oldNights: 0, queries: 1 }).fetch("https://www.youtube.com/results?q=1", { redirect: "follow" }),
    ).rejects.toThrow("never follows");
  });

  it("A3: an error thrown in a node appends a failed receipt with the redacted first line", async () => {
    const net = world({ oldNights: 3, queries: 2 });
    const boom = new Error(`Authorization: Bearer ${SECRET} rejected\nsecond line stays out`);
    expect(boom.message).toContain(SECRET); // the seed is real, so the check below can fail
    await expect(tick(net, { patch: { search: async () => Promise.reject(boom) } }).run()).rejects.toThrow("rejected");
    const pool = net.receipt("pool");
    expect(pool?.status).toBe("failed");
    expect(pool?.error).toContain("rejected");
    expect(pool?.error).not.toContain(SECRET);
    expect(pool?.error).not.toContain("second line");
    expect((pool?.error ?? "").length).toBeLessThanOrEqual(200);
  });

  it("A3b: a thrown transcript submit appends a failed receipt that names the video", async () => {
    const net = world({
      oldNights: 3,
      queries: 1,
      record: [...POOL_DONE, receiptLine(DATE, "pick-1", { video_id: "jVBlkOF8sHk", backup_id: null })],
    });
    const tool1 = {
      submit: async () => Promise.reject(new Error("socket hang up")),
      poll: async () => ({ kind: "running" as const }),
    };
    await expect(tick(net, { patch: { tool1 } }).run()).rejects.toThrow("socket hang up");
    const transcript = net.receipt("transcript-1");
    expect(transcript?.status).toBe("failed");
    expect(transcript?.output.video_id).toBe("jVBlkOF8sHk");
    expect(transcript?.error).toBe("socket hang up");
  });

  it("budget stop at pool receipt write preserves failure receipt", async () => {
    let stopsAtReceiptWrite = 0;
    for (let start = 0; start <= 45; start += 1) {
      const net = world({ oldNights: 17, queries: 3 });
      let rejected = false;
      try {
        await tick(net, { startCount: start }).run();
      } catch (error) {
        rejected = true;
        expect(String(error)).toContain("subrequest_budget");
      }
      if (!rejected) continue;
      if (net.files.has(POOL_PATH)) {
        stopsAtReceiptWrite += 1;
        const pool = net.receipt("pool");
        expect(pool, `start=${start}`).toBeDefined();
        expect(pool?.status === "done" || (pool?.status === "failed" && pool.error === "subrequest_budget")).toBe(true);
      }
      expect(net.calls).toBeLessThan(50);
    }
    expect(stopsAtReceiptWrite).toBeGreaterThan(0); // the sweep did reach the receipt write
  });

  it("real transport budget counts redirects and token retry", async () => {
    // Every search answers 302 first: each query is two outbound hops.
    const redirected = world({ oldNights: 17, queries: 2 });
    redirected.searchRedirect = true;
    const plain = world({ oldNights: 17, queries: 2 });
    const a = tick(redirected);
    const b = tick(plain);
    await a.run();
    await b.run();
    expect(redirected.calls - plain.calls).toBeGreaterThanOrEqual(6); // one extra hop per search
    expect(a.deps.budget?.count).toBe(redirected.calls); // counted where the hops happen
    expect(redirected.receipt("pool")?.status).toBe("done");

    // A 401 mid-tick costs a token mint and a resend; both are counted.
    const expiring = world({ oldNights: 17, queries: 2 });
    expiring.expireTokensAfter = 10;
    const c = tick(expiring);
    await c.run();
    expect(expiring.mints).toBeGreaterThan(plain.mints);
    expect(c.deps.budget?.count).toBe(expiring.calls);

    // Under the cap with redirects and token expiry at every point: never
    // past 49 calls, and a durable failed pool receipt before the cap.
    for (let expireAt = 8; expireAt <= 48; expireAt += 4) {
      const net = world({ oldNights: 17, queries: 20, capAt: 50 });
      net.searchRedirect = true;
      net.expireTokensAfter = expireAt;
      await expect(tick(net).run(), `expireAt=${expireAt}`).rejects.toThrow("subrequest_budget");
      expect(net.calls).toBeLessThan(50);
      const evidence = net.receipt("pool") ?? net.receipt("tick-error");
      expect(evidence?.status, `expireAt=${expireAt}`).toBe("failed");
      expect(evidence?.error).toBe("subrequest_budget");
    }
  });

  describe("known record failures leave durable evidence and retry", () => {
    it("a config read that throws after the record read leaves a redacted tick-error and the next tick progresses", async () => {
      const net = world({ oldNights: 3, queries: 1 });
      const boom = new Error(`config read failed for ${SECRET}\nsecond line`);
      expect(boom.message).toContain(SECRET);
      net.failGetOnce = { path: "config.json", error: boom };
      await expect(tick(net).run()).rejects.toThrow("config read failed");
      const first = net.receipt("tick-error");
      expect(first?.status).toBe("failed");
      expect(first?.attempt).toBe(1);
      expect(first?.output).toEqual({ source: "worker", reason: "plan" });
      expect(first?.error).toContain("config read failed");
      expect(first?.error).not.toContain(SECRET);
      expect(first?.error).not.toContain("second line");

      await tick(net).run();
      expect(net.receipt("pool")?.status).toBe("done");
      const lines = net.receipts();
      expect(lines.filter((r) => r.node === "pool")).toHaveLength(1);
      expect(lines.filter((r) => r.node === "tick-error")).toHaveLength(1);
    });

    it("a budget stop in a pick, with the pool done, leaves a tick-error that does not stall the night", async () => {
      const labels = new Set<string>();
      for (let start = 0; start <= 45; start += 1) {
        const net = world({ oldNights: 3, queries: 1, record: POOL_DONE });
        net.seed(POOL_PATH, JSON.stringify({ candidates: [] }));
        let rejected = false;
        try {
          await tick(net, { now: NOW_PICK, startCount: start }).run();
        } catch {
          rejected = true;
        }
        if (!rejected) continue;
        const evidence = net.receipt("tick-error");
        if (evidence === undefined) continue; // stopped after the pick receipt, or too early to read the record
        expect(evidence.error).toBe("subrequest_budget");
        labels.add(String(evidence.output.reason));
        // The evidence is not a node the fold reads: the next tick picks as before.
        const before = net.receipts().filter((r) => r.node === "pick-1").length;
        await tick(net, { now: NOW_PICK }).run();
        const picks = net.receipts().filter((r) => r.node === "pick-1");
        expect(picks.length - before).toBeLessThanOrEqual(1);
        expect(picks).toHaveLength(1);
        expect(picks[0].status).toBe("done");
      }
      expect(labels.has("pick-1")).toBe(true);
    });

    it("tick-error is capped, and a dry run writes nothing", async () => {
      const net = world({ oldNights: 1, queries: 1 });
      for (let i = 0; i < TICK_ERROR_MAX + 3; i += 1) {
        net.failGetOnce = { path: "config.json", error: new Error("still down") };
        await expect(tick(net).run()).rejects.toThrow("still down");
      }
      expect(net.receipt("tick-error")?.attempt).toBe(TICK_ERROR_MAX);
      expect(net.receipts().filter((r) => r.node === "tick-error")).toHaveLength(TICK_ERROR_MAX);

      const dry = world({ oldNights: 1, queries: 1 });
      dry.failGetOnce = { path: "config.json", error: new Error("down") };
      const deps = buildTickDeps({ ...ENV, DRY_RUN: "true" }, NOW, dry.fetch);
      await expect(runTick(deps)).rejects.toThrow("down");
      expect(dry.receipt("tick-error")).toBeUndefined();
    });
  });

  it("independent tail boundary: check, deliver, summary leave evidence and retry", async () => {
    const now = new Date("2026-11-28T04:00:00+08:00");
    const record = [...POOL_DONE,
      receiptLine(DATE, "content", { chars: 2600, file_id: "script" }),
      receiptLine(DATE, "voice", { duration_s: 595, audio_file_id: "audio", marks_file_id: "marks" }),
      receiptLine(DATE, "check", {}),
      receiptLine(DATE, "deliver", {}),
    ];
    for (const [index, node] of [[4, "check"], [5, "deliver"], [6, "summary"]] as const) {
      let rejections = 0;
      for (let start = 35; start <= 41; start += 1) {
        const net = world({ oldNights: 0, queries: 1, record: record.slice(0, index) });
        try {
          await tick(net, { now, startCount: start }).run();
        } catch (error) {
          expect(String(error)).toContain("subrequest_budget");
          expect(net.receipt("tick-error")?.error).toBe("subrequest_budget");
          rejections += 1;
        }
        if (node === "summary" && start === 36) {
          expect(net.receipt("summary-claim")?.attempt).toBe(1);
          expect(net.receipt("summary")).toBeUndefined();
          expect(net.comments).toHaveLength(0);
          expect(net.receipt("tick-error")?.output.count).toBe(1);
        }
        await Promise.all([tick(net, { now }).run(), tick(net, { now }).run()]);
        await tick(net, { now }).run();
        expect(net.receipts().filter((r) => r.node === node && r.status === "done"), `${node} start=${start}`).toHaveLength(1);
        expect(net.receipts().filter((r) => r.node === "summary" && r.status === "done"), `${node} start=${start}`).toHaveLength(1);
        expect(net.comments, `${node} start=${start}`).toHaveLength(1);
      }
      expect(rejections).toBeGreaterThan(0);
    }
  });

  it("a budget that is spent counts only what it spends", () => {
    const budget = new SubrequestBudget(10, 3);
    for (let i = 0; i < 7; i += 1) budget.spend();
    expect(() => budget.spend()).toThrow("subrequest_budget");
    expect(budget.tripped).toBe(true);
    budget.openReserve();
    for (let i = 0; i < 3; i += 1) budget.spend();
    expect(() => budget.spend()).toThrow("subrequest_budget");
    expect(budget.count).toBe(10);
  });

  it("redactError masks tokens, keeps one line and caps at 200 chars", () => {
    expect(redactError(new Error(`bad ${SECRET}`))).not.toContain(SECRET);
    expect(redactError(new Error("word ".repeat(100)))).toHaveLength(200);
    expect(redactError("plain\nline two")).toBe("plain");
  });
});
