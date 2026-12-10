/**
 * TMDB catalog rows, without per-item lookups:
 * - "Trending" is /trending/{movie|tv}/week. With a genre or "hide unreleased" it reads the
 *   feed a few pages at a time and keeps the matching titles (scan.ts), so it stays a trending
 *   list; only the certification cap (which the feed cannot filter) switches it to discover,
 *   most popular first.
 * - Everything else is /discover/{movie|tv} (one request per page), so a genre, the adult
 *   switch, the certification cap and "hide unreleased" apply the same way to every row.
 *
 * Items carry `tmdb:<id>` ids (TMDB lists have no IMDb ids; looking them up would cost one
 * request per item). The meta page resolves the IMDb id and hands it to stream addons.
 *
 * Paging: TMDB pages hold 20 items and the client sends `skip` = items loaded so far, so the
 * page is ceil(skip / 20) + 1; past TMDB's last page (or its 500-page cap) the list is empty.
 */
import type { BrowseType, ResolvedBrowse } from "@shared/browse.ts";
import type { BrowseCtx, CatalogProvider, CatalogQuery, MetaPreview } from "../types.ts";
import { createTmdbApi, tmdbImage, type TmdbApi, type TmdbParams } from "./api.ts";
import { genreId, genreNames, languageCode } from "./genres.ts";
import { scanPages, type ScanOptions } from "./scan.ts";
import { serviceParams } from "./services.ts";

export const TMDB_PAGE_SIZE = 20;
/** TMDB serves no page past this */
export const TMDB_MAX_PAGE = 500;
export const POSTER_SIZE = "w342";
export const BACKDROP_SIZE = "w780";
/** fewest votes a discover title needs (drops empty stub entries) */
export const MIN_VOTES = 50;
/**
 * "Top Rated": fewest votes, and how long a title must have been out. New titles open with a
 * few hundred enthusiastic votes and would otherwise sit above the classics.
 */
export const TOP_RATED_MIN_VOTES: Record<BrowseType, number> = { movie: 2000, series: 1000 };
export const TOP_RATED_MIN_AGE_DAYS = 180;
/**
 * "Now Playing" / "Upcoming": the title's first release anywhere must be this recent, which
 * drops re-releases of old films while keeping a film that opens in the region a little later.
 */
export const FIRST_RELEASE_MAX_AGE_DAYS = 90;
/** trending feed pages read for a filtered "Trending" row (5 at a time) */
export const TRENDING_SCAN_PAGES = 10;
/** how far back "Now Playing" looks, and how far ahead "Upcoming" looks (days) */
export const NOW_PLAYING_DAYS = 42;
export const UPCOMING_DAYS = 60;
/** how far ahead "On the Air" looks (days) */
export const ON_THE_AIR_DAYS = 7;

const HOUR = 3600;
/** cache lifetime of a page per catalog */
export const CATALOG_TTLS: Record<string, number> = {
  "fs.tmdb.trending": 3 * HOUR,
  "fs.tmdb.popular": 6 * HOUR,
  "fs.tmdb.top_rated": 24 * HOUR,
  "fs.tmdb.now_playing": 12 * HOUR,
  "fs.tmdb.upcoming": 12 * HOUR,
  "fs.tmdb.airing_today": HOUR,
  "fs.tmdb.on_the_air": 6 * HOUR,
  "fs.tmdb.genre": 12 * HOUR,
  "fs.tmdb.year": 12 * HOUR,
  "fs.tmdb.language": 12 * HOUR,
  "fs.tmdb.services": 12 * HOUR,
};

/** US certifications, lowest first, and the TV rating each movie cap allows up to. */
const MOVIE_RATINGS = ["G", "PG", "PG-13", "R", "NC-17"];
const TV_RATINGS = ["TV-Y", "TV-Y7", "TV-G", "TV-PG", "TV-14", "TV-MA"];
const TV_CAP: Record<string, string> = { G: "TV-G", PG: "TV-PG", "PG-13": "TV-14", R: "TV-MA" };

/** TMDB TV types that are real shows (miniseries, reality, scripted): no talk/news filler. */
const SHOW_TYPES = "2|3|4";
const DOCUMENTARY = 99;
const NEWS = 10763;
const TALK = 10767;

/** A movie or TV entry of a TMDB list, search or credits response. */
export interface TmdbItem {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  genre_ids?: number[];
  adult?: boolean;
  popularity?: number;
  vote_count?: number;
}

export interface TmdbPage {
  page?: number;
  results?: TmdbItem[];
  total_pages?: number;
  total_results?: number;
}

export const tmdbPath = (type: BrowseType) => (type === "movie" ? "movie" : "tv");

/** The TMDB page for a `skip`. */
export const pageOf = (skip: number) => Math.ceil(Math.max(0, skip) / TMDB_PAGE_SIZE) + 1;

const releaseOf = (item: TmdbItem) => item.release_date || item.first_air_date || "";

