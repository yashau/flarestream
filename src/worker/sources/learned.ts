/**
 * The "learned" source: our own database of releases seen before. Every search writes its
 * matched candidates (one batched D1 statement after the response); the debrid availability
 * check marks the cached ones; successful plays count. Later searches for the same title
 * read them back by media id (+ season / episode, season packs) from an index, instantly.
 */
import type {
  Candidate,
  LearnedLookup,
  MediaMeta,
  MediaRequest,
  SourceResult,
} from "../core/types.ts";
import type { DebridProviderId } from "@shared/api.ts";
import {
  CACHED_FIELD,
  cachedColumn,
  type LearnedEntry,
  type LearnedHash,
  type LearnedMatch,
  type LearnedStore,
} from "../db/learned-store.ts";
import type { SourceFactory } from "./registry.ts";

/** most hashes written per search */
export const LEARN_MAX_PER_SEARCH = 50;
/** a hash seen within this many hours is not rewritten (keeps D1 writes cheap) */
export const LEARN_REFRESH_HOURS = 24;
/** hashes not seen for this many days are deleted by the daily cron */
export const LEARNED_RETENTION_DAYS = 180;
/** most hashes one lookup returns */
export const LEARNED_SEARCH_LIMIT = 100;
/** most episode rows one multi-episode release writes */
const MAX_EPISODE_ROWS = 30;
/** "origin" of results read back from the database */
export const LEARNED_ORIGIN = "learned";

const MOVIE = -1;

/** "imdb:tt…", "tmdb:…", "tvdb:…", "kitsu:…" for this request (deduplicated) */
export function mediaKeys(req: MediaRequest, meta: MediaMeta | null): string[] {
  const keys = new Set<string>();
  const imdb = req.imdbId ?? meta?.imdbId;
  if (imdb) keys.add(`imdb:${imdb}`);
  const tmdb = req.tmdbId ?? meta?.tmdbId;
  if (tmdb) keys.add(`tmdb:${tmdb}`);
  const tvdb = req.tvdbId ?? meta?.tvdbId;
  if (tvdb) keys.add(`tvdb:${tvdb}`);
  const kitsu = /^kitsu:(\d+)/.exec(req.rawId);
  if (kitsu) keys.add(`kitsu:${kitsu[1]}`);
  return [...keys];
}

/**
 * The search's debrid service, to report which rows it was seen caching within
 * LEARNED_CACHED_FRESH_HOURS (SourceResult.cached; the availability check stays
 * authoritative, this only spares such rows the check's budget, check-select.ts).
 */
export interface LearnedCacheView {
  provider: DebridProviderId;
  now: () => number;
}

/** a row seen cached on the service this recently counts as likely cached */
export const LEARNED_CACHED_FRESH_HOURS = 24;

function seenCached(r: LearnedHash, view: LearnedCacheView | null): boolean {
  const col = view ? cachedColumn(view.provider) : null;
  const at = col ? r[CACHED_FIELD[col]] : null;
  if (!at || !view) return false;
  return Date.parse(at) >= view.now() - LEARNED_CACHED_FRESH_HOURS * 3600_000;
}

export function createLearnedLookup(
  store: LearnedStore,
  view: LearnedCacheView | null = null,
): LearnedLookup {
  return {
    async search(meta, req, limit) {
      const series = req.type === "series";
      if (series && (req.season === null || req.episode === null)) return [];
      const rows = await store.searchLearned({
        mediaKeys: mediaKeys(req, meta),
        season: series ? (req.season ?? MOVIE) : MOVIE,
        episodes: series ? [req.episode ?? MOVIE, MOVIE] : [MOVIE],
        limit,
      });
      return rows.map((r): SourceResult => ({
        infoHash: r.infoHash,
        title: r.title,
        sizeBytes: r.sizeBytes,
        seeders: r.seeders,
        origin: LEARNED_ORIGIN,
        magnet: null,
        downloadUrl: null,
        ...(seenCached(r, view) ? { cached: true } : {}),
      }));
    },
  };
}

