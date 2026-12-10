/**
 * Multi-source ratings from MDBList: GET api.mdblist.com/{imdb|tmdb|tvdb}/{movie|show}/{id}
 * ?apikey=… → { ratings: [{ source, value, score }], ids }. One call per title, cached 7 days
 * by id (shared by every addon and language: the free tier allows ~1000 calls a day).
 *
 * Quota: the response headers carry x-ratelimit-remaining / x-ratelimit-reset (unix seconds).
 * A 401/403/429/503, or a remaining count of 0, pauses every call until the reset (else an hour); the
 * pause is kept in this isolate and in KV, so other isolates stop too. While paused, titles
 * already cached still show their ratings; nothing new is asked.
 */
import type { BrowseType, RatingSource } from "@shared/browse.ts";
import { fetchWithRetry, HttpError, parseRetryAfter } from "../../lib/http.ts";
import { cachedLookup, LOOKUP_TIMEOUT_MS, positiveId, type TitleIds } from "../enrich.ts";
import type { BrowseCtx } from "../types.ts";

export const MDBLIST_BASE = "https://api.mdblist.com";
export const MDBLIST_TTL_S = 7 * 86_400;
export const MDBLIST_MISS_TTL_S = 86_400;
/** pause after a quota error that names no reset time */
export const MDBLIST_PAUSE_S = 3600;
/** state kept across deploys (lib/deploy-cache.ts): the quota stays spent */
export const PAUSE_KEY = "browse:mdblist:pause";
export const MDBLIST_CACHE_PREFIX = "browse:mdblist:v1:";
/** how often an isolate re-reads the shared pause flag */
const PAUSE_RECHECK_MS = 60_000;

export type Scores = Partial<Record<RatingSource, number>>;

export interface MdblistRatings {
  scores: Scores;
  tvdb?: number;
  tmdb?: number;
}

/** MDBList's source names → ours. */
const SOURCE_NAMES: Record<string, RatingSource> = {
  imdb: "imdb",
  tomatoes: "tomatoes",
  popcorn: "audience",
  tomatoesaudience: "audience",
  metacritic: "metacritic",
  letterboxd: "letterboxd",
  tmdb: "tmdb",
  trakt: "trakt",
  rogerebert: "rogerebert",
  myanimelist: "mal",
  mal: "mal",
};

interface MdblistResponse {
  ratings?: { source?: string; value?: number | string | null; score?: number | null }[];
  ids?: { tvdb?: unknown; tmdb?: unknown };
}

export class MdblistPaused extends Error {
  override readonly name = "MdblistPaused";
}

const pause = { until: 0, checkedAt: -Infinity };

/** Forget this isolate's pause state (tests). */
export function resetMdblistPause(): void {
  pause.until = 0;
  pause.checkedAt = -Infinity;
}

async function pausedNow(ctx: BrowseCtx): Promise<boolean> {
  if (pause.until > ctx.now) return true;
  if (ctx.now - pause.checkedAt < PAUSE_RECHECK_MS) return false;
  pause.checkedAt = ctx.now;
  try {
    const flag = await ctx.kv.get<{ until: number }>(PAUSE_KEY, "json");
    if (flag && typeof flag.until === "number") pause.until = Math.max(pause.until, flag.until);
  } catch {
    // KV unavailable: go by this isolate's state
  }
  return pause.until > ctx.now;
}

/** When the quota pause ends (0 or past: not paused), from this isolate and the shared flag. */
export async function mdblistPausedUntil(kv: KVNamespace): Promise<number> {
  let until = pause.until;
  try {
    const flag = await kv.get<{ until: number }>(PAUSE_KEY, "json");
    if (flag && typeof flag.until === "number") until = Math.max(until, flag.until);
  } catch {
    // KV unavailable: go by this isolate's state
  }
  return until;
}

function pauseUntil(until: number, ctx: BrowseCtx): void {
  if (until <= pause.until) return;
  pause.until = until;
  const ttl = Math.max(60, Math.ceil((until - ctx.now) / 1000));
  ctx.background(async () => {
    try {
      await ctx.kv.put(PAUSE_KEY, JSON.stringify({ until }), { expirationTtl: ttl });
    } catch {
      // best-effort
    }
  });
}

