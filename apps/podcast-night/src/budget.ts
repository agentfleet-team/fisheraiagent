/**
 * Per-invocation subrequest budget (agentfleet-team/fisheraiagent#328).
 * A Worker invocation may make only so many outbound subrequests; the
 * silent pool nights of 2026-12-16..20 were a tick that hit that cap and
 * died with no receipt. The budget counts every outbound call, stops the
 * tick before the cap and keeps a reserve for the failed receipt.
 */

/** The Workers per-invocation subrequest cap (free plan). */
export const SUBREQUEST_CAP = 50;
/** Calls kept back for the failed receipt (one read, one write, one retry pair). */
export const SUBREQUEST_RESERVE = 4;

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

  constructor(
    private readonly cap = SUBREQUEST_CAP,
    private readonly reserve = SUBREQUEST_RESERVE,
  ) {}

  /** Counts one subrequest, or throws when only the reserve is left. */
  spend(): void {
    if (this.count >= this.cap - this.reserve) throw new BudgetExceeded();
    this.count += 1;
  }
}

/** Wraps every method of a port so each call spends one subrequest. */
export function metered<T extends object>(port: T, budget: SubrequestBudget): T {
  return new Proxy(port, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        budget.spend();
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

/** Wraps one fetch-shaped function so each call spends one subrequest. */
export function meteredFn<A extends unknown[], R>(
  fn: (...args: A) => R,
  budget: SubrequestBudget,
): (...args: A) => R {
  return (...args: A) => {
    budget.spend();
    return fn(...args);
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
