/**
 * Kitsu (keyless JSON:API, https://kitsu.io/api/edge): fallback catalogs and search, episode
 * lists and details for meta, and the MyAnimeList / AniList → Kitsu id lookup (GET /mappings
 * filtered by site and a comma list of ids: up to KITSU_PAGE ids per request).
 */
import { ANIME_GENRES, type BrowseType } from "@shared/browse.ts";
import { KITSU_API } from "../../anime/ids.ts";
import { settledWithLimit } from "../../lib/http.ts";
import type { BrowseCtx } from "../types.ts";
import { idNum, plainText, yearOf, type AnimeItem, type AnimeKind } from "./item.ts";
import { animeJson } from "./store.ts";

/** Kitsu's largest page */
export const KITSU_PAGE = 20;
/** most episode pages read for one meta (KITSU_PAGE episodes each) */
export const KITSU_EPISODE_PAGES = 5;
const HEADERS = { accept: "application/vnd.api+json" };
type FetchCtx = Pick<BrowseCtx, "fetch" | "signal" | "now">;

interface KitsuImage {
  tiny?: string;
  small?: string;
  medium?: string;
  large?: string;
  original?: string;
}

export interface KitsuAnime {
  id?: string;
  /** genres from its categories (kitsuAnime) */
  genres?: string[];
  /** its MyAnimeList id, from its mappings (kitsuAnime) */
  malId?: number | null;
  attributes?: {
    canonicalTitle?: string | null;
    titles?: Record<string, string | null | undefined>;
    abbreviatedTitles?: string[] | null;
    /** G, PG, R, R18 */
    ageRating?: string | null;
    /** e.g. "Teens 13 or older", "Violence, Profanity" */
    ageRatingGuide?: string | null;
    /** the next episode's air time (ISO), for airing shows */
    nextRelease?: string | null;
    synopsis?: string | null;
    subtype?: string | null;
    status?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    episodeCount?: number | null;
    episodeLength?: number | null;
    posterImage?: KitsuImage | null;
    coverImage?: KitsuImage | null;
    youtubeVideoId?: string | null;
  };
}

export interface KitsuEpisode {
  number: number;
  title?: string;
  overview?: string;
  airdate?: string;
  thumbnail?: string;
  length?: number;
}

export function kitsuKind(subtype: string | null | undefined): AnimeKind {
  switch ((subtype ?? "").toLowerCase()) {
    case "movie":
      return "movie";
    case "tv":
    case "ona":
      return "series";
    case "ova":
    case "special":
      return "special";
    default:
      return "other";
  }
}

/** Kitsu's English title, else "". */
function englishTitle(a: KitsuAnime): string {
  const t = a.attributes?.titles;
  return (t?.en || t?.en_us || "").trim();
}

/** English, else Kitsu's canonical title, else the romaji (en_jp). */
export function kitsuTitle(a: KitsuAnime): string {
  const t = a.attributes;
  return (englishTitle(a) || t?.canonicalTitle || t?.titles?.en_jp || "").trim();
}

export function fromKitsu(a: KitsuAnime, malId: number | null = null): AnimeItem {
  const t = a.attributes;
  const poster = t?.posterImage?.large ?? t?.posterImage?.medium ?? t?.posterImage?.original;
  const background = t?.coverImage?.large ?? t?.coverImage?.original;
  const description = plainText(t?.synopsis);
  return {
    kitsuId: idNum(a.id),
    malId,
    title: kitsuTitle(a),
    ...(englishTitle(a) ? {} : { romaji: true }),
    titles: [
      ...new Set(
        [
          t?.canonicalTitle,
          ...Object.values(t?.titles ?? {}),
          ...(t?.abbreviatedTitles ?? []),
        ].flatMap((s) => (s?.trim() ? [s.trim()] : [])),
      ),
    ],
    kind: kitsuKind(t?.subtype),
    ...(poster ? { poster } : {}),
    ...(background ? { background } : {}),
    ...(description ? { description } : {}),
    year: yearOf(t?.startDate),
  };
}

