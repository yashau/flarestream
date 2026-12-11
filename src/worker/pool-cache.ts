/**
 * The KV cache of ranked stream pools (one entry per addon settings + title request).
 *
 * What is stored is data (stream-pool.ts: candidates, groups, tiers, meta), never formatted
 * streams, so formatting changes apply to cached entries on the next request. The data shape
 * is pinned by cache-shapes.test.ts: changing it fails that test until POOL_CACHE_VERSION is
 * bumped (which re-runs every search once, so bump only for a real shape change).
 *
 * Key: version + addon id + a fingerprint of every setting that changes the pool (the addon's
 * "search" filters, FILTER_FIELD_USE; the debrid account and its key,
 * the configured sources' stamp) + the request. A settings change therefore misses the old
 * entry at once; the addon's name, token and the origin only shape formatting and are not
 * part of it.
 *
 * Freshness (freshness.ts): younger than refreshAfterS an entry is served as is; older, it is
 * served and searched again in the background; older than mustRefreshAfterS the search runs
 * first (for up to FRESH_WAIT_MS). One search per key runs at a time in an isolate.
 *
 * Deadline (deadline.ts): a request with one never waits past it. A miss answers with the
 * search's early pool (search-run.ts); when that was cut short it is served as partial and
 * the full search goes on in the background, storing the complete pool for the next request.
 * (Until the deadline it may still be the complete pool, unless the early one is meant to go
 * at once: what is known cached already fills the addon's caps.)
 * A degraded refresh (empty, or with warnings: a source failed) never wipes a good list: its
 * new results are merged into the previous ones, or the previous list is kept.
 */
import type { FilterProfile } from "@shared/filters.ts";
import { msLeft, SERVE_MARGIN_MS } from "./deadline.ts";
import { FRESH_WAIT_MS, type FreshnessBounds } from "./freshness.ts";
import { sha256Hex } from "./lib/crypto.ts";
import type { EarlyPool, SearchRun } from "./search-run.ts";
import { poolHashes, type StreamPool } from "./stream-pool.ts";

/**
 * 4: entries hold the ranked pool with resolutions, limits applied on serve; 5: tiers and
 * groups; 6: data only (candidates), formatted per request; settings fingerprint in the key;
 * 7: the selected file's videoHash (OpenSubtitles hash); 8: meta carries the TMDB adult flag.
 */
export const POOL_CACHE_VERSION = 8;

/** empty or partially failed results are refreshed after this (or sooner, per freshness) */
export const EMPTY_REFRESH_AFTER_S = 60;
/** how long a non-empty result may be served (stale) from KV */
export const STREAM_KV_TTL_S = 24 * 3600;
/** how long an empty result may be served from KV (KV minimum TTL is 60 s) */
export const EMPTY_KV_TTL_S = 5 * 60;

export interface PoolCacheEntry {
  /** when the result was computed, ms */
  at: number;
  out: StreamPool;
  /** the show's pinned pack when the result was computed (pack-pin.ts); null: none */
  pinned: string | null;
}

/** Everything that changes what a search puts in the pool (see the module comment). */
export interface PoolSettings {
  addonId: string;
  filters: FilterProfile;
  account: { id: string; provider: string; apiKey: string };
  /** AddonRecord.sourcesStamp: changes whenever a configured source is added, edited or removed */
  sourcesStamp: string | null;
  req: { type: string; rawId: string };
}

/**
 * What each filter setting changes, which decides whether it is part of the pool key:
 *   search   - what a search finds, keeps or ranks: in the key;
 *   serve    - applied per request on the cached pool (stream-pool.ts withLimits, and the
 *              stream text formatted in pipeline.ts formatPool): not in it;
 *   catalog  - catalogs only, never stream lists: not in it.
 * A new FilterProfile field fails to compile until it is classified here.
 */
