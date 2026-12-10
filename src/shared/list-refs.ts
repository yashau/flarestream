/**
 * List-slot references: what a person may type when binding "My List 1–3" (src/shared/browse.ts
 * `slots`), parsed the same way when saving (validation) and when serving (the Worker's lists
 * module). Pure functions, shared by the Worker and the admin UI.
 *
 * - mdblist: a list id ("12345"), "user/list-slug", or https://mdblist.com/lists/user/list-slug
 * - tmdb-list: a list id ("8136") or https://www.themoviedb.org/list/8136-name
 * - tmdb-collection: a collection id ("10") or https://www.themoviedb.org/collection/10-name
 *   (movies only)
 * - tmdb-discover: a TMDB discover query ("with_genres=28&sort_by=vote_average.desc"), with or
 *   without a leading "?" or a URL around it; only the whitelisted parameters below
 */
import type { BrowseType, ListSource } from "./browse.ts";

export type ParsedListRef =
  | { source: "mdblist"; /** "12345" or "user/slug" (the API path under /lists/) */ list: string }
  | { source: "tmdb-list"; id: number }
  | { source: "tmdb-collection"; id: number }
  | { source: "tmdb-discover"; params: Record<string, string> };

export type ListRefResult = { ok: true; ref: ParsedListRef } | { ok: false; error: string };

const MDBLIST_HOSTS = new Set(["mdblist.com", "www.mdblist.com"]);
const TMDB_HOSTS = new Set(["themoviedb.org", "www.themoviedb.org"]);
const SLUG = /^[A-Za-z0-9._~-]{1,100}$/;
const ID = /^\d{1,10}$/;
/** discover values: ids, "|"/"," lists, dates, decimals, sort orders */
const DISCOVER_VALUE = /^[A-Za-z0-9._,|:-]{1,200}$/;

/** TMDB /discover parameters a slot may set, for both types. */
export const DISCOVER_COMMON_PARAMS = [
  "sort_by",
  "vote_average.gte",
  "vote_average.lte",
  "vote_count.gte",
  "vote_count.lte",
  "watch_region",
  "with_watch_monetization_types",
  "with_watch_providers",
  "without_watch_providers",
  "with_genres",
  "without_genres",
  "with_companies",
  "without_companies",
  "with_keywords",
  "without_keywords",
  "with_origin_country",
  "with_original_language",
  "with_runtime.gte",
  "with_runtime.lte",
] as const;

export const DISCOVER_MOVIE_PARAMS = [
  ...DISCOVER_COMMON_PARAMS,
  "certification",
  "certification.gte",
  "certification.lte",
  "certification_country",
  "primary_release_year",
  "primary_release_date.gte",
  "primary_release_date.lte",
  "release_date.gte",
  "release_date.lte",
  "region",
  "with_cast",
  "with_crew",
  "with_people",
  "with_release_type",
  "year",
] as const;

export const DISCOVER_SERIES_PARAMS = [
  ...DISCOVER_COMMON_PARAMS,
  "air_date.gte",
  "air_date.lte",
  "first_air_date_year",
  "first_air_date.gte",
  "first_air_date.lte",
  "include_null_first_air_dates",
  "screened_theatrically",
  "timezone",
  "with_networks",
  "with_status",
  "with_type",
] as const;

export const discoverParams = (type: BrowseType): readonly string[] =>
  type === "movie" ? DISCOVER_MOVIE_PARAMS : DISCOVER_SERIES_PARAMS;

/** MDBList list sort fields (a slot's `sort`: "field" or "field.asc|desc"). */
export const MDBLIST_SORTS = [
  "rank",
  "score",
  "usort",
  "score_average",
  "released",
  "releasedigital",
  "imdbrating",
  "imdbvotes",
  "last_air_date",
  "imdbpopular",
  "tmdbpopular",
  "rogerebert",
  "rtomatoes",
  "rtaudience",
  "metacritic",
  "myanimelist",
  "letterrating",
  "lettervotes",
  "budget",
  "revenue",
  "runtime",
  "title",
  "added",
  "random",
] as const;

export interface ParsedSort {
  field: string;
  order: "asc" | "desc" | null;
}

/** A slot's sort as field + order, or null when it is not "field" / "field.asc|desc". */
export function parseSort(sort: string): ParsedSort | null {
  const m = /^([a-z_]{1,30})(?:\.(asc|desc))?$/.exec(sort.trim());
  if (!m?.[1]) return null;
  const order = m[2] === "asc" || m[2] === "desc" ? m[2] : null;
  return { field: m[1], order };
}

