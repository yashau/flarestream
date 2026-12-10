/**
 * TMDB search rows:
 * - fs.search ("Movies", "Series"): TMDB title search, keeping only hits whose title holds
 *   the query's words (up to 3 TMDB pages, paged here by skip). An IMDb id ("tt0133093") as
 *   the query is looked up directly (/find).
 * - fs.people.search ("Movies by Person", "Series by Person"): the person whose name matches
 *   the query (among TMDB's five most popular hits), then their movie or TV credits, cast and
 *   crew, best known first. Two requests; the credits come whole and are paged here.
 * Items carry `tmdb:<id>` ids, like the catalog rows.
 */
import type { BrowseType } from "@shared/browse.ts";
import type { BrowseCtx, CatalogProvider, CatalogQuery, MetaPreview } from "../types.ts";
import {
  isReleased,
  scannedPage,
  tmdbApiFor,
  tmdbPath,
  toPreview,
  type TmdbItem,
} from "./catalogs.ts";
import type { TmdbApi } from "./api.ts";
import type { ScanOptions } from "./scan.ts";

export const SEARCH_TTL_S = 6 * 3600;
/** search result pages read (relevant hits are paged by skip): page 1, then 2 at a time */
export const SEARCH_SCAN: ScanOptions = { first: 1, batch: 2, maxPages: 3 };
export const PEOPLE_TTL_S = 24 * 3600;
/** credits per people-search page */
export const PEOPLE_PAGE_SIZE = 40;
/** most popular person hits considered */
export const PERSON_CANDIDATES = 5;
/** a person counts as well known at this popularity, or with a work this well voted */
const KNOWN_POPULARITY = 2.5;
const KNOWN_WORK_VOTES = 4000;
/** below both of these a hit is ignored */
const MIN_POPULARITY = 1.5;
const MIN_WORK_VOTES = 100;
/** genres of shows a person only visits (news, talk shows): any of them drops the credit */
const GUEST_GENRES = new Set([10763, 10767]);
/** a cast credit as oneself ("Self", "Self - Guest", "Himself", archive footage of oneself) */
const AS_SELF = /^\s*(self|himself|herself|themselves|themself)\b/i;

interface SearchSettings {
  language: string;
  includeAdult: boolean;
  hideUnreleased: boolean;
}

function keep(item: TmdbItem, s: SearchSettings, now: number): boolean {
  if (item.adult && !s.includeAdult) return false;
  return !s.hideUnreleased || isReleased(item, now);
}

// ----- titles -----

interface FindResult {
  movie_results?: TmdbItem[];
  tv_results?: TmdbItem[];
}

async function titleSearch(
  api: TmdbApi,
  type: BrowseType,
  query: string,
  skip: number,
  s: SearchSettings,
  now: number,
): Promise<MetaPreview[]> {
  if (/^tt\d{5,10}$/i.test(query)) {
    if (skip > 0) return [];
    const res = await api.get<FindResult>(`/find/${query.toLowerCase()}`, {
      external_source: "imdb_id",
      language: s.language,
    });
    const items = (type === "movie" ? res?.movie_results : res?.tv_results) ?? [];
    return items.flatMap((i) => toPreview(type, i) ?? []);
  }
  const qw = words(query);
  const req = {
    path: `/search/${tmdbPath(type)}`,
    params: { query, language: s.language, include_adult: s.includeAdult },
  };
  const wanted = (i: TmdbItem) => keep(i, s, now) && titleMatches(qw, i);
  return scannedPage(api, type, req, wanted, skip, SEARCH_SCAN);
}

// ----- title relevance -----

/** Lower-case words (letters/digits of any script), accents removed. */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Scripts written without spaces: a query word may sit inside a title word. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

function wordMatches(word: string, title: readonly string[]): boolean {
  if (UNSPACED.test(word)) return title.join("").includes(word);
  return title.some(
    (t, i) =>
      t.startsWith(word) ||
      // "spiderman" for "Spider-Man"; not from a one-letter elision ("dune" ≠ "d'une")
      (t.length >= 2 && title.slice(i).join("").startsWith(word)),
  );
}

/**
 * Whether a search hit's title (localized or original) holds every query word, each at the
 * start of a title word. TMDB also matches alternative titles and word fragments, which
 * brings in unrelated titles ("dune" → "Le temps d'une paix").
 */
export function titleMatches(query: readonly string[], item: TmdbItem): boolean {
  if (query.length === 0) return true;
  const titles = [item.title, item.name, item.original_title, item.original_name];
  return titles.some((t) => {
    if (!t) return false;
    const title = words(t);
    return query.every((w) => wordMatches(w, title));
  });
}

// ----- people -----

interface PersonHit {
  id: number;
  name?: string;
  popularity?: number;
  known_for?: { vote_count?: number }[];
}

interface Credit extends TmdbItem {
  character?: string;
  job?: string;
}

interface Credits {
  cast?: Credit[];
  crew?: Credit[];
}