async function get<T>(ctx: FetchCtx, path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${KITSU_API}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return animeJson<T>(ctx, url.toString(), "Kitsu", { headers: HEADERS });
}

const subtypes = (type: BrowseType, search: boolean) =>
  type === "movie" ? "movie" : search ? "TV,ONA,OVA,special" : "TV,ONA";

/** Kitsu category slugs of the manifest's genres. */
export const KITSU_CATEGORY: Record<(typeof ANIME_GENRES)[number], string> = {
  Action: "action",
  Adventure: "adventure",
  Comedy: "comedy",
  Drama: "drama",
  Ecchi: "ecchi",
  Fantasy: "fantasy",
  Horror: "horror",
  "Mahou Shoujo": "magical-girl",
  Mecha: "mecha",
  Music: "music",
  Mystery: "mystery",
  Psychological: "psychological",
  Romance: "romance",
  "Sci-Fi": "science-fiction",
  "Slice of Life": "slice-of-life",
  Sports: "sports",
  Supernatural: "supernatural",
  Thriller: "thriller",
};

/**
 * Kitsu lists, optionally of one category. (Kitsu's /trending/anime is left out: it is a
 * near-static all-time list.)
 */
export type KitsuList = { category?: string } & (
  | {
      kind: "status";
      status: "current" | "upcoming";
      sort: "-userCount" | "-averageRating";
      /** only shows that started in this year or later */
      since?: number;
    }
  | { kind: "season"; season: string; year: number }
  | { kind: "top" }
  | { kind: "search"; text: string }
);

/** A list row (include=mappings): its mappings' ids (in the answer's `included`). */
type KitsuListRow = KitsuAnime & {
  relationships?: { mappings?: { data?: { type?: string; id?: string }[] | null } | null };
};

/** The MyAnimeList id of each anime of a list answered with include=mappings. */
function malIdsOf(data: KitsuListRow[], included: Included[]): (number | null)[] {
  const mal = new Map<string, number | null>();
  for (const i of included) {
    if (i.type === "mappings" && i.id && i.attributes?.externalSite === "myanimelist/anime") {
      mal.set(i.id, idNum(i.attributes.externalId));
    }
  }
  return data.map((a) => {
    const refs = a.relationships?.mappings?.data ?? [];
    for (const r of refs) {
      const id = r.id ? mal.get(r.id) : undefined;
      if (id) return id;
    }
    return null;
  });
}

/** One page (KITSU_PAGE items) of a Kitsu list, with each item's MyAnimeList id. */
export async function kitsuList(
  ctx: FetchCtx,
  list: KitsuList,
  type: BrowseType,
  offset: number,
): Promise<AnimeItem[]> {
  const p: Record<string, string> = {
    "filter[subtype]": subtypes(type, list.kind === "search"),
    "page[limit]": String(KITSU_PAGE),
    "page[offset]": String(offset),
    include: "mappings",
    "fields[mappings]": "externalSite,externalId",
  };
  if (list.kind === "status") Object.assign(p, { "filter[status]": list.status, sort: list.sort });
  if (list.kind === "status" && list.since) p["filter[year]"] = `${list.since}..`;
  if (list.kind === "season") {
    Object.assign(p, {
      "filter[season]": list.season.toLowerCase(),
      "filter[seasonYear]": String(list.year),
      sort: "-userCount",
    });
  }
  if (list.kind === "top") p.sort = "ratingRank";
  if (list.kind === "search") p["filter[text]"] = list.text;
  if (list.category) p["filter[categories]"] = list.category;
  const body = await get<{ data?: KitsuListRow[]; included?: Included[] }>(ctx, "/anime", p);
  const data = Array.isArray(body?.data) ? body.data : [];
  const malIds = malIdsOf(data, Array.isArray(body?.included) ? body.included : []);
  return data.map((a, i) => fromKitsu(a, malIds[i] ?? null));
}

/** Kitsu category titles that name a genre → the genre (as the manifest names it). */
const GENRE_OF: Record<string, string> = {
  ...Object.fromEntries(ANIME_GENRES.map((g) => [g.toLowerCase(), g])),
  "science fiction": "Sci-Fi",
  "magical girl": "Mahou Shoujo",
  psychological: "Psychological",
};

