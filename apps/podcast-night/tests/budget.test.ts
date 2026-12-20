import { describe, expect, it } from "vitest";
import { redactError } from "../src/budget.js";
import type { GhStore } from "../src/github.js";
import { parseReceiptLine, type Receipt } from "../src/receipt.js";
import type { PageFetch } from "../src/selection/search.js";
import type { Tool1 } from "../src/tool1.js";
import { runTick } from "../src/worker.js";
import { unusedTail } from "./unused-tools.js";

const RUNS = "research/morning-podcast/runs";
const CONFIG_PATH = "research/morning-podcast/config.json";
const DATE = "2026-11-28";
const RECORD_PATH = `${RUNS}/${DATE}.jsonl`;
const NOW = new Date("2026-11-27T16:05:00Z"); // 00:05 Taipei, 2026-11-28
const SECRET = `ghs_${"a1B2c3D4".repeat(5)}`;

const ENV = {
  STATE_REPO: "fisherivco/allen-state",
  SUMMARY_REPO: "fisherivco/allen-ai-os",
  SUMMARY_ISSUE: "1878",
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

/** A store that counts every call and, like the real API, refuses a stale or create-over-existing write. */
class CountingWorld {
  calls = 0;
  files = new Map<string, { sha: string; text: string }>();
  private seq = 0;

  constructor(private readonly capAt = Infinity) {}

  /** One outbound subrequest; the cap throws like the Workers runtime does. */
  hit(): void {
    this.calls += 1;
    if (this.calls >= this.capAt) throw new Error(`Too many subrequests (call ${this.calls})`);
  }

  seed(path: string, text: string): void {
    this.files.set(path, { sha: `seed-${this.seq++}`, text });
  }

  readonly store: GhStore = {
    readFile: async (path) => {
      this.hit();
      const file = this.files.get(path);
      return file === undefined ? null : { ...file };
    },
    writeFile: async (path, text, sha) => {
      this.hit();
      const current = this.files.get(path);
      if (sha === null ? current !== undefined : current?.sha !== sha) return "conflict";
      this.files.set(path, { sha: `sha-${this.seq++}`, text });
      return "ok";
    },
    listDir: async (path) => {
      this.hit();
      const prefix = `${path}/`;
      return [...this.files.keys()]
        .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes("/"))
        .map((key) => key.slice(prefix.length));
    },
  };

  /** One in-band video per query, so no topic needs the month second search. */
  readonly search: PageFetch = async (query) => {
    this.hit();
    const id = `s${query.replace(/\W/g, "").padEnd(10, "0")}`.slice(0, 11);
    return {
      ok: true,
      entries: [{ id, title: id, channel: "ch", durationSec: 1200, views: 1000, ageHours: 30, ageText: null, cc: true }],
    };
  };

  readonly tool1: Tool1 = {
    submit: async () => {
      this.hit();
      return { kind: "retry" };
    },
    poll: async () => {
      this.hit();
      return { kind: "running" };
    },
  };

  receipts(): Receipt[] {
    return (this.files.get(RECORD_PATH)?.text ?? "")
      .split("\n")
      .map((line) => parseReceiptLine(line))
      .filter((r): r is Receipt => r !== null);
  }
}

