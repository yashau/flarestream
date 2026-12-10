/**
 * Small fetch helpers for external integrations (workerd: Web APIs only).
 *
 * - Every request has a timeout (AbortSignal.timeout) and honours a caller signal.
 * - Bounded retries with exponential backoff for 429 / 5xx (and network errors on
 *   idempotent methods). `Retry-After` is respected, but the total time spent waiting
 *   is capped so a slow remote service cannot stall a Stremio request.
 * - `HttpError.message` NEVER contains the URL path/query, headers or response body:
 *   only a caller-chosen label, the method, the host and the status. Several providers
 *   take secrets in the query string (TMDB v3 `api_key`, TorBox `token`, Torznab
 *   `apikey` inside download URLs) or even the path (tracker passkeys), so the URL is
 *   treated as secret as a whole.
 */

export type HttpErrorKind = "status" | "timeout" | "aborted" | "network" | "parse";

export class HttpError extends Error {
  override readonly name = "HttpError";
  readonly kind: HttpErrorKind;
  /** HTTP status for kind "status", else null */
  readonly status: number | null;
  /** milliseconds the remote service asked us to wait (from Retry-After), when known */
  readonly retryAfterMs: number | null;
  /** parsed JSON (or text) error body for provider-specific mapping; never put in messages */
  readonly body: unknown;

  constructor(
    message: string,
    init: {
      kind: HttpErrorKind;
      status?: number | null;
      retryAfterMs?: number | null;
      body?: unknown;
    },
  ) {
    super(message);
    this.kind = init.kind;
    this.status = init.status ?? null;
    this.retryAfterMs = init.retryAfterMs ?? null;
    this.body = init.body;
  }
}

export interface HttpOptions {
  method?: string;
  headers?: HeadersInit;
  body?: BodyInit | null;
  redirect?: "follow" | "manual";
  /** caller cancellation (e.g. the Stremio request's overall deadline) */
  signal?: AbortSignal;
  /** per-attempt timeout, default 10s */
  timeoutMs?: number;
  /** retries after the first attempt, default 2 */
  retries?: number;
  /** base backoff, default 300ms (doubles per attempt, with jitter) */
  retryBaseMs?: number;
  /** cap on the TOTAL time spent sleeping between attempts, default 5s */
  maxRetryWaitMs?: number;
  /** retry 5xx/network errors for non-idempotent methods too (429 is always retried) */
  retryUnsafe?: boolean;
  /** human label used in error messages, e.g. "TMDB" */
  label?: string;
  /** extra strings scrubbed from any message we build (defence in depth) */
  secrets?: string[];
  /** fetch implementation, e.g. a source's pool-limited fetch; default: global fetch */
  fetch?: typeof fetch;
}

/**
 * Most fetches one stream request may have in flight. Workers allow 6 simultaneous
 * connections per invocation (fetch, KV and Cache API calls all count); one is kept free
 * for the request's own bookkeeping. Every fan-out in the pipeline is capped at this.
 */
export const MAX_OUTBOUND_CONNECTIONS = 5;