/** Lower case, no accents or dots, hyphens as spaces, single spaces. */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\./g, "")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Queries that are not names (digits, punctuation): no people search. */
const NOT_A_NAME = /[:()[\]?!$#@&]|\b\d+\b/;
const SUFFIX = /^(jr|sr|ii|iii|iv|v)$/;

/** Whether a person hit answers the query (its name, give or take a middle initial or suffix). */
export function nameMatches(query: string, hit: PersonHit): boolean {
  const q = normalizeName(query).split(" ").filter(Boolean);
  const p = normalizeName(hit.name ?? "")
    .split(" ")
    .filter(Boolean);
  if (q.length === 0 || p.length === 0) return false;
  const popularity = hit.popularity ?? 0;
  const bestWork = Math.max(0, ...(hit.known_for ?? []).map((w) => w.vote_count ?? 0));
  if (popularity < MIN_POPULARITY && bestWork < MIN_WORK_VOTES) return false;
  const exact = q.join(" ") === p.join(" ");
  const middleInitial =
    p.length === 3 && q.length === 2 && q[0] === p[0] && q[1] === p[2] && p[1]?.length === 1;
  const suffix =
    p.length >= 3 &&
    q.length === p.length - 1 &&
    SUFFIX.test(p[p.length - 1] ?? "") &&
    q.every((w, i) => w === p[i]);
  if (exact || middleInitial || suffix) return true;
  // part of the name ("nolan"): only for well-known people
  const wellKnown = popularity >= KNOWN_POPULARITY || bestWork >= KNOWN_WORK_VOTES;
  return wellKnown && q.every((w) => p.includes(w));
}

/** The person the query names, or null. */
async function findPerson(api: TmdbApi, query: string, s: SearchSettings) {
  if (NOT_A_NAME.test(query)) return null;
  const res = await api.get<{ results?: PersonHit[] }>("/search/person", {
    query,
    language: s.language,
    include_adult: s.includeAdult,
  });
  const hits = [...(res?.results ?? [])]
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
    .slice(0, PERSON_CANDIDATES);
  return hits.find((h) => nameMatches(query, h)) ?? null;
}

/**
 * A cast credit that is an appearance rather than a role: on a talk or news show (often filed
 * as "Talk, Comedy", so one guest genre is enough), as oneself ("Self - Guest", "Himself", the
 * person's own name), only in archive footage, or with no role named at all.
 */
export function isAppearance(c: Credit, personName: string): boolean {
  if ((c.genre_ids ?? []).some((g) => GUEST_GENRES.has(g))) return true;
  const role = (c.character ?? "").trim();
  if (!role || AS_SELF.test(role) || /\barchive footage\b/i.test(role)) return true;
  return normalizeName(role) === normalizeName(personName);
}

/** A person's credits of one type (no appearances), deduplicated and best known first. */
export function rankCredits(
  credits: Credits | null,
  personName: string,
  s: SearchSettings,
  now: number,
): Credit[] {
  const seen = new Map<number, Credit>();
  const add = (c: Credit, cast: boolean) => {
    if (!c?.id || seen.has(c.id) || !keep(c, s, now)) return;
    if (cast ? isAppearance(c, personName) : (c.genre_ids ?? []).some((g) => GUEST_GENRES.has(g)))
      return;
    seen.set(c.id, c);
  };
  for (const c of credits?.cast ?? []) add(c, true);
  for (const c of credits?.crew ?? []) add(c, false);
  return [...seen.values()].sort(
    (a, b) =>
      (b.vote_count ?? 0) - (a.vote_count ?? 0) || (b.popularity ?? 0) - (a.popularity ?? 0),
  );
}

async function peopleSearch(
  api: TmdbApi,
  type: BrowseType,
  query: string,
  skip: number,
  s: SearchSettings,
  now: number,
): Promise<MetaPreview[]> {
  const person = await findPerson(api, query, s);
  if (!person) return [];
  const credits = await api.get<Credits>(`/person/${person.id}/${tmdbPath(type)}_credits`, {
    language: s.language,
  });
  return rankCredits(credits, person.name ?? query, s, now)
    .slice(skip, skip + PEOPLE_PAGE_SIZE)
    .flatMap((c) => {
      const p = toPreview(type, c);
      if (!p) return [];
      const role = c.character ? `As ${c.character}` : c.job;
      return p.description || !role ? [p] : [{ ...p, description: role }];
    });
}

// ----- providers -----

async function run(
  q: CatalogQuery,
  ctx: BrowseCtx,
  search: typeof titleSearch,
  ttlSeconds: number,
) {
  const api = tmdbApiFor(ctx);
  const query = q.extra.search;
  if (!api || !query) return { metas: [] };
  const metas = await search(api, q.def.type, query, q.extra.skip, ctx.settings, ctx.now);
  return { metas, ttlSeconds };
}

export const tmdbSearch: CatalogProvider = {
  ids: ["fs.search"],
  list: (q, ctx) => run(q, ctx, titleSearch, SEARCH_TTL_S),
};

export const tmdbPeopleSearch: CatalogProvider = {
  ids: ["fs.people.search"],
  list: (q, ctx) => run(q, ctx, peopleSearch, PEOPLE_TTL_S),
};