/** When the quota resets, from x-ratelimit-reset (unix seconds) or Retry-After. */
function resetAt(headers: Headers, now: number): number {
  const reset = Number(headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset * 1000 > now) return reset * 1000;
  const after = parseRetryAfter(headers.get("retry-after"), now);
  return now + (after && after > 0 ? after : MDBLIST_PAUSE_S * 1000);
}

/** Our scores (each on the source's own scale) from an MDBList ratings array. */
export function scoresOf(res: MdblistResponse | null): Scores {
  const out: Scores = {};
  for (const r of res?.ratings ?? []) {
    const source = r.source ? SOURCE_NAMES[r.source.toLowerCase()] : undefined;
    const raw = r.value ?? r.score;
    const value = typeof raw === "string" ? Number.parseFloat(raw) : raw;
    if (!source || typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
    out[source] ??= value;
  }
  return out;
}

/** The lookup path for a title: IMDb id first, then TMDB, then TVDB (series only). */
export function mdblistPath(type: BrowseType, ids: TitleIds): string | null {
  const media = type === "series" ? "show" : "movie";
  if (ids.imdb) return `imdb/${media}/${ids.imdb}`;
  if (ids.tmdb) return `tmdb/${media}/${ids.tmdb}`;
  if (ids.tvdb && type === "series") return `tvdb/show/${ids.tvdb}`;
  return null;
}

async function load(path: string, key: string, ctx: BrowseCtx): Promise<MdblistRatings | null> {
  if (await pausedNow(ctx)) throw new MdblistPaused("MDBList paused (quota)");
  const url = `${MDBLIST_BASE}/${path}?apikey=${encodeURIComponent(key)}`;
  // every status is handled here (the quota headers matter on errors too)
  const res = await fetchWithRetry(
    url,
    {
      label: "MDBList",
      secrets: [key],
      timeoutMs: LOOKUP_TIMEOUT_MS,
      retries: 0,
      fetch: ctx.fetch,
      headers: { accept: "application/json" },
    },
    () => true,
  );
  // 401/403: a rejected key (or a plan limit) does not get better by asking per title
  const quotaError = [401, 403, 429, 503].includes(res.status);
  if (quotaError || res.headers.get("x-ratelimit-remaining")?.trim() === "0") {
    pauseUntil(resetAt(res.headers, ctx.now), ctx);
  }
  if (res.status === 404) return null;
  if (res.status < 200 || res.status >= 300) {
    await res.body?.cancel();
    throw new HttpError(`MDBList: HTTP ${res.status}`, { kind: "status", status: res.status });
  }
  let body: MdblistResponse | null;
  try {
    body = (await res.json()) as MdblistResponse | null;
  } catch {
    throw new HttpError("MDBList: invalid JSON response", { kind: "parse", status: res.status });
  }
  const out: MdblistRatings = { scores: scoresOf(body) };
  const tvdb = positiveId(body?.ids?.tvdb);
  const tmdb = positiveId(body?.ids?.tmdb);
  if (tvdb) out.tvdb = tvdb;
  if (tmdb) out.tmdb = tmdb;
  return Object.keys(out.scores).length > 0 || tvdb || tmdb ? out : null;
}

/** Ratings for a title (null: MDBList has none). Throws while paused or on a failed call. */
export function mdblistRatings(type: BrowseType, ids: TitleIds, key: string, ctx: BrowseCtx) {
  const path = mdblistPath(type, ids);
  if (!path) return Promise.resolve(null);
  return cachedLookup<MdblistRatings>(ctx, {
    key: `${MDBLIST_CACHE_PREFIX}${path.replaceAll("/", ":")}`,
    ttlSeconds: (v) => (v && Object.keys(v.scores).length > 0 ? MDBLIST_TTL_S : MDBLIST_MISS_TTL_S),
    load: () => load(path, key, ctx),
  });
}