export const FILTER_FIELD_USE: Record<keyof FilterProfile, "search" | "serve" | "catalog"> = {
  resolutions: "search",
  excludeSources: "search",
  excludeCodecs: "search",
  excludeVisual: "search",
  excludeAudio: "search",
  hdrMode: "search",
  preferHdr: "search",
  movieSizeGb: "search",
  episodeSizeGb: "search",
  seasonPacks: "search",
  cachedOnly: "search",
  preferredLanguages: "search",
  requiredLanguages: "search",
  excludedLanguages: "search",
  strictLanguageExclusion: "search",
  originalLanguageRules: "search",
  requireKeywords: "search",
  excludeKeywords: "search",
  minSeeders: "search",
  sort: "search",
  maxResults: "serve",
  maxPerResolution: "serve",
  sources: "search",
  requireRegex: "search",
  excludeRegex: "search",
  preferRegex: "search",
  regexCaseSensitive: "search",
  preferGroups: "search",
  excludeGroups: "search",
  sizeByResolution: "search",
  bitrateMbps: "search",
  excludeChannels: "search",
  preferSources: "search",
  preferCodecs: "search",
  preferVisual: "search",
  preferAudio: "search",
  preferChannels: "search",
  // capped while ranking the pool (engine applyFilters), not when serving
  maxPerLanguage: "search",
  // like maxPerResolution: applied to the ranked pool when serving (stream-pool.ts withLimits)
  maxPerSource: "serve",
  hideUnreleased: "search",
  showAdult: "search",
  // acts after a play (precache-next.ts), never on what a search returns
  precacheNext: "serve",
  libraryCatalog: "catalog",
  // catalogs and meta pages (browse/dispatch.ts)
  browse: "catalog",
  // the stream style: formatted when serving (pipeline.ts formatPool), never re-searches
  format: "serve",
};

/** the filters a search depends on, in their stored order (unknown keys count, to be safe) */
function searchedFilters(filters: FilterProfile): Record<string, unknown> {
  const use: Partial<Record<string, string>> = FILTER_FIELD_USE;
  return Object.fromEntries(
    Object.entries(filters).filter(([k]) => (use[k] ?? "search") === "search"),
  );
}

export async function poolCacheKey(s: PoolSettings): Promise<string> {
  // same JSON as before the classification for filters without catalog-only settings, so
  // keys of existing entries are unchanged
  const searched = searchedFilters(s.filters);
  const fingerprint = await sha256Hex(
    JSON.stringify([
      searched,
      s.account.id,
      s.account.provider,
      // hashed with the rest, never stored: a new key for the same account is a new library
      s.account.apiKey,
      s.sourcesStamp,
    ]),
  );
  return `streams:v${POOL_CACHE_VERSION}:${s.addonId}:${fingerprint.slice(0, 16)}:${s.req.type}:${s.req.rawId}`;
}

export const degraded = (out: StreamPool) => out.candidates.length === 0 || out.warnings.length > 0;

export interface PoolCacheContext {
  kv: KVNamespace | undefined;
  key: string;
  now: () => number;
  /** schedules work after the response (waitUntil); without it nothing runs in the background */
  background?: (work: () => Promise<unknown>) => void;
  /**
   * runs the search (no caller signal: a refresh may outlive the request); a SearchRun also
   * gives the pool to answer with by the deadline
   */
  search: () => Promise<StreamPool> | SearchRun;
  /** the answer is due by then (clock ms); absent: a miss waits for the whole search */
  deadlineAt?: number;
  /** the freshness bounds of a pool's title */
  bounds: (pool: StreamPool) => FreshnessBounds;
  /** the show's pinned pack for this request (lowercase hash) or null */
  pinned: (meta: StreamPool["meta"]) => Promise<string | null>;
  /** a degraded refresh's results merged into the previous pool (ranked again) */
  merge: (fresh: StreamPool, previous: StreamPool) => Promise<StreamPool>;
}

export type ServedPool = StreamPool & {
  fromCache: boolean;
  refreshing: boolean;
  /** cut short by the deadline (never stored): the full search is still running */
  partial?: boolean;
};

/** A refresh under way: the pool it stores, and the one to answer with by the deadline. */
interface Refresh {
  stored: Promise<StreamPool>;
  early: Promise<EarlyPool>;
}

/** searches running in this isolate, by key (concurrent requests share one) */
const inflight = new Map<string, Refresh>();

/**
 * A cached list computed before the show's current pin was set may have cut the pinned pack
 * (pipeline caps): it is recomputed once with the pin. A list computed with the same pin that
 * still lacks the pack (filters hide it, it doesn't cover the episode) is served as it is.
 */
function missesPin(entry: PoolCacheEntry, pinned: string | null): boolean {
  return pinned !== null && !poolHashes(entry.out).includes(pinned) && entry.pinned !== pinned;
}