/** The genres among Kitsu categories (Kitsu also tags themes such as "Elf": left out). */
export function kitsuGenres(categories: readonly string[]): string[] {
  const out = categories
    .map((c) => GENRE_OF[c.trim().toLowerCase()])
    .filter((g) => g !== undefined);
  return [...new Set(out)];
}

interface Included {
  type?: string;
  id?: string;
  attributes?: { title?: string; externalSite?: string; externalId?: string };
}

/** A Kitsu entry with its genres (categories) and MyAnimeList id (mappings): one request. */
export async function kitsuAnime(ctx: FetchCtx, kitsuId: number): Promise<KitsuAnime | null> {
  const body = await get<{ data?: KitsuAnime; included?: Included[] }>(ctx, `/anime/${kitsuId}`, {
    include: "categories,mappings",
    "fields[categories]": "title",
    "fields[mappings]": "externalSite,externalId",
  });
  if (!body?.data) return null;
  const included = body.included ?? [];
  const titles = included
    .filter((i) => i.type === "categories")
    .map((i) => i.attributes?.title ?? "");
  const mal = included.find(
    (i) => i.type === "mappings" && i.attributes?.externalSite === "myanimelist/anime",
  );
  return {
    ...body.data,
    genres: kitsuGenres(titles),
    malId: idNum(mal?.attributes?.externalId),
  };
}

/** most characters a meta lists */
export const MAX_CAST = 12;

/** One character of an anime with its Japanese voice actor (the cast of an anime meta). */
export interface AnimeCredit {
  /** the voice actor, else the character */
  name: string;
  character: string;
  photo?: string;
}

interface CastingRow {
  relationships?: {
    character?: { data?: { id?: string } | null };
    person?: { data?: { id?: string } | null };
  };
}

interface CastIncluded {
  id?: string;
  type?: string;
  attributes?: {
    canonicalName?: string | null;
    name?: string | null;
    image?: { original?: string; large?: string } | null;
  };
}

/**
 * The featured characters with their Japanese voice actors (GET /castings, one request).
 * Kitsu stopped adding characters around 2018: newer shows have none ([]).
 */
export async function kitsuCast(ctx: FetchCtx, kitsuId: number): Promise<AnimeCredit[]> {
  const body = await get<{ data?: CastingRow[]; included?: CastIncluded[] }>(ctx, "/castings", {
    "filter[media_type]": "Anime",
    "filter[media_id]": String(kitsuId),
    "filter[is_character]": "true",
    "filter[language]": "Japanese",
    sort: "-featured",
    "page[limit]": String(MAX_CAST),
    include: "character,person",
    "fields[castings]": "featured,character,person",
    "fields[characters]": "canonicalName,image",
    "fields[people]": "name",
  });
  const byKey = new Map((body?.included ?? []).map((i) => [`${i.type}:${i.id}`, i]));
  const out: AnimeCredit[] = [];
  const seen = new Set<string>();
  for (const row of body?.data ?? []) {
    const c = byKey.get(`characters:${row.relationships?.character?.data?.id}`)?.attributes;
    const character = c?.canonicalName?.trim();
    if (!character || seen.has(character)) continue;
    seen.add(character);
    const actor = byKey.get(`people:${row.relationships?.person?.data?.id}`)?.attributes?.name;
    const photo = c?.image?.large ?? c?.image?.original;
    out.push({ name: actor?.trim() || character, character, ...(photo ? { photo } : {}) });
  }
  return out;
}

interface EpisodeRow {
  attributes?: {
    number?: number | null;
    canonicalTitle?: string | null;
    titles?: Record<string, string | null | undefined> | null;
    synopsis?: string | null;
    airdate?: string | null;
    length?: number | null;
    thumbnail?: { original?: string } | null;
  };
}

