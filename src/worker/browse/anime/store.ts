/**
 * Caching and politeness for the anime services (AniList ~90 req/min, Jikan 3/s and 60/min,
 * Kitsu), all reached from Cloudflare's shared egress addresses:
 * - staleCached: a KV entry is fresh for `freshS`, then served stale while one background
 *   refresh runs; it is kept for `keepS`, so a failing or rate-limited service still has an
 *   answer. Concurrent misses in one isolate share one remote call.
 * - animeJson: no retries, and a host that answered 429 / 5xx or timed out is left alone for
 *   its Retry-After (at least COOLDOWN_MS) by this isolate.
 */
import { fetchJson, HttpError, type HttpOptions } from "../../lib/http.ts";
import type { BrowseCtx } from "../types.ts";

export const ANIME_KV_PREFIX = "browse:anime:v1:";
/** how long a host that failed (429, 5xx, timeout, unreachable) is skipped */
export const COOLDOWN_MS = 60_000;
/** timeout of one anime service call (a row may ask three services within the 8 s budget) */
export const ANIME_TIMEOUT_MS = 2500;

export type StoreCtx = Pick<BrowseCtx, "kv" | "now" | "background">;
type FetchCtx = Pick<BrowseCtx, "fetch" | "signal" | "now">;

/** What KV holds under ANIME_KV_PREFIX: a remote answer and when it was fetched. */
export interface StoredEntry<T> {
  at: number;
  v: T;
}
type Entry<T> = StoredEntry<T>;

const inflight = new Map<string, Promise<unknown>>();
const cooldown = new Map<string, number>();

/** Test hook: forget coalesced calls and cooldowns. */
export function resetAnimeStore(): void {
  inflight.clear();
  cooldown.clear();
}

function coalesce<T>(key: string, load: () => Promise<T>): Promise<T> {
  const running = inflight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const p = load().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function readEntry<T>(kv: KVNamespace, key: string): Promise<Entry<T> | null> {
  try {
    const e = await kv.get<Entry<T>>(ANIME_KV_PREFIX + key, "json");
    return e && typeof e.at === "number" ? e : null;
  } catch {
    return null;
  }
}

async function writeEntry<T>(kv: KVNamespace, key: string, e: Entry<T>, keepS: number) {
  try {
    await kv.put(ANIME_KV_PREFIX + key, JSON.stringify(e), {
      expirationTtl: Math.max(60, Math.round(keepS)),
    });
  } catch {
    // best-effort
  }
}

export interface StaleOptions<T> {
  freshS: number;
  keepS: number;
  /** a result worth storing (default: anything); others never replace a stored answer */
  keep?: (v: T) => boolean;
}

/**
 * The cached value of `key`: fresh → as is; stale → as is, refreshed in the background;
 * missing → loaded now. A load that fails (or isn't worth keeping) falls back to the stored
 * value; with none, a failure throws.
 */
export async function staleCached<T>(
  ctx: StoreCtx,
  key: string,
  opts: StaleOptions<T>,
  load: () => Promise<T>,
): Promise<T> {
  const keep = opts.keep ?? (() => true);
  const entry = await readEntry<T>(ctx.kv, key);
  const refresh = () =>
    coalesce(key, async () => {
      const v = await load();
      if (keep(v)) await writeEntry(ctx.kv, key, { at: ctx.now, v }, opts.keepS);
      return v;
    });
  if (entry) {
    if (ctx.now - entry.at < opts.freshS * 1000) return entry.v;
    ctx.background(() => refresh().catch(() => undefined));
    return entry.v;
  }
  return refresh();
}

/** 429, 5xx, timeouts and network failures: the service is overloaded or unreachable. */
function restsHost(err: HttpError): boolean {
  if (err.kind === "timeout" || err.kind === "network") return true;
  return err.status === 429 || (err.status !== null && err.status >= 500);
}

/** GET/POST JSON from an anime service (no retries; an overloaded host rests a while). */
export async function animeJson<T>(
  ctx: FetchCtx,
  url: string,
  label: string,
  init: Pick<HttpOptions, "method" | "headers" | "body" | "secrets"> = {},
): Promise<T> {
  const host = new URL(url).host;
  const until = cooldown.get(host) ?? 0;
  if (until > ctx.now) throw new Error(`${label}: resting after a failure`);
  try {
    // no retries: the next service in a row's list (and the stored page) answers instead
    return await fetchJson<T>(url, {
      ...init,
      fetch: ctx.fetch,
      signal: ctx.signal,
      timeoutMs: ANIME_TIMEOUT_MS,
      retries: 0,
      label,
    });
  } catch (err) {
    if (err instanceof HttpError && restsHost(err)) {
      cooldown.set(host, ctx.now + Math.max(err.retryAfterMs ?? 0, COOLDOWN_MS));
    }
    throw err;
  }
}