/**
 * Prepared (search-run.ts), the lookup by the request's own ids starts before the meta
 * resolves; the search then adds what the meta's other ids find (an IMDb request's TMDB id).
 */
export const createLearnedSource: SourceFactory<"learned"> = (_config, _secret, ctx, spec) => {
  let early: { keys: string; rows: Promise<SourceResult[]> } | null = null;
  return {
    id: spec.id,
    async prepare(req) {
      if (!ctx.learned || early) return;
      const rows = ctx.learned.search(null, req, LEARNED_SEARCH_LIMIT);
      early = { keys: mediaKeys(req, null).join(), rows };
      await rows.catch(() => {});
    },
    async search(meta, req) {
      if (!ctx.learned) return [];
      if (!early) return ctx.learned.search(meta, req, LEARNED_SEARCH_LIMIT);
      if (early.keys === mediaKeys(req, meta).join()) return early.rows;
      const [first, more] = await Promise.all([
        early.rows,
        ctx.learned.search(meta, req, LEARNED_SEARCH_LIMIT),
      ]);
      const seen = new Set(first.map((r) => r.infoHash));
      return [...first, ...more.filter((r) => !seen.has(r.infoHash))];
    },
  };
};

/** match rows for a release that matched the request */
function matchesFor(c: Candidate, req: MediaRequest, keys: string[]): LearnedMatch[] {
  const pairs: [number, number][] = [];
  if (req.type === "movie") {
    pairs.push([MOVIE, MOVIE]);
  } else {
    const p = c.parsed;
    const seasons = p.seasons.length > 0 ? p.seasons : req.season !== null ? [req.season] : [];
    if (p.episodes.length > 0 && seasons.length === 1 && !p.isPack) {
      const s = seasons[0] ?? MOVIE;
      for (const e of p.episodes.slice(0, MAX_EPISODE_ROWS)) pairs.push([s, e]);
    } else {
      // season pack(s) / complete releases: one row per season covered
      for (const s of seasons) pairs.push([s, MOVIE]);
    }
  }
  return keys.flatMap((mediaKey) =>
    pairs.map(([season, episode]) => ({ mediaKey, season, episode })),
  );
}

/**
 * What a search teaches: matched candidates, cached and most seeded first, bounded.
 * Results that came only from the learned source itself are skipped (nothing new).
 */
export function learnedEntries(
  candidates: Candidate[],
  req: MediaRequest,
  meta: MediaMeta,
): LearnedEntry[] {
  const keys = mediaKeys(req, meta);
  if (keys.length === 0) return [];
  const rank = (c: Candidate) => (c.cached === true ? 2 : c.cached === null ? 1 : 0);
  return candidates
    .filter((c) => (c.result.origins ?? [c.result.origin]).some((o) => o !== LEARNED_ORIGIN))
    .sort((a, b) => rank(b) - rank(a) || (b.result.seeders ?? -1) - (a.result.seeders ?? -1))
    .slice(0, LEARN_MAX_PER_SEARCH)
    .map((c) => ({
      infoHash: c.infoHash,
      title: c.result.title,
      // a rounded size ("1.4 GB") is not stored: the database keeps the first size it gets and
      // treats it as exact, so only an exact byte count is learned
      sizeBytes: c.result.sizeTolerance ? null : c.result.sizeBytes,
      seeders: c.result.seeders,
      resolution: c.parsed.resolution,
      source: c.parsed.source,
      codec: c.parsed.codec,
      group: c.parsed.group,
      origins: (c.result.origins ?? [c.result.origin]).filter((o) => o !== LEARNED_ORIGIN),
      matches: matchesFor(c, req, keys),
    }))
    .filter((e) => e.matches.length > 0);
}

export function freshAfter(nowMs: number): string {
  return new Date(nowMs - LEARN_REFRESH_HOURS * 3600_000).toISOString();
}
