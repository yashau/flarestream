/**
 * TMDB (api.themoviedb.org/3) client: ids → title, aliases, year, season episode counts,
 * original language, whether it is animation, and the release / air dates that make a title
 * "hot" (freshness.ts): movies append release_dates (type 4 = digital), TV details carry
 * last_air_date and next_episode_to_air.
 * Verified against developer.themoviedb.org: GET /3/find/{external_id}?external_source=
 * imdb_id|tvdb_id returns movie_results / tv_results; movie alternative titles come as
 * `titles[]`, TV alternative titles as `results[]` (both {iso_3166_1, title, type}).
 */
import type { MediaRequest, MediaType } from "../core/types.ts";
import { fetchJson, HttpError } from "../lib/http.ts";
import { parseYear, uniqueTitles, type MetaFragment } from "./fragment.ts";

export const TMDB_BASE = "https://api.themoviedb.org/3";
/** Countries whose alternative titles we treat as English aliases. */
export const ENGLISH_TITLE_COUNTRIES = new Set(["US", "GB", "CA", "AU", "NZ", "IE"]);

export type TmdbAuthMode = "v3-api-key" | "v4-bearer";

/** v4 "API Read Access Tokens" are JWTs (three base64url segments, header starts "eyJ"). */
export function detectTmdbAuthMode(key: string): TmdbAuthMode {
  return /^eyJ[\w-]*\.[\w-]+\.[\w-]*$/.test(key.trim()) ? "v4-bearer" : "v3-api-key";
}

interface FindResponse {
  movie_results?: { id: number }[];
  tv_results?: { id: number }[];
}

interface AltTitle {
  iso_3166_1?: string;
  title?: string;
}

interface Translation {
  iso_3166_1?: string;
  iso_639_1?: string;
  /** movies carry data.title, TV shows data.name */
  data?: { title?: string; name?: string } | null;
}

interface DetailsResponse {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  imdb_id?: string | null;
  seasons?: { season_number?: number; episode_count?: number }[];
  external_ids?: { imdb_id?: string | null; tvdb_id?: number | null };
  alternative_titles?: { titles?: AltTitle[]; results?: AltTitle[] };
  translations?: { translations?: Translation[] };
  /** ISO 639-1 ("ja"); TMDB uses "xx" for no language */
  original_language?: string;
  genres?: { id?: number; name?: string }[];
  /** movies, with append_to_response=release_dates */
  release_dates?: {
    results?: { iso_3166_1?: string; release_dates?: { release_date?: string; type?: number }[] }[];
  };
  last_air_date?: string | null;
  next_episode_to_air?: { air_date?: string | null } | null;
}

/** TMDB release type of a digital (VOD / streaming) release */
export const TMDB_DIGITAL_RELEASE = 4;

const day = (v: string | null | undefined): string | null =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;

/** earliest digital release date in any country (YYYY-MM-DD), or null */
export function digitalReleaseOf(d: DetailsResponse): string | null {
  const dates = (d.release_dates?.results ?? [])
    .flatMap((r) => r.release_dates ?? [])
    .filter((r) => r.type === TMDB_DIGITAL_RELEASE)
    .map((r) => day(r.release_date))
    .filter((v): v is string => v !== null)
    .sort();
  return dates[0] ?? null;
}

/** TMDB's Animation genre id (the same for movies and TV). */
export const TMDB_ANIMATION_GENRE = 16;

export interface TmdbClient {
  lookup(req: MediaRequest): Promise<MetaFragment | null>;
}

export function createTmdbClient(apiKey: string, opts: { timeoutMs?: number } = {}): TmdbClient {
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
      });
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) return null;
      if (err instanceof HttpError && err.status === 401) {
        throw new HttpError("TMDB rejected the API key (401)", { kind: "status", status: 401 });
      }
      throw err;
    }
  }

  async function findTmdbId(req: MediaRequest): Promise<number | null> {
    if (req.tmdbId) return req.tmdbId;
    const external = req.imdbId
      ? { id: req.imdbId, source: "imdb_id" }
      : req.tvdbId
        ? { id: String(req.tvdbId), source: "tvdb_id" }
        : null;
    if (!external) return null;
    const found = await get<FindResponse>(`/find/${encodeURIComponent(external.id)}`, {
      external_source: external.source,
    });
    const list = req.type === "movie" ? found?.movie_results : found?.tv_results;
    return list?.[0]?.id ?? null;
  }

  return {
    async lookup(req) {
      const id = await findTmdbId(req);
      if (!id) return null;
      const path = req.type === "movie" ? `/movie/${id}` : `/tv/${id}`;
      const d = await get<DetailsResponse>(path, {
        language: "en-US",
        append_to_response: `alternative_titles,external_ids,translations${req.type === "movie" ? ",release_dates" : ""}`,
      });
      if (!d) return null;
      return detailsToFragment(req.type, d);
    },
  };
}

/** Localized titles by "ru-RU" tag; empty ones and ones equal to the main title are skipped. */
export function localTitlesOf(
  translations: readonly Translation[] | undefined,
  title: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of translations ?? []) {
    const lang = t.iso_639_1?.trim().toLowerCase();
    const country = t.iso_3166_1?.trim().toUpperCase();
    const local = (t.data?.title || t.data?.name)?.trim();
    if (!lang || !country || !local || local === title) continue;
    out[`${lang}-${country}`] = local;
  }
  return out;
}

export function detailsToFragment(type: MediaType, d: DetailsResponse): MetaFragment | null {
  const title = (type === "movie" ? d.title : d.name)?.trim();
  if (!title) return null;
  const original = type === "movie" ? d.original_title : d.original_name;
  const alt = d.alternative_titles?.titles ?? d.alternative_titles?.results ?? [];
  const english = alt
    .filter((a) => a.iso_3166_1 && ENGLISH_TITLE_COUNTRIES.has(a.iso_3166_1) && a.title)
    .map((a) => a.title as string);
  const fragment: MetaFragment = {
    source: "tmdb",
    type,
    imdbId: d.external_ids?.imdb_id || d.imdb_id || null,
    tmdbId: d.id,
    tvdbId: d.external_ids?.tvdb_id || null,
    title,
    aliases: uniqueTitles([...(original ? [original] : []), ...english], title),
    year: parseYear(type === "movie" ? d.release_date : d.first_air_date),
  };
  const local = localTitlesOf(d.translations?.translations, title);
  if (Object.keys(local).length > 0) fragment.localTitles = local;
  const lang = d.original_language?.trim().toLowerCase();
  if (lang && /^[a-z]{2}$/.test(lang) && lang !== "xx") fragment.originalLanguage = lang;
  if (d.genres?.some((g) => g.id === TMDB_ANIMATION_GENRE)) fragment.animation = true;
  if (type === "movie") {
    const released = day(d.release_date);
    if (released) fragment.releaseDate = released;
    const digital = digitalReleaseOf(d);
    if (digital) fragment.digitalReleaseDate = digital;
  } else {
    const last = day(d.last_air_date);
    if (last) fragment.lastAirDate = last;
    const next = day(d.next_episode_to_air?.air_date);
    if (next) fragment.nextAirDate = next;
  }
  if (type === "series" && d.seasons?.length) {
    const counts: Record<number, number> = {};
    for (const s of d.seasons) {
      if (typeof s.season_number === "number" && typeof s.episode_count === "number") {
        counts[s.season_number] = s.episode_count;
      }
    }
    fragment.seasonEpisodeCounts = counts;
  }
  return fragment;
}