function episodeOf(row: EpisodeRow): KitsuEpisode | null {
  const a = row.attributes;
  const number = idNum(a?.number);
  if (!number) return null;
  const overview = plainText(a?.synopsis);
  const title = (a?.titles?.en || a?.titles?.en_us || a?.canonicalTitle || "").trim();
  return {
    number,
    ...(title ? { title } : {}),
    ...(overview ? { overview } : {}),
    ...(a?.airdate ? { airdate: a.airdate } : {}),
    ...(a?.thumbnail?.original ? { thumbnail: a.thumbnail.original } : {}),
    ...(a?.length ? { length: a.length } : {}),
  };
}

const EPISODE_FIELDS = "number,canonicalTitle,titles,synopsis,airdate,length,thumbnail";

/** Kitsu's episodes of an entry; `complete`: every page asked for came back. */
export interface KitsuEpisodes {
  episodes: KitsuEpisode[];
  complete: boolean;
}

/**
 * Episode details of a Kitsu entry: the first page, then up to KITSU_EPISODE_PAGES pages in
 * all: the following ones, or for a long runner the newest ones.
 */
export async function kitsuEpisodes(ctx: FetchCtx, kitsuId: number): Promise<KitsuEpisodes> {
  const page = (offset: number) =>
    get<{ data?: EpisodeRow[]; meta?: { count?: number } }>(ctx, `/anime/${kitsuId}/episodes`, {
      "fields[episodes]": EPISODE_FIELDS,
      sort: "number",
      "page[limit]": String(KITSU_PAGE),
      "page[offset]": String(offset),
    });
  const first = await page(0);
  const rows = [...(first?.data ?? [])];
  const count = Number(first?.meta?.count ?? rows.length);
  const pages = Math.ceil(count / KITSU_PAGE);
  let complete = true;
  if (pages > 1) {
    const start = pages > KITSU_EPISODE_PAGES ? pages - (KITSU_EPISODE_PAGES - 1) : 1;
    const offsets: number[] = [];
    for (let p = start; p < pages && offsets.length < KITSU_EPISODE_PAGES - 1; p++) {
      offsets.push(p * KITSU_PAGE);
    }
    const more = await settledWithLimit(offsets, 4, page);
    for (const r of more) {
      if (r.status === "fulfilled") rows.push(...(r.value?.data ?? []));
      else complete = false;
    }
  }
  const episodes = rows.map(episodeOf).filter((e): e is KitsuEpisode => e !== null);
  return { episodes, complete };
}

export type MappingSite = "myanimelist/anime" | "anilist/anime";

interface MappingRow {
  attributes?: { externalSite?: string; externalId?: string };
  relationships?: { item?: { data?: { type?: string; id?: string } } };
}

export interface KitsuIdLookup {
  /** external id → Kitsu id (absent: Kitsu has no such mapping, or its request failed) */
  ids: Map<number, number>;
  /** false: a request failed, so a missing id may still exist */
  complete: boolean;
}

/** Kitsu ids of MyAnimeList / AniList ids. */
export async function kitsuIdsFor(
  ctx: FetchCtx,
  site: MappingSite,
  ids: readonly number[],
): Promise<KitsuIdLookup> {
  const out = new Map<number, number>();
  const unique = [...new Set(ids)];
  const chunks: number[][] = [];
  for (let i = 0; i < unique.length; i += KITSU_PAGE) chunks.push(unique.slice(i, i + KITSU_PAGE));
  const results = await settledWithLimit(chunks, 3, (chunk) =>
    get<{ data?: MappingRow[] }>(ctx, "/mappings", {
      "filter[externalSite]": site,
      "filter[externalId]": chunk.join(","),
      "page[limit]": String(KITSU_PAGE),
      // the item linkage (the Kitsu id) is only sent with the item included
      include: "item",
      "fields[anime]": "slug",
    }),
  );
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const row of r.value?.data ?? []) {
      const ext = idNum(row.attributes?.externalId);
      const item = row.relationships?.item?.data;
      const kitsu = item?.type === "anime" ? idNum(item.id) : null;
      if (ext && kitsu && !out.has(ext)) out.set(ext, kitsu);
    }
  }
  return { ids: out, complete: results.every((r) => r.status === "fulfilled") };
}
