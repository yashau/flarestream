/**
 * Keyless per-title facts from Cinemeta (GET /meta/{movie|series}/{tt}.json): the IMDb rating,
 * plus the TVDB and TMDB ids it lists (fanart.tv keys series by TVDB id). Cached by IMDb id.
 * The TMDB series builder fetches the same document for IMDb's episode list and hands it over
 * (seedCinemetaFacts), so the enrichers do not ask Cinemeta a second time.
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

/** The fields of a Cinemeta meta the facts come from. */
export interface CinemetaFactFields {
  imdbRating?: string | number | null;
  tvdb_id?: string | number | null;
  moviedb_id?: string | number | null;
}

interface CinemetaMeta {
  meta?: CinemetaFactFields | null;
}

/** "8.1" from a Cinemeta rating (a string, sometimes a number; "" or "0" means none). */
export function ratingText(v: unknown): string | undefined {
  const n = typeof v === "string" ? Number.parseFloat(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 10 ? n.toFixed(1) : undefined;
}

/** The facts in a Cinemeta meta (null: no meta). */
export function factsOf(m: CinemetaFactFields | null | undefined): CinemetaFacts | null {
  if (!m) return null;
  const facts: CinemetaFacts = {};
  const rating = ratingText(m.imdbRating);
  const tvdb = positiveId(m.tvdb_id);
  const tmdb = positiveId(m.moviedb_id);
  if (rating) facts.imdbRating = rating;
  if (tvdb) facts.tvdb = tvdb;
  if (tmdb) facts.tmdb = tmdb;
  return facts;
}

const lookupKey = (type: BrowseType, imdb: string) => `${CINEMETA_CACHE_PREFIX}${type}:${imdb}`;
const ttlSeconds = (v: CinemetaFacts | null) => (v ? CINEMETA_TTL_S : CINEMETA_MISS_TTL_S);

/**
 * Keeps the facts of a Cinemeta meta fetched elsewhere (the series builder), so cinemetaFacts
 * for the title answers without a call. Nothing is kept for a missing meta (unknown, not "none").
 */
export function seedCinemetaFacts(
  type: BrowseType,
  imdb: string,
  meta: CinemetaFactFields | null | undefined,
  ctx: BrowseCtx,
): void {
  const facts = factsOf(meta);
  if (!facts) return;
  ctx.background(() =>
    cachedLookup<CinemetaFacts>(ctx, {
      key: lookupKey(type, imdb),
      ttlSeconds,
      load: async () => facts,
    }),
  );
}

export function cinemetaFacts(type: BrowseType, imdb: string, ctx: BrowseCtx) {
  return cachedLookup<CinemetaFacts>(ctx, {
    key: lookupKey(type, imdb),
    ttlSeconds,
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
      return factsOf(res?.meta);
    },
  });
}
