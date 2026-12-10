/**
 * Fetching from public torrent sites (no account) politely: a descriptive User-Agent, no
 * retries when the site refuses us (429 rate limit / 403 block, common for datacenter IPs
 * such as a Worker's), and a short cooldown kept in the source cache so later searches skip
 * the site instead of hammering it. Errors carry the label, host and status only.
 */
import type { SourceCache } from "../core/types.ts";
import { fetchWithRetry, HttpError, parseRetryAfter } from "../lib/http.ts";

/** sent to public sites so they can tell what is asking (no contact details) */
export const PUBLIC_SITE_USER_AGENT = "FlareStream/1.0 (private media-center addon)";
/** cooldown after a refusal without Retry-After (s) */
export const PUBLIC_SITE_COOLDOWN_S = 5 * 60;
/** Retry-After values are clamped to this range (s); KV needs at least 60 */
export const PUBLIC_SITE_COOLDOWN_MIN_S = 60;
export const PUBLIC_SITE_COOLDOWN_MAX_S = 60 * 60;

const REFUSED = new Set([403, 429]);

export interface PublicFetchOptions {
  fetch: typeof fetch;
  cache: SourceCache;
  signal: AbortSignal;
  timeoutMs: number;
  /** source name for messages */
  label: string;
  accept?: string;
  now: () => number;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid-url";
  }
}

const cooldownKey = (host: string) => `pubsite:cooldown:v1:${host}`;

function refusedMessage(label: string, host: string, status: number, seconds: number): string {
  const why = status === 429 ? "rate limited" : "blocked";
  return `${label} GET ${host}: HTTP ${status} (${why}); skipped for ${Math.ceil(seconds / 60)} min`;
}

/**
 * GET a public site's page as text. While a cooldown from an earlier refusal is active the
 * site is not contacted; a new 429/403 starts one (Retry-After, clamped) and throws.
 * Other failures (5xx, network, timeout) follow the usual single retry.
 */
export async function fetchPublicText(url: string, opts: PublicFetchOptions): Promise<string> {
  const host = hostOf(url);
  const until = await opts.cache.get<{ until: number; status: number }>(cooldownKey(host));
  if (until && until.until > opts.now()) {
    const left = (until.until - opts.now()) / 1000;
    throw new HttpError(refusedMessage(opts.label, host, until.status, left), {
      kind: "status",
      status: until.status,
    });
  }
  const res = await fetchWithRetry(
    url,
    {
      fetch: opts.fetch,
      signal: opts.signal,
      timeoutMs: opts.timeoutMs,
      retries: 1,
      label: opts.label,
      headers: { "user-agent": PUBLIC_SITE_USER_AGENT, accept: opts.accept ?? "*/*" },
    },
    (s) => (s >= 200 && s < 300) || REFUSED.has(s),
  );
  if (REFUSED.has(res.status)) {
    await res.body?.cancel();
    const asked = parseRetryAfter(res.headers.get("retry-after"), opts.now());
    const seconds = Math.min(
      PUBLIC_SITE_COOLDOWN_MAX_S,
      Math.max(PUBLIC_SITE_COOLDOWN_MIN_S, asked !== null ? asked / 1000 : PUBLIC_SITE_COOLDOWN_S),
    );
    await opts.cache.put(
      cooldownKey(host),
      { until: opts.now() + seconds * 1000, status: res.status },
      Math.ceil(seconds),
    );
    throw new HttpError(refusedMessage(opts.label, host, res.status, seconds), {
      kind: "status",
      status: res.status,
      retryAfterMs: seconds * 1000,
    });
  }
  return res.text();
}

/** Like fetchPublicText, parsed as JSON (an unreadable body is a readable error). */
export async function fetchPublicJson<T>(url: string, opts: PublicFetchOptions): Promise<T> {
  const text = await fetchPublicText(url, { ...opts, accept: opts.accept ?? "application/json" });
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(`${opts.label} GET ${hostOf(url)}: invalid JSON response`, {
      kind: "parse",
    });
  }
}
