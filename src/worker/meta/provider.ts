/**
 * MetaProvider: TMDB (primary, keyed) → TVDB (series enrichment, optional key) →
 * Cinemeta (keyless, IMDb ids only). Results are cached in KV.
 */
import type { MediaMeta, MediaRequest, MetaProvider } from "../core/types.ts";
import { createKvCache } from "../lib/kv-cache.ts";
import { mergeFragments, type MetaFragment, type ResolvedMeta } from "./fragment.ts";
import { createCinemetaProvider, type ImdbProvider } from "./cinemeta.ts";
import { createTmdbClient, type TmdbClient } from "./tmdb.ts";
import { createTvdbProvider, type TvdbProvider } from "./tvdb.ts";

export const META_CACHE_TTL_SECONDS = 7 * 24 * 3600;
/** when a source errored, keep the partial result for less time so it is retried soon */
export const META_PARTIAL_TTL_SECONDS = 6 * 3600;
export const META_MISS_TTL_SECONDS = 3600;
/**
 * v2: meta carries localTitles (TMDB translations); v3: originalLanguage and animation;
 * v4: runtimeMinutes; v5: release dates, next episode and episode air dates; v6: last air
 * date (freshness.ts); v7: TMDB adult flag. The stored shape is pinned by cache-shapes.test.ts.
 */
export const META_CACHE_VERSION = "v7";

export type MetaCacheEntry = { hit: ResolvedMeta } | { miss: true };
type CacheEntry = MetaCacheEntry;

export interface MetaProviderConfig {
  tmdbKey: string;
  /** ignored: IMDb data is keyless */
  imdbKey?: string;
  tvdbKey?: string;
  tvdbPin?: string;
  cache?: KVNamespace;
}

export interface MetaSources {
  tmdb: TmdbClient | null;
  tvdb: TvdbProvider | null;
  /** tried in order, IMDb ids only */
  imdb: ImdbProvider[];
}

export function createMetaProvider(cfg: MetaProviderConfig): MetaProvider {
  const sources: MetaSources = {
    tmdb: cfg.tmdbKey?.trim() ? createTmdbClient(cfg.tmdbKey) : null,
    tvdb: cfg.tvdbKey?.trim()
      ? createTvdbProvider({ apiKey: cfg.tvdbKey, pin: cfg.tvdbPin, cache: cfg.cache })
      : null,
    imdb: [createCinemetaProvider()],
  };
  return createMetaProviderFrom(sources, cfg.cache);
}

function baseId(req: MediaRequest): string | null {
  if (req.imdbId) return req.imdbId;
  if (req.tmdbId) return `tmdb:${req.tmdbId}`;
  if (req.tvdbId) return `tvdb:${req.tvdbId}`;
  return null;
}

export function createMetaProviderFrom(sources: MetaSources, ns?: KVNamespace): MetaProvider {
  const kv = createKvCache(ns, `meta:${META_CACHE_VERSION}:`);

  async function compute(
    req: MediaRequest,
  ): Promise<{ resolved: ResolvedMeta | null; partial: boolean }> {
    const fragments: MetaFragment[] = [];
    const errors: unknown[] = [];
    const attempt = async (fn: () => Promise<MetaFragment | null>) => {
      try {
        const f = await fn();
        if (f) fragments.push(f);
      } catch (err) {
        errors.push(err);
      }
    };

    const known = <K extends "imdbId" | "tvdbId">(k: K) =>
      req[k] ?? fragments.find((f) => f[k] != null)?.[k] ?? null;
    const tmdb = sources.tmdb;
    const tvdb = req.type === "series" ? sources.tvdb : null;
    if (tmdb && tvdb && (req.imdbId || req.tvdbId)) {
      // TVDB needs no TMDB answer when the request names an IMDb/TVDB id: both at once (a
      // cold stream request waits on this); the fragments keep their order (TMDB first)
      const [a, b] = await Promise.allSettled([
        tmdb.lookup(req),
        tvdb.lookup(req, { imdbId: req.imdbId, tvdbId: req.tvdbId ?? null }),
      ]);
      for (const r of [a, b]) {
        if (r.status === "rejected") errors.push(r.reason);
        else if (r.value) fragments.push(r.value);
      }
    } else {
      if (tmdb) await attempt(() => tmdb.lookup(req));
      if (tvdb) {
        await attempt(() => tvdb.lookup(req, { imdbId: known("imdbId"), tvdbId: known("tvdbId") }));
      }
    }

    for (const provider of sources.imdb) {
      const imdbId = known("imdbId");
      if (!imdbId) break;
      const needCounts = req.type === "series" && !fragments.some((f) => f.seasonEpisodeCounts);
      if (fragments.length > 0 && !needCounts) break;
      await attempt(() => provider.lookup(imdbId, req.type));
    }

    if (fragments.length === 0 && errors.length > 0) throw errors[0];
    return { resolved: mergeFragments(fragments), partial: errors.length > 0 };
  }

  function forRequest(resolved: ResolvedMeta, req: MediaRequest): MediaMeta {
    const meta: MediaMeta = { ...resolved.meta };
    if (req.season !== null && req.episode !== null) {
      const abs = resolved.absoluteByEpisode?.[`${req.season}:${req.episode}`];
      if (abs !== undefined) meta.absoluteEpisode = abs;
      const aired = resolved.episodeAirDates?.[`${req.season}:${req.episode}`];
      if (aired !== undefined) meta.episodeAirDate = aired;
    }
    // ids and numbering from a mapped kitsu request (src/worker/anime/request.ts)
    if (req.anime) {
      if (req.anime.absoluteEpisode != null) meta.absoluteEpisode = req.anime.absoluteEpisode;
      meta.anilistId = req.anime.anilistId;
      meta.malId = req.anime.malId;
      meta.anidbId = req.anime.anidbId;
    }
    if (req.kitsuId != null) meta.kitsuId = req.kitsuId;
    return meta;
  }

  return {
    async resolve(req) {
      const id = baseId(req);
      if (!id) return null;
      const key = `${req.type}:${id}`;
      const cached = await kv.get<CacheEntry>(key);
      if (cached) return "miss" in cached ? null : forRequest(cached.hit, req);

      const { resolved, partial } = await compute(req);
      if (!resolved) {
        if (!partial) await kv.put<CacheEntry>(key, { miss: true }, META_MISS_TTL_SECONDS);
        return null;
      }
      await kv.put<CacheEntry>(
        key,
        { hit: resolved },
        partial ? META_PARTIAL_TTL_SECONDS : META_CACHE_TTL_SECONDS,
      );
      return forRequest(resolved, req);
    },
  };
}
