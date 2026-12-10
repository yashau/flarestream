/**
 * Keyless per-title facts from Cinemeta (GET /meta/{movie|series}/{tt}.json): the IMDb rating,
 * plus the TVDB and TMDB ids it lists (fanart.tv keys series by TVDB id). Cached by IMDb id.
 */
import type { BrowseType } from "@shared/browse.ts";
import { fetchJson, HttpError } from "../../lib/http.ts";
import { CINEMETA_BASE } from "../../meta/cinemeta.ts";
import { cachedLookup, LOOKUP_TIMEOUT_MS, positiveId } from "../enrich.ts";
import type { BrowseCtx } from "../types.ts";

export const CINEMETA_TTL_S = 3 * 86_400;
export const CINEMETA_MISS_TTL_S = 86_400;
export const CINEMETA_CACHE_PREFIX = "browse:cinemeta:v1:";

export interface CinemetaFacts {
  imdbRating?: string;
  tvdb?: number;
  tmdb?: number;
}

interface CinemetaMeta {
  meta?: {
    imdbRating?: string | number | null;
    tvdb_id?: string | number | null;
    moviedb_id?: string | number | null;
  } | null;
}

/** "8.1" from a Cinemeta rating (a string, sometimes a number; "" or "0" means none). */
export function ratingText(v: unknown): string | undefined {
  const n = typeof v === "string" ? Number.parseFloat(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 10 ? n.toFixed(1) : undefined;
}

export function cinemetaFacts(type: BrowseType, imdb: string, ctx: BrowseCtx) {
  return cachedLookup<CinemetaFacts>(ctx, {
    key: `${CINEMETA_CACHE_PREFIX}${type}:${imdb}`,
    ttlSeconds: (v) => (v ? CINEMETA_TTL_S : CINEMETA_MISS_TTL_S),
    async load() {
      let res: CinemetaMeta | null;
      try {
        res = await fetchJson<CinemetaMeta>(`${CINEMETA_BASE}/meta/${type}/${imdb}.json`, {
          label: "Cinemeta",
          timeoutMs: LOOKUP_TIMEOUT_MS,
          retries: 0,
          // no request signal: a late answer still fills the cache in the background
          fetch: ctx.fetch,
        });
      } catch (err) {
        if (err instanceof HttpError && err.status === 404) return null;
        throw err;
      }
      const m = res?.meta;
      if (!m) return null;
      const facts: CinemetaFacts = {};
      const rating = ratingText(m.imdbRating);
      const tvdb = positiveId(m.tvdb_id);
      const tmdb = positiveId(m.moviedb_id);
      if (rating) facts.imdbRating = rating;
      if (tvdb) facts.tvdb = tvdb;
      if (tmdb) facts.tmdb = tmdb;
      return facts;
    },
  });
}