/** what to keep after a refresh, given the entry it would replace */
async function settle(
  ctx: PoolCacheContext,
  fresh: StreamPool,
  previous: PoolCacheEntry | null,
): Promise<StreamPool> {
  const prev = previous?.out;
  if (!degraded(fresh) || !prev || prev.candidates.length === 0) return fresh;
  // a source failed: keep what the previous search found, with what this one adds
  if (fresh.candidates.length > 0) return ctx.merge(fresh, prev);
  // nothing found this time: the previous list stands, flagged so it is retried soon
  return { ...prev, warnings: fresh.warnings };
}

async function store(ctx: PoolCacheContext, out: StreamPool): Promise<void> {
  if (!ctx.kv) return;
  const entry: PoolCacheEntry = { at: ctx.now(), out, pinned: await ctx.pinned(out.meta) };
  try {
    await ctx.kv.put(ctx.key, JSON.stringify(entry), {
      expirationTtl: out.candidates.length === 0 ? EMPTY_KV_TTL_S : STREAM_KV_TTL_S,
    });
  } catch {
    // ignore: caching is an optimisation
  }
}

function refresh(ctx: PoolCacheContext, previous: PoolCacheEntry | null): Refresh {
  let running = inflight.get(ctx.key);
  if (!running) {
    const started = ctx.search();
    const run: SearchRun =
      "full" in started
        ? started
        : { full: started, early: started.then((pool) => ({ pool, partial: false })) };
    const stored = (async () => {
      const out = await settle(ctx, await run.full, previous);
      await store(ctx, out);
      return out;
    })().finally(() => inflight.delete(ctx.key));
    running = { stored, early: run.early };
    inflight.set(ctx.key, running);
  }
  return running;
}

/** ms this request may still wait for a pool (no deadline: unbounded) */
function waitLeft(ctx: PoolCacheContext): number {
  return ctx.deadlineAt === undefined
    ? Infinity
    : msLeft(ctx.deadlineAt - SERVE_MARGIN_MS, ctx.now);
}

/** A miss: the stored pool, or by the deadline the early one (partial: the search goes on). */
async function answerMiss(ctx: PoolCacheContext, running: Refresh): Promise<ServedPool> {
  const early = ctx.deadlineAt === undefined ? null : await running.early;
  if (!early?.partial) {
    // complete: the stored pool (merged with a previous one when degraded) is moments away
    return { ...(await running.stored), fromCache: false, refreshing: false };
  }
  // another request may have started this search earlier: it may be done by now
  const done = await within(running.stored, early.now ? 0 : waitLeft(ctx));
  if (done) return { ...done.value, fromCache: false, refreshing: false };
  ctx.background?.(() => running.stored);
  return { ...early.pool, fromCache: false, refreshing: true, partial: true };
}

/** `work`'s result when it settles within `ms`, else null (a failure also gives null) */
async function within<T>(work: Promise<T>, ms: number): Promise<{ value: T } | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([work.then((value) => ({ value })), late]);
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function cachedPool(ctx: PoolCacheContext): Promise<ServedPool> {
  let hit: PoolCacheEntry | null = null;
  if (ctx.kv) {
    try {
      hit = await ctx.kv.get<PoolCacheEntry>(ctx.key, "json");
    } catch {
      // cache read failures are not fatal
    }
  }
  if (!hit?.out || missesPin(hit, await ctx.pinned(hit.out.meta))) {
    // a miss, or a cached list that may have cut the newly pinned pack
    return answerMiss(ctx, refresh(ctx, hit?.out ? hit : null));
  }
  const entry = hit;
  const ageS = (ctx.now() - entry.at) / 1000;
  const bounds = ctx.bounds(entry.out);
  const soft = degraded(entry.out)
    ? Math.min(EMPTY_REFRESH_AFTER_S, bounds.refreshAfterS)
    : bounds.refreshAfterS;
  if (ageS < soft) return { ...entry.out, fromCache: true, refreshing: false };

  const running = refresh(ctx, entry).stored;
  if (ageS >= bounds.mustRefreshAfterS || !ctx.background) {
    const done = await within(running, Math.min(FRESH_WAIT_MS, waitLeft(ctx)));
    if (done) return { ...done.value, fromCache: false, refreshing: false };
    // too slow (or failed): the cached list now, the search goes on after the response
  }
  ctx.background?.(() => running);
  return { ...entry.out, fromCache: true, refreshing: true };
}