/** A catalog item, or null for an entry without a title. */
export function toPreview(type: BrowseType, item: TmdbItem): MetaPreview | null {
  const name = (type === "movie" ? item.title : item.name) ?? item.title ?? item.name;
  if (!item.id || !name) return null;
  const poster = tmdbImage(item.poster_path, POSTER_SIZE);
  const background = tmdbImage(item.backdrop_path, BACKDROP_SIZE);
  const year = /^\d{4}/.exec(releaseOf(item))?.[0];
  const genres = genreNames(type, item.genre_ids);
  return {
    id: `tmdb:${item.id}`,
    type,
    name,
    ...(poster ? { poster, posterShape: "poster" as const } : {}),
    ...(background ? { background } : {}),
    ...(item.overview ? { description: item.overview } : {}),
    ...(year ? { releaseInfo: year } : {}),
    ...(genres.length > 0 ? { genres } : {}),
  };
}

/** "YYYY-MM-DD" (UTC) `days` after `now`. */
export function isoDay(now: number, days = 0): string {
  return new Date(now + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whether an item is out (has a release/first-air date that is not in the future). */
export function isReleased(item: TmdbItem, now: number): boolean {
  const date = releaseOf(item);
  return date !== "" && date <= isoDay(now);
}

/** Discover params for the certification cap (null: no cap). */
export function certificationParams(
  cap: ResolvedBrowse["maxCertification"],
  type: BrowseType,
): TmdbParams | null {
  if (!cap || cap === "NC-17") return null;
  const scale = type === "movie" ? MOVIE_RATINGS : TV_RATINGS;
  const top = type === "movie" ? cap : TV_CAP[cap];
  if (!top) return null;
  return {
    certification_country: "US",
    certification: scale.slice(0, scale.indexOf(top) + 1).join("|"),
  };
}

export interface TmdbRequest {
  path: string;
  params: TmdbParams;
  /** read several pages and keep only these entries (paged by skip, not by TMDB page) */
  keep?: (item: TmdbItem) => boolean;
}

/**
 * The trending feed request: plain, or filtered (genre, hide unreleased) while reading it.
 * Null: the certification cap needs discover; undefined: unknown genre.
 */
function trendingRequest(
  type: BrowseType,
  genre: string | null,
  s: ResolvedBrowse,
  now: number,
  page: number,
): TmdbRequest | null | undefined {
  if (s.maxCertification) return null;
  const path = `/trending/${tmdbPath(type)}/week`;
  if (!genre && !s.hideUnreleased) return { path, params: { language: s.language, page } };
  const g = genre ? genreId(type, genre) : null;
  if (genre && g === null) return undefined;
  const keep = (i: TmdbItem) =>
    (g === null || (i.genre_ids ?? []).includes(g)) &&
    (!s.hideUnreleased || isReleased(i, now)) &&
    (s.includeAdult || !i.adult);
  return { path, params: { language: s.language }, keep };
}

/** Params of the catalog's own selection; null when its genre option is unknown. */
function selection(
  id: string,
  type: BrowseType,
  genre: string | null,
  s: ResolvedBrowse,
  now: number,
) {
  const movie = type === "movie";
  const p: TmdbParams = { sort_by: "popularity.desc", "vote_count.gte": MIN_VOTES };
  // home rows take an optional genre filter; Discover-only rows interpret the option
  if (id !== "fs.tmdb.year" && id !== "fs.tmdb.language" && id !== "fs.tmdb.services" && genre) {
    const g = genreId(type, genre);
    if (g === null) return null;
    p.with_genres = g;
  }
  switch (id) {
    case "fs.tmdb.top_rated":
      p.sort_by = "vote_average.desc";
      p["vote_count.gte"] = TOP_RATED_MIN_VOTES[type];
      p[movie ? "primary_release_date.lte" : "first_air_date.lte"] = isoDay(
        now,
        -TOP_RATED_MIN_AGE_DAYS,
      );
      p.without_genres = movie ? `${DOCUMENTARY}` : `${DOCUMENTARY},${NEWS},${TALK}`;
      break;
    case "fs.tmdb.now_playing":
    case "fs.tmdb.upcoming": {
      const now_ = id === "fs.tmdb.now_playing";
      p["release_date.gte"] = now_ ? isoDay(now, -NOW_PLAYING_DAYS) : isoDay(now, 1);
      p["release_date.lte"] = now_ ? isoDay(now) : isoDay(now, UPCOMING_DAYS);
      p.with_release_type = "2|3"; // theatrical (limited or wide)
      p.region = s.region;
      p["primary_release_date.gte"] = isoDay(now, -FIRST_RELEASE_MAX_AGE_DAYS);
      p["vote_count.gte"] = null;
      break;
    }
    case "fs.tmdb.airing_today":
    case "fs.tmdb.on_the_air":
      p["air_date.gte"] = isoDay(now);
      p["air_date.lte"] = isoDay(now, id === "fs.tmdb.on_the_air" ? ON_THE_AIR_DAYS : 0);
      p.with_type = SHOW_TYPES;
      // the region's own shows (otherwise every country's daily soaps fill the row)
      p.with_origin_country = s.region;
      p["vote_count.gte"] = null;
      break;
    case "fs.tmdb.year":
      if (!genre || !/^\d{4}$/.test(genre)) return null;
      p[movie ? "primary_release_year" : "first_air_date_year"] = genre;
      break;
    case "fs.tmdb.language": {
      const code = genre ? languageCode(genre) : null;
      if (!code) return null;
      p.with_original_language = code;
      break;
    }
    case "fs.tmdb.services": {
      const sp = genre ? serviceParams(genre, s.region) : null;
      if (!sp) return null;
      Object.assign(p, sp);
      p["vote_count.gte"] = null;
      break;
    }
  }
  return p;
}

/** The TMDB request for one catalog page, or null when the row cannot answer it. */
export function catalogRequest(
  q: CatalogQuery,
  s: ResolvedBrowse,
  now: number,
  page: number,
): TmdbRequest | null {
  const { id, type } = q.def;
  if (!Object.hasOwn(CATALOG_TTLS, id)) return null;
  const genre = q.extra.genre;
  const base: TmdbParams = { language: s.language, page };
  if (id === "fs.tmdb.trending") {
    const t = trendingRequest(type, genre, s, now, page);
    if (t !== null) return t ?? null;
  }
  const sel = selection(id, type, genre, s, now);
  if (!sel) return null;
  const params: TmdbParams = {
    ...base,
    include_adult: s.includeAdult,
    include_video: false,
    ...sel,
    ...certificationParams(s.maxCertification, type),
  };
  const releasedBy = type === "movie" ? "primary_release_date.lte" : "first_air_date.lte";
  // never loosen a stricter bound the row set itself (Top Rated)
  if (s.hideUnreleased && id !== "fs.tmdb.upcoming" && params[releasedBy] === undefined) {
    params[releasedBy] = isoDay(now);
  }
  return { path: `/discover/${tmdbPath(type)}`, params };
}

/** TV schedules list placeholder entries (no art, votes or genres): leave them out. */
const isStub = (item: TmdbItem) =>
  !item.poster_path && !item.backdrop_path && !item.vote_count && !item.genre_ids?.length;

/** The previews of TMDB entries (placeholder schedule entries left out). */
export function previews(type: BrowseType, items: readonly TmdbItem[]): MetaPreview[] {
  const out: MetaPreview[] = [];
  for (const item of items) {
    if (type === "series" && isStub(item)) continue;
    const p = toPreview(type, item);
    if (p) out.push(p);
  }
  return out;
}

/** The previews of one TMDB result page. */
export function pagePreviews(type: BrowseType, res: TmdbPage | null, page: number): MetaPreview[] {
  if (!res?.results || page > Math.min(res.total_pages ?? TMDB_MAX_PAGE, TMDB_MAX_PAGE)) return [];
  return previews(type, res.results);
}

/** One page (by skip) of the entries a filtered list keeps. */
export async function scannedPage(
  api: TmdbApi,
  type: BrowseType,
  req: TmdbRequest,
  keep: (item: TmdbItem) => boolean,
  skip: number,
  o: ScanOptions,
): Promise<MetaPreview[]> {
  const fetchPage = (page: number) => api.get<TmdbPage>(req.path, { ...req.params, page });
  const kept = await scanPages(fetchPage, keep, skip + TMDB_PAGE_SIZE, o);
  return previews(type, kept.slice(skip, skip + TMDB_PAGE_SIZE));
}

/** The TMDB client for a provider call (null without a key). */
export function tmdbApiFor(ctx: BrowseCtx): TmdbApi | null {
  const key = ctx.keys.tmdb;
  return key ? createTmdbApi(key, { fetch: ctx.fetch, signal: ctx.signal }) : null;
}

export const tmdbCatalogs: CatalogProvider = {
  ids: Object.keys(CATALOG_TTLS),
  async list(q, ctx) {
    const api = tmdbApiFor(ctx);
    const page = pageOf(q.extra.skip);
    if (!api || page > TMDB_MAX_PAGE) return { metas: [] };
    const req = catalogRequest(q, ctx.settings, ctx.now, page);
    if (!req) return { metas: [] };
    const ttlSeconds = CATALOG_TTLS[q.def.id] ?? HOUR;
    if (req.keep) {
      const scan = { first: 5, batch: 5, maxPages: TRENDING_SCAN_PAGES };
      const metas = await scannedPage(api, q.def.type, req, req.keep, q.extra.skip, scan);
      return { metas, ttlSeconds };
    }
    const res = await api.get<TmdbPage>(req.path, req.params);
    return { metas: pagePreviews(q.def.type, res, page), ttlSeconds };
  },
};
