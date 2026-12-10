/**
 * Provider health checks: each Probe makes one small live request (TVDB: login + one call;
 * configured sources: one sample search) and checks the answer. The runner times every check
 * out, runs a few at once, caps the run's outbound requests, and turns each outcome into a
 * verdict. Nothing is cached or written; error texts are built here, never copied from a
 * response or an exception, so no key, token or URL can leak into the report.
 */
import type { ProviderCheck, ProviderGroup, ProviderVerdict } from "@shared/diagnostics.ts";
import { HttpError, MAX_OUTBOUND_CONNECTIONS, settledWithLimit } from "../lib/http.ts";

/** per-check time limit */
export const PROBE_TIMEOUT_MS = 5_000;
/**
 * Most outbound requests one run makes: below the Workers Free plan's 50 subrequests per
 * request, so the check works on any plan (paid plans allow far more).
 */
export const MAX_DIAGNOSTIC_SUBREQUESTS = 45;
/** most requests one check may make (a configured source's sample search can make a few) */
export const MAX_PROBE_REQUESTS = 4;

/** the answer came, but it is not what the provider normally sends */
export class BadData extends Error {
  override readonly name = "BadData";
}

/** passes when `got` names the expected title */
export function expectTitle(got: unknown, want: string): string {
  if (typeof got === "string" && got.toLowerCase().includes(want.toLowerCase())) {
    return `found ${want}`;
  }
  throw new BadData(`expected ${want}, got ${typeof got === "string" ? "another title" : "none"}`);
}

/** passes when `list` is a non-empty array; `what` names its items */
export function expectMany(list: unknown, what: string): string {
  if (Array.isArray(list) && list.length > 0) return `${list.length} ${what}`;
  throw new BadData(`no ${what}`);
}

/** nothing to check (e.g. no account to check it with) */
export class Skip extends Error {
  override readonly name = "Skip";
}

/** a non-2xx answer */
class StatusError extends Error {
  override readonly name = "StatusError";
  readonly status: number;
  readonly challenge: boolean;
  constructor(status: number, challenge: boolean) {
    super(`HTTP ${status}`);
    this.status = status;
    this.challenge = challenge;
  }
}

class BudgetError extends Error {
  override readonly name = "BudgetError";
}

class TimeoutError extends Error {
  override readonly name = "TimeoutError";
}

export interface ProbeInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface ProbeCtx {
  /** one request; non-2xx throws (a 403 / 429 / challenge becomes "blocked") */
  json<T>(url: string, init?: ProbeInit): Promise<T>;
  text(url: string, init?: ProbeInit): Promise<string>;
  /** raw fetch (counted, recorded, bound to the check's time limit) for code that brings its own */
  fetch: typeof fetch;
  signal: AbortSignal;
}

export interface Probe {
  /** stable id (?only=<name>) */
  name: string;
  label: string;
  group: ProviderGroup;
  usedFor: string;
  /** hosts this check covers (empty for configured sources: their URLs are private) */
  hosts: readonly string[];
  /** null: needs no key; false: key missing (skipped); true: key set */
  key: boolean | null;
  /** returns a short description of what came back; throws BadData / Skip otherwise */
  run(ctx: ProbeCtx): Promise<string>;
}

export interface RunOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxSubrequests?: number;
  concurrency?: number;
  now?: () => number;
}

export interface RunResult {
  checks: ProviderCheck[];
  subrequests: number;
}

/**
 * markers of an anti-bot page itself (not the bot-detection script Cloudflare also adds to
 * ordinary pages, which loads from /cdn-cgi/challenge-platform/)
 */
const CHALLENGE_RE =
  /<title>\s*(?:just a moment|attention required|ddos-guard)|cf_chl_opt|window\._cf_chl/i;
const BLOCKED_STATUSES = new Set([403, 429, 451]);

/** whether a body looks like an anti-bot page rather than the provider's answer */
export function looksLikeChallenge(body: string): boolean {
  return CHALLENGE_RE.test(body.slice(0, 20_000));
}

export async function runProbes(
  probes: readonly Probe[],
  opts: RunOptions = {},
): Promise<RunResult> {
  const doFetch = opts.fetch ?? ((input, init) => fetch(input, init));
  const now = opts.now ?? (() => Date.now());
  const timeoutMs = opts.timeoutMs ?? PROBE_TIMEOUT_MS;
  const budget = { used: 0, max: opts.maxSubrequests ?? MAX_DIAGNOSTIC_SUBREQUESTS };

  const settled = await settledWithLimit(
    probes,
    opts.concurrency ?? MAX_OUTBOUND_CONNECTIONS,
    (probe) => runOne(probe, { doFetch, now, timeoutMs, budget }),
  );
  return {
    subrequests: budget.used,
    checks: settled.map((s, i) =>
      s.status === "fulfilled"
        ? s.value
        : base(probes[i] as Probe, "error", null, 0, "check failed unexpectedly"),
    ),
  };
}

