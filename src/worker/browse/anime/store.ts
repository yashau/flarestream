/**
 * Caching and politeness for the anime services (Kitsu, and MyAnimeList's API with its
 * client id), all reached from Cloudflare's shared egress addresses:
 * - staleCached: a KV entry is fresh for `freshS` (or what `freshFor` says of the value), then
 *   served stale while one background refresh runs; it is kept for `keepS`, so a failing or
 *   rate-limited service still has an answer. Concurrent misses in one isolate share one call.
 * - animeJson: no retries, and a host that answered 403 / 429 / 5xx or timed out is left alone for
 *   its Retry-After (at least COOLDOWN_MS) by this isolate; with `shareDown`, by every isolate
 *   (a KV marker), so a down service costs one timeout, not one per isolate.
 */
import { UNVERSIONED } from "../../lib/env.ts";
import { fetchJson, HttpError, type HttpOptions } from "../../lib/http.ts";
import type { BrowseCtx } from "../types.ts";

export const ANIME_KV_PREFIX = "browse:anime:v5:";

/**
 * The deployed Worker version (lib/env.ts deployVersion), for the keys of what our code decides
 * (finished catalog pages, aired counts). Every key here is per deploy anyway (lib/deploy-cache.ts
 * scopes the KV namespace), except the down markers (DOWN_KEY), which are kept across deploys.
 */
export const codeVersion = (ctx: Pick<BrowseCtx, "deployVersion">): string =>
  ctx.deployVersion || UNVERSIONED;
/** how long a host that failed (429, 5xx, timeout, unreachable) is skipped */
export const COOLDOWN_MS = 60_000;
/** timeout of one anime service call (a row may ask three services within the 8 s budget) */
export const ANIME_TIMEOUT_MS = 2500;
/** key of a host marked down (under ANIME_KV_PREFIX): state that survives a deploy (lib/deploy-cache.ts) */
export const DOWN_KEY = "down:";

export type StoreCtx = Pick<BrowseCtx, "kv" | "now" | "background">;
type FetchCtx = Pick<BrowseCtx, "fetch" | "signal" | "now">;

/** What KV holds under ANIME_KV_PREFIX: a remote answer, when it was fetched, how long it is fresh. */
export interface StoredEntry<T> {
  at: number;
  /** seconds the answer is fresh */
  fresh: number;
  v: T;
}

/** A host marked down for every isolate (KV, under ANIME_KV_PREFIX + "down:<host>"). */
export interface DownMarker {
  until: number;
}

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

async function readJson<T>(kv: KVNamespace, key: string): Promise<T | null> {
  try {
    return await kv.get<T>(ANIME_KV_PREFIX + key, "json");
  } catch {
    return null;
  }
}

async function writeJson(kv: KVNamespace, key: string, value: unknown, ttlS: number) {
  try {
    await kv.put(ANIME_KV_PREFIX + key, JSON.stringify(value), {
      expirationTtl: Math.max(60, Math.ceil(ttlS)),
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
  /** seconds this result is fresh, when it differs from freshS (e.g. an incomplete page) */
  freshFor?: (v: T) => number;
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
  const entry = await readJson<StoredEntry<T>>(ctx.kv, key);
  const refresh = () =>
    coalesce(key, async () => {
      const v = await load();
      if (keep(v)) {
        const fresh = opts.freshFor?.(v) ?? opts.freshS;
        const stored: StoredEntry<T> = { at: ctx.now, fresh, v };
        await writeJson(ctx.kv, key, stored, opts.keepS);
      }
      return v;
    });
  if (entry && typeof entry.at === "number") {
    if (ctx.now - entry.at < (entry.fresh ?? opts.freshS) * 1000) return entry.v;
    ctx.background(() => refresh().catch(() => undefined));
    return entry.v;
  }
  return refresh();
}

/** 403, 429, 5xx, timeouts and network failures: the service refuses us, is overloaded or down. */
function restsHost(err: HttpError): boolean {
  if (err.kind === "timeout" || err.kind === "network") return true;
  // 403: a service that blocks an address (as AniList does Cloudflare's) answers so
  return err.status === 403 || err.status === 429 || (err.status !== null && err.status >= 500);
}

export interface AnimeJsonInit extends Pick<
  HttpOptions,
  "method" | "headers" | "body" | "secrets"
> {
  /** share "this host is down" with every isolate through this KV */
  shareDown?: KVNamespace;
}

/**
 * GET/POST JSON from an anime service. No retries: the next service in a row's list (and the
 * stored page) answers instead, at once while the host is marked down.
 */
export async function animeJson<T>(
  ctx: FetchCtx,
  url: string,
  label: string,
  init: AnimeJsonInit = {},
): Promise<T> {
  const { shareDown, ...http } = init;
  const host = new URL(url).host;
  const resting = () => new Error(`${label}: resting after a failure`);
  if ((cooldown.get(host) ?? 0) > ctx.now) throw resting();
  if (shareDown) {
    const marker = await readJson<DownMarker>(shareDown, DOWN_KEY + host);
    if (marker && marker.until > ctx.now) {
      cooldown.set(host, marker.until);
      throw resting();
    }
  }
  try {
    return await fetchJson<T>(url, {
      ...http,
      fetch: ctx.fetch,
      signal: ctx.signal,
      timeoutMs: ANIME_TIMEOUT_MS,
      retries: 0,
      label,
    });
  } catch (err) {
    if (err instanceof HttpError && restsHost(err)) {
      const until = ctx.now + Math.max(err.retryAfterMs ?? 0, COOLDOWN_MS);
      cooldown.set(host, until);
      if (shareDown) {
        const marker: DownMarker = { until };
        await writeJson(shareDown, DOWN_KEY + host, marker, (until - ctx.now) / 1000);
      }
    }
    throw err;
  }
}