/** Promise.allSettled over `items` with at most `limit` calls of `fn` running at once. */
export async function settledWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = Array.from({ length: items.length });
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { status: "fulfilled", value: await fn(items[i] as T) };
      } catch (reason) {
        out[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}

const IDEMPOTENT = new Set(["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]);
const RETRY_STATUS = new Set([429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);

export function redactSecrets(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join("***");
  }
  return out;
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid-url";
  }
}

/** Parses Retry-After (delta-seconds or HTTP-date) into ms. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed) * 1000);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, date - now);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function readErrorBody(res: Response): Promise<unknown> {
  try {
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text.slice(0, 500);
    }
  } catch {
    return null;
  }
}

function describe(opts: HttpOptions, method: string, url: string): string {
  return `${opts.label ?? "remote"} ${method} ${safeHost(url)}`;
}

/**
 * fetch with timeout + bounded retries. Resolves with the Response for ANY status when
 * `acceptStatus` says so (default: 2xx and 3xx), otherwise throws HttpError.
 */
export async function fetchWithRetry(
  url: string,
  opts: HttpOptions = {},
  acceptStatus: (status: number) => boolean = (s) => s >= 200 && s < 400,
): Promise<Response> {
  const method = (opts.method ?? "GET").toUpperCase();
  const retries = Math.max(0, opts.retries ?? 2);
  const base = opts.retryBaseMs ?? 300;
  const maxWait = opts.maxRetryWaitMs ?? 5000;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const canRetryUnsafe = opts.retryUnsafe === true || IDEMPOTENT.has(method);
  const what = describe(opts, method, url);
  const scrub = (m: string) => redactSecrets(m, opts.secrets);
  let waited = 0;

  for (let attempt = 0; ; attempt++) {
    if (opts.signal?.aborted) {
      throw new HttpError(scrub(`${what}: aborted`), { kind: "aborted" });
    }
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    let res: Response | null = null;
    let failure: HttpError;
    try {
      res = await (opts.fetch ?? fetch)(url, {
        method,
        headers: opts.headers,
        body: opts.body,
        redirect: opts.redirect,
        signal,
      });
    } catch {
      if (opts.signal?.aborted) throw new HttpError(scrub(`${what}: aborted`), { kind: "aborted" });
      const timedOut = timeout.aborted;
      failure = new HttpError(
        scrub(timedOut ? `${what}: timed out after ${timeoutMs}ms` : `${what}: network error`),
        { kind: timedOut ? "timeout" : "network" },
      );
      if (attempt >= retries || !canRetryUnsafe) throw failure;
      const delay = backoff(base, attempt);
      if (waited + delay > maxWait) throw failure;
      waited += delay;
      await sleepOrAbort(delay, opts.signal, what, scrub);
      continue;
    }

    if (acceptStatus(res.status)) return res;

    const retryAfterMs = parseRetryAfter(res.headers.get("retry-after"));
    const body = await readErrorBody(res);
    failure = new HttpError(scrub(`${what}: HTTP ${res.status}`), {
      kind: "status",
      status: res.status,
      retryAfterMs,
      body,
    });
    const retryable = res.status === 429 || (RETRY_STATUS.has(res.status) && canRetryUnsafe);
    if (!retryable || attempt >= retries) throw failure;
    const delay = retryAfterMs ?? backoff(base, attempt);
    if (waited + delay > maxWait) throw failure;
    waited += delay;
    await sleepOrAbort(delay, opts.signal, what, scrub);
  }
}

function backoff(base: number, attempt: number): number {
  const exp = base * 2 ** attempt;
  return Math.round(exp / 2 + Math.random() * (exp / 2));
}

async function sleepOrAbort(
  ms: number,
  signal: AbortSignal | undefined,
  what: string,
  scrub: (m: string) => string,
): Promise<void> {
  try {
    await sleep(ms, signal);
  } catch {
    throw new HttpError(scrub(`${what}: aborted`), { kind: "aborted" });
  }
}

/** GET/POST returning parsed JSON. Non-2xx → HttpError (with parsed `body`). */
export async function fetchJson<T>(url: string, opts: HttpOptions = {}): Promise<T> {
  const headers = new Headers(opts.headers);
  if (!headers.has("accept")) headers.set("accept", "application/json");
  const res = await fetchWithRetry(url, { ...opts, headers }, (s) => s >= 200 && s < 300);
  const method = (opts.method ?? "GET").toUpperCase();
  if (res.status === 204) return null as T;
  const text = await readBody(res, opts, method, url);
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(
      redactSecrets(`${describe(opts, method, url)}: invalid JSON response`, opts.secrets),
      { kind: "parse", status: res.status },
    );
  }
}

/** Like fetchJson but returns the body as text. */
export async function fetchText(url: string, opts: HttpOptions = {}): Promise<string> {
  const res = await fetchWithRetry(url, opts, (s) => s >= 200 && s < 300);
  return readBody(res, opts, (opts.method ?? "GET").toUpperCase(), url);
}

/**
 * Reads a successful response's body. The per-attempt timeout (and the caller's signal)
 * still covers the body, and a large body can be cut off or time out mid-read: that
 * rejects with a DOMException / TypeError, which becomes an HttpError here so callers see
 * "timed out" instead of an unclassified error.
 */
async function readBody(
  res: Response,
  opts: HttpOptions,
  method: string,
  url: string,
): Promise<string> {
  try {
    return await res.text();
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    const kind: HttpErrorKind = opts.signal?.aborted
      ? "aborted"
      : name === "TimeoutError"
        ? "timeout"
        : name === "AbortError"
          ? "aborted"
          : "network";
    const what =
      kind === "timeout"
        ? "timed out reading the response"
        : kind === "aborted"
          ? "aborted"
          : "connection lost reading the response";
    throw new HttpError(redactSecrets(`${describe(opts, method, url)}: ${what}`, opts.secrets), {
      kind,
      status: res.status,
    });
  }
}

export function isHttpError(err: unknown): err is HttpError {
  return err instanceof HttpError;
}