function asUrl(ref: string): URL | null {
  if (!/^https?:\/\//i.test(ref)) return null;
  try {
    return new URL(ref);
  } catch {
    return null;
  }
}

function parseMdblist(ref: string): ListRefResult {
  const url = asUrl(ref);
  let path = ref;
  if (url) {
    if (!MDBLIST_HOSTS.has(url.hostname.toLowerCase())) {
      return { ok: false, error: "Not an mdblist.com link." };
    }
    const m = /^\/lists\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
    if (!m?.[1] || !m[2]) {
      return { ok: false, error: "Use a list link like https://mdblist.com/lists/user/list-name." };
    }
    path = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
  }
  if (ID.test(path)) return { ok: true, ref: { source: "mdblist", list: path } };
  const [user, slug, ...rest] = path.split("/");
  if (rest.length === 0 && user && slug && SLUG.test(user) && SLUG.test(slug)) {
    if (user === "official" || slug === "external") {
      return { ok: false, error: "Official and external MDBList lists are not supported." };
    }
    return { ok: true, ref: { source: "mdblist", list: `${user}/${slug}` } };
  }
  return { ok: false, error: "Enter an MDBList list id, user/list-name or list link." };
}

function parseTmdbId(ref: string, kind: "list" | "collection"): number | null {
  const url = asUrl(ref);
  let raw = ref;
  if (url) {
    if (!TMDB_HOSTS.has(url.hostname.toLowerCase())) return null;
    const m = new RegExp(`^/(?:[a-z]{2}(?:-[A-Z]{2})?/)?${kind}/(\\d{1,10})(?:-[^/]*)?/?$`).exec(
      url.pathname,
    );
    if (!m?.[1]) return null;
    raw = m[1];
  }
  if (!ID.test(raw)) return null;
  const n = Number(raw);
  return n > 0 ? n : null;
}

function parseDiscover(ref: string, type: BrowseType): ListRefResult {
  const url = asUrl(ref);
  const query = url ? url.search : ref.replace(/^\?/, "");
  const allowed = new Set(discoverParams(type));
  const params: Record<string, string> = {};
  const unknown: string[] = [];
  for (const [k, v] of new URLSearchParams(query)) {
    const value = v.trim();
    if (!value) continue;
    if (!allowed.has(k)) {
      unknown.push(k);
      continue;
    }
    if (!DISCOVER_VALUE.test(value)) return { ok: false, error: `Invalid value for ${k}.` };
    params[k] = value;
  }
  if (unknown.length > 0) {
    return { ok: false, error: `Not allowed for ${type} discover: ${unknown.join(", ")}.` };
  }
  if (Object.keys(params).length === 0) {
    return { ok: false, error: "Enter a TMDB discover query, e.g. with_genres=28." };
  }
  return { ok: true, ref: { source: "tmdb-discover", params } };
}

/** Parses a slot reference for its source and type. */
export function parseListRef(source: ListSource, ref: string, type: BrowseType): ListRefResult {
  const r = ref.trim();
  switch (source) {
    case "mdblist":
      return parseMdblist(r);
    case "tmdb-list": {
      const id = parseTmdbId(r, "list");
      return id
        ? { ok: true, ref: { source, id } }
        : { ok: false, error: "Enter a TMDB list id or link (themoviedb.org/list/…)." };
    }
    case "tmdb-collection": {
      if (type !== "movie") return { ok: false, error: "TMDB collections hold movies only." };
      const id = parseTmdbId(r, "collection");
      return id
        ? { ok: true, ref: { source, id } }
        : { ok: false, error: "Enter a TMDB collection id or link (themoviedb.org/collection/…)." };
    }
    case "tmdb-discover":
      return parseDiscover(r, type);
  }
}

/** Why a slot's `sort` is not valid for its source (null: fine or absent). */
export function sortProblem(source: ListSource, sort: string | undefined): string | null {
  if (sort === undefined || sort.trim() === "" || sort.trim() === "default") return null;
  const s = parseSort(sort);
  switch (source) {
    case "mdblist":
      return s && (MDBLIST_SORTS as readonly string[]).includes(s.field)
        ? null
        : `Unknown MDBList sort; use one of ${MDBLIST_SORTS.join(", ")} (optionally .asc/.desc).`;
    case "tmdb-collection":
      return s?.field === "release" ? null : "Collections sort by release.asc or release.desc.";
    case "tmdb-discover":
      return s && DISCOVER_VALUE.test(sort.trim()) ? null : "Use a TMDB sort_by value.";
    case "tmdb-list":
      return "TMDB lists keep their own order.";
  }
}

/** Why a slot binding is invalid (null: valid). */
export function listSlotProblem(slot: {
  type: BrowseType;
  source: ListSource;
  ref: string;
  sort?: string | undefined;
}): string | null {
  const parsed = parseListRef(slot.source, slot.ref, slot.type);
  if (!parsed.ok) return parsed.error;
  return sortProblem(slot.source, slot.sort);
}