function base(
  p: Probe,
  verdict: ProviderVerdict,
  httpStatus: number | null,
  latencyMs: number,
  detail: string,
): ProviderCheck {
  return {
    name: p.name,
    label: p.label,
    group: p.group,
    usedFor: p.usedFor,
    keyConfigured: p.key,
    verdict,
    httpStatus,
    latencyMs,
    detail,
  };
}

async function runOne(
  probe: Probe,
  env: {
    doFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    now: () => number;
    timeoutMs: number;
    budget: { used: number; max: number };
  },
): Promise<ProviderCheck> {
  if (probe.key === false) return base(probe, "skipped", null, 0, "no key configured");
  const started = env.now();
  const controller = new AbortController();
  const signal = controller.signal;
  let lastStatus: number | null = null;
  let requests = 0;
  let budgetHit = false;

  const counted: typeof fetch = async (input, init) => {
    if (requests >= MAX_PROBE_REQUESTS || env.budget.used >= env.budget.max) {
      budgetHit = true;
      throw new BudgetError("subrequest budget used up");
    }
    requests++;
    env.budget.used++;
    const outer = init?.signal;
    const res = await env.doFetch(input, {
      ...init,
      signal: outer ? AbortSignal.any([outer, signal]) : signal,
    });
    lastStatus = res.status;
    return res;
  };

  async function request(url: string, init: ProbeInit = {}): Promise<string> {
    const res = await counted(url, {
      method: init.method ?? "GET",
      headers: init.headers,
      body: init.body,
    });
    const body = await res.text();
    const challenge = res.headers.get("cf-mitigated") === "challenge" || looksLikeChallenge(body);
    if (res.status < 200 || res.status >= 300) throw new StatusError(res.status, challenge);
    if (challenge) throw new StatusError(res.status, true);
    return body;
  }

  const ctx: ProbeCtx = {
    signal,
    fetch: counted,
    text: (url, init) => request(url, init),
    async json<T>(url: string, init: ProbeInit = {}) {
      const body = await request(url, {
        ...init,
        headers: { accept: "application/json", ...init.headers },
      });
      try {
        return JSON.parse(body) as T;
      } catch {
        throw new BadData("answer is not JSON");
      }
    },
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError("timed out"));
    }, env.timeoutMs);
  });
  const elapsed = () => Math.max(0, env.now() - started);
  try {
    const detail = await Promise.race([probe.run(ctx), deadline]);
    return base(probe, "ok", lastStatus, elapsed(), detail);
  } catch (err) {
    // code with its own error handling (lib/http.ts) reports a refused request as a network error
    const [verdict, detail] = budgetHit
      ? (["skipped", "subrequest budget used up"] as const)
      : classify(err, signal.aborted, env.timeoutMs);
    const status =
      err instanceof StatusError || (err instanceof HttpError && err.status !== null)
        ? err.status
        : lastStatus;
    return base(probe, verdict, status, elapsed(), detail);
  } finally {
    if (timer) clearTimeout(timer);
    controller.abort();
  }
}

function classify(err: unknown, timedOut: boolean, timeoutMs: number): [ProviderVerdict, string] {
  if (err instanceof TimeoutError || (timedOut && !(err instanceof StatusError))) {
    return ["timeout", `no answer within ${timeoutMs / 1000} s`];
  }
  if (err instanceof StatusError) {
    if (err.challenge) return ["blocked", `challenge page (HTTP ${err.status})`];
    if (BLOCKED_STATUSES.has(err.status)) return ["blocked", `refused (HTTP ${err.status})`];
    if (err.status === 401) return ["error", "key rejected (HTTP 401)"];
    return ["error", `HTTP ${err.status}`];
  }
  if (err instanceof HttpError) {
    // from code that uses lib/http.ts (a configured source's own search)
    if (err.kind === "timeout" || err.kind === "aborted") {
      return ["timeout", `no answer within ${timeoutMs / 1000} s`];
    }
    if (err.kind === "parse") return ["bad-data", "answer is not JSON"];
    if (err.status !== null) return classify(new StatusError(err.status, false), false, timeoutMs);
    return ["error", "network error"];
  }
  if (err instanceof BadData) return ["bad-data", err.message];
  if (err instanceof Skip) return ["skipped", err.message];
  if (err instanceof BudgetError) return ["skipped", err.message];
  return ["error", "network error"];
}
