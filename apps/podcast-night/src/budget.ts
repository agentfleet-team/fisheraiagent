/**
 * Per-invocation subrequest budget (agentfleet-team/fisheraiagent#328).
 * A Worker invocation may make only so many outbound subrequests; the
 * silent pool nights of 2026-12-16..20 were a tick that hit that cap and
 * died with no receipt. The budget counts every outbound call, stops the
 * tick before the cap and keeps a reserve for the failed receipt.
 */

/** The Workers per-invocation subrequest cap (free plan). */
export const SUBREQUEST_CAP = 50;
/**
 * Calls kept back for the failure receipt: a token mint, a record read, a
 * 401 renew and resend for each of the read and the write (8 at most).
 */
export const SUBREQUEST_RESERVE = 8;
/** Redirect hops one logical request may follow; each hop is a subrequest. */
const MAX_HOPS = 5;

export const BUDGET_ERROR = "subrequest_budget";
const ERROR_MAX = 200;

export class BudgetExceeded extends Error {
  constructor() {
    super(BUDGET_ERROR);
    this.name = "BudgetExceeded";
  }
}

export class SubrequestBudget {
  count = 0;
  /** True once a call was refused; ports that swallow fetch errors cannot hide it. */
  tripped = false;
  private reserveOpen = false;

  constructor(
    private readonly cap = SUBREQUEST_CAP,
    private readonly reserve = SUBREQUEST_RESERVE,
  ) {}

  /** Counts one subrequest, or throws when only the reserve is left. */
  spend(): void {
    const limit = this.reserveOpen ? this.cap : this.cap - this.reserve;
    if (this.count >= limit) {
      this.tripped = true;
      throw new BudgetExceeded();
    }
    this.count += 1;
  }

  /** Lets the failure receipt spend the reserve. */
  openReserve(): void {
    this.reserveOpen = true;
  }
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function urlOf(input: string | URL | Request): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

/**
 * Wraps a fetch so each outbound hop spends one subrequest: a redirect is
 * followed here, one counted hop at a time, and a 401 resend or a token
 * mint is a call of its own. The Workers runtime bills these hops.
 */
export function budgetedFetch(inner: typeof fetch, budget: SubrequestBudget): typeof fetch {
  return async (input, init) => {
    const follow = (init?.redirect ?? "follow") === "follow";
    let url = urlOf(input);
    let current: RequestInit = { ...init, redirect: follow ? "manual" : init?.redirect };
    for (let hop = 0; ; hop += 1) {
      budget.spend();
      const res = await inner(url, current);
      const location = res.headers.get("location");
      if (!follow || location === null || !REDIRECT_STATUSES.has(res.status) || hop >= MAX_HOPS) {
        return res;
      }
      const next = new URL(location, url);
      const headers = new Headers(current.headers);
      if (next.origin !== new URL(url).origin) {
        headers.delete("authorization");
        headers.delete("cookie");
      }
      const method = (current.method ?? "GET").toUpperCase();
      const toGet = res.status === 303 ? method !== "HEAD" : (res.status === 301 || res.status === 302) && method === "POST";
      if (toGet) {
        headers.delete("content-type");
        const { body: _body, ...rest } = current;
        current = { ...rest, method: "GET", headers };
      } else {
        current = { ...current, headers };
      }
      url = next.href;
    }
  };
}

const REDACTIONS: readonly RegExp[] = [
  /-----BEGIN[\s\S]*/g,
  /\bBearer\s+\S+/gi,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g,
  /\b(?:gh[pousr]_|github_pat_)\w+/g,
  /\b[A-Za-z0-9_]{32,}\b/g,
];

/** The first error line, secrets and long opaque strings masked, at most 200 chars. */
export function redactError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  let line = raw.split("\n").find((l) => l.trim() !== "")?.trim() ?? "error";
  for (const pattern of REDACTIONS) line = line.replace(pattern, "[redacted]");
  return line.slice(0, ERROR_MAX);
}