function nightsBefore(count: number): string[] {
  const end = Date.parse(`${DATE}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => new Date(end - (i + 1) * 86_400_000).toISOString().slice(0, 10));
}

function world(opts: { oldNights: number; queries: number; capAt?: number }): CountingWorld {
  const w = new CountingWorld(opts.capAt);
  w.seed(CONFIG_PATH, configJson(opts.queries));
  w.seed(RECORD_PATH, receiptLine(DATE, "config", { enabled: true, mode: "trial" }) + "\n");
  nightsBefore(opts.oldNights).forEach((date, i) => {
    w.seed(`${RUNS}/${date}.jsonl`, receiptLine(date, "pick-1", { video_id: `night${String(i).padStart(2, "0")}vid`, backup_id: null }) + "\n");
  });
  return w;
}

function tick(w: CountingWorld, over: Partial<Parameters<typeof runTick>[0]> = {}) {
  return runTick({
    store: w.store,
    tool1: w.tool1,
    ...unusedTail,
    env: ENV,
    now: NOW,
    dryRun: false,
    search: w.search,
    ...over,
  });
}

describe("silent pool nights (fisheraiagent#328)", () => {
  it("A1: a pool tick makes the same few subrequests over 17 and 365 run files", async () => {
    const counts: number[] = [];
    for (const oldNights of [17, 365]) {
      const w = world({ oldNights, queries: 3 });
      const outcome = await tick(w);
      expect(outcome.appended.map((r) => r.node)).toContain("pool");
      expect(w.receipts().find((r) => r.node === "pool")?.status).toBe("done");
      counts.push(w.calls);
    }
    expect(counts[1]).toBe(counts[0]);
    expect(counts[1]).toBeLessThanOrEqual(40);
  });

  it("A1b: only the recent window of nights is used; an older night's video stays eligible", async () => {
    const w = world({ oldNights: 365, queries: 1 });
    const recent = nightsBefore(1)[0];
    const old = nightsBefore(30)[29];
    w.seed(`${RUNS}/${recent}.jsonl`, receiptLine(recent, "pick-1", { video_id: "jVBlkOF8sHk", backup_id: null }) + "\n");
    w.seed(`${RUNS}/${old}.jsonl`, receiptLine(old, "pick-1", { video_id: "hWe-j78vNpc", backup_id: null }) + "\n");
    await tick(w);
    const pool = JSON.parse(w.files.get(`${RUNS}/${DATE}/pool.json`)?.text ?? "{}") as { candidates: { id: string }[] };
    const ids = pool.candidates.map((c) => c.id);
    expect(ids).not.toContain("jVBlkOF8sHk"); // used last night
    expect(ids).toContain("hWe-j78vNpc"); // used 30 nights ago, outside the window
  });

  it("A2: a tick that would pass the cap stops early and appends a failed pool receipt", async () => {
    // 3 x 20 queries = 60 searches: more than 50 subrequests in one tick.
    const w = world({ oldNights: 17, queries: 20, capAt: 50 });
    await expect(tick(w)).rejects.toThrow("subrequest_budget");
    expect(w.calls).toBeLessThan(50);
    const pool = w.receipts().find((r) => r.node === "pool");
    expect(pool?.status).toBe("failed");
    expect(pool?.error).toBe("subrequest_budget");
    expect(pool?.attempt).toBe(1);
  });

  it("A2b: the cap fake can fail: without the budget the 50th call throws", async () => {
    const w = world({ oldNights: 17, queries: 20, capAt: 50 });
    let error: unknown;
    try {
      for (let i = 0; i < 60; i += 1) await w.search("q", "week");
    } catch (e) {
      error = e;
    }
    expect(String(error)).toContain("Too many subrequests");
    expect(w.calls).toBe(50);
  });

  it("A3: an error thrown in a node appends a failed receipt with the redacted first line", async () => {
    const w = world({ oldNights: 3, queries: 2 });
    const boom = new Error(`Authorization: Bearer ${SECRET} rejected\nsecond line stays out`);
    expect(boom.message).toContain(SECRET); // the seed is real, so the check below can fail
    await expect(tick(w, { search: async () => Promise.reject(boom) })).rejects.toThrow("rejected");
    const pool = w.receipts().find((r) => r.node === "pool");
    expect(pool?.status).toBe("failed");
    expect(pool?.error).toContain("rejected");
    expect(pool?.error).not.toContain(SECRET);
    expect(pool?.error).not.toContain("second line");
    expect((pool?.error ?? "").length).toBeLessThanOrEqual(200);
  });

  it("A3b: a thrown transcript submit appends a failed receipt that names the video", async () => {
    const w = world({ oldNights: 3, queries: 1 });
    w.seed(
      RECORD_PATH,
      [
        receiptLine(DATE, "config", { enabled: true, mode: "trial" }),
        receiptLine(DATE, "pool", { count: 3, source: "worker" }),
        receiptLine(DATE, "pick-1", { video_id: "jVBlkOF8sHk", backup_id: null }),
      ].join("\n") + "\n",
    );
    const tool1: Tool1 = {
      submit: async () => Promise.reject(new Error("socket hang up")),
      poll: async () => ({ kind: "running" }),
    };
    await expect(tick(w, { tool1 })).rejects.toThrow("socket hang up");
    const transcript = w.receipts().find((r) => r.node === "transcript-1");
    expect(transcript?.status).toBe("failed");
    expect(transcript?.output.video_id).toBe("jVBlkOF8sHk");
    expect(transcript?.error).toBe("socket hang up");
  });

  it("redactError masks tokens, keeps one line and caps at 200 chars", () => {
    expect(redactError(new Error(`bad ${SECRET}`))).not.toContain(SECRET);
    expect(redactError(new Error("word ".repeat(100)))).toHaveLength(200);
    expect(redactError("plain\nline two")).toBe("plain");
  });
});
