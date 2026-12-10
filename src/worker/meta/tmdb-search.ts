/**
 * TMDB title search for names without ids (the debrid library catalog): parsed title (+ year)
 * → TMDB id, display name, poster, and the IMDb id from external_ids.
 * Endpoints (developer.themoviedb.org): GET /3/search/movie?query=&year=,
 * GET /3/search/tv?query=&first_air_date_year=, GET /3/{movie|tv}/{id}/external_ids.
 * 429s are retried with backoff by lib/http.ts like every other TMDB call.
 */
import type { MediaType } from "../core/types.ts";
import { fetchJson, HttpError } from "../lib/http.ts";
import { foldTitle } from "../library/names.ts";
import { parseYear } from "./fragment.ts";
import { detectTmdbAuthMode, TMDB_BASE } from "./tmdb.ts";

export const TMDB_POSTER_BASE = "https://image.tmdb.org/t/p/w342";
/** search results considered for a title match */
const CONSIDER = 10;

export interface TitleMatch {
  tmdbId: number | null;
  /** null when TMDB lists no IMDb id for the title */
  imdbId: string | null;
  name: string;
  year: number | null;
  poster: string | null;
}

interface SearchHit {
  id?: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
}

/** one TMDB search as sent and answered (admin diagnostics; no key in it) */
export interface TmdbSearchTrace {
  path: string;
  query: string;
  year: number | null;
  language: string;
  results: number;
  top: { id: number | null; title: string; original: string; year: number | null }[];
}

export interface TmdbSearch {
  find(type: MediaType, title: string, year: number | null): Promise<TitleMatch | null>;
}

/**
 * The best hit: the first whose title or original title equals the searched title
 * (normalised), else the first released in the searched year. Null: nothing convincing.
 */
export function pickHit(
  hits: readonly SearchHit[],
  title: string,
  year: number | null,
): SearchHit | null {
  const want = foldTitle(title);
  const list = hits.filter((h) => typeof h.id === "number").slice(0, CONSIDER);
  const named = list.find((h) =>
    [h.title, h.name, h.original_title, h.original_name].some((t) => t && foldTitle(t) === want),
  );
  if (named) return named;
  const top = list[0];
  // TMDB's best hit whose whole title starts the searched one ("X-Men" for "X-Men The
  // Animated Series"), in the searched year when there is one
  if (top && (year === null || parseYear(top.release_date ?? top.first_air_date) === year)) {
    const titles = [top.title, top.name, top.original_title, top.original_name]
      .filter((t): t is string => typeof t === "string")
      .map(foldTitle)
      .filter(Boolean);
    if (titles.some((t) => `${want} `.startsWith(`${t} `))) return top;
  }
  if (year === null) return null;
  return list.find((h) => parseYear(h.release_date ?? h.first_air_date) === year) ?? null;
}

/**
 * TMDB matches localized titles in the search language: names in Chinese or Cyrillic script
 * are searched in that language ("侠探杰克" finds Reacher only in zh-CN).
 */
export function searchLanguage(title: string): string {
  if (/[\p{Script=Han}]/u.test(title)) return "zh-CN";
  if (/[\p{Script=Cyrillic}]/u.test(title)) return "ru-RU";
  return "en-US";
}

/** the hit's name; its original name when the localized one has no Latin letters */
function displayName(hit: SearchHit, searched: string): string {
  const local = (hit.title ?? hit.name ?? "").trim();
  const original = (hit.original_title ?? hit.original_name ?? "").trim();
  if (local && /[A-Za-z]/.test(local)) return local;
  if (original && /[A-Za-z]/.test(original)) return original;
  return local || original || searched;
}

export function createTmdbSearch(
  apiKey: string,
  opts: { fetch?: typeof fetch; timeoutMs?: number; onSearch?: (s: TmdbSearchTrace) => void } = {},
): TmdbSearch {
  const key = apiKey.trim();
  const mode = detectTmdbAuthMode(key);

  async function get<T>(path: string, params: Record<string, string>): Promise<T | null> {
    const url = new URL(TMDB_BASE + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const headers: Record<string, string> = {};
    if (mode === "v4-bearer") headers.authorization = `Bearer ${key}`;
    else url.searchParams.set("api_key", key);
    try {
      return await fetchJson<T>(url.toString(), {
        headers,
        label: "TMDB",
        secrets: [key],
        timeoutMs: opts.timeoutMs ?? 6000,
        retries: 1,
        ...(opts.fetch ? { fetch: opts.fetch } : {}),
      });
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) return null;
      throw err;
    }
  }

  async function search(type: MediaType, title: string, year: number | null) {
    const params: Record<string, string> = {
      query: title,
      include_adult: "false",
      language: searchLanguage(title),
    };
    if (year !== null) params[type === "movie" ? "year" : "first_air_date_year"] = String(year);
    const body = await get<{ results?: SearchHit[] }>(
      `/search/${type === "movie" ? "movie" : "tv"}`,
      params,
    );
    const results = Array.isArray(body?.results) ? body.results : [];
    opts.onSearch?.({
      path: `/search/${type === "movie" ? "movie" : "tv"}`,
      query: title,
      year: year,
      language: params.language ?? "",
      results: results.length,
      top: results.slice(0, 5).map((h) => ({
        id: typeof h.id === "number" ? h.id : null,
        title: h.title ?? h.name ?? "",
        original: h.original_title ?? h.original_name ?? "",
        year: parseYear(h.release_date ?? h.first_air_date),
      })),
    });
    return results;
  }

  return {
    async find(type, title, year) {
      if (!title.trim()) return null;
      let hit = pickHit(await search(type, title, year), title, year);
      // a wrong or missing year in the release name: once more without it
      if (!hit && year !== null) hit = pickHit(await search(type, title, null), title, null);
      if (!hit || typeof hit.id !== "number") return null;
      const ids = await get<{ imdb_id?: string | null }>(
        `/${type === "movie" ? "movie" : "tv"}/${hit.id}/external_ids`,
        {},
      );
      const imdb = ids?.imdb_id?.trim();
      return {
        tmdbId: hit.id,
        imdbId: imdb && /^tt\d{1,10}$/.test(imdb) ? imdb : null,
        name: displayName(hit, title),
        year: parseYear(hit.release_date ?? hit.first_air_date),
        poster: hit.poster_path ? `${TMDB_POSTER_BASE}${hit.poster_path}` : null,
      };
    },
  };
}
