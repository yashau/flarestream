/**
 * MyAnimeList: the official API v2 (https://api.myanimelist.net/v2, header X-MAL-CLIENT-ID)
 * when the optional MAL_CLIENT_ID secret is set, else Jikan v4 (https://api.jikan.moe/v4,
 * keyless; 3 requests/s and 60/min, shared by every Cloudflare tenant: callers cache hard).
 * Filtered lists (genre, status, order), characters and episode lists exist on Jikan only.
 */
import type { ANIME_GENRES, BrowseType } from "@shared/browse.ts";
import type { BrowseCtx } from "../types.ts";
import { idNum, plainText, yearOf, type AnimeItem, type AnimeKind } from "./item.ts";
import { animeJson } from "./store.ts";

export const MAL_API = "https://api.myanimelist.net/v2";
export const JIKAN_API = "https://api.jikan.moe/v4";
const MAL_FIELDS = "alternative_titles,start_date,synopsis,genres,media_type,main_picture";
type FetchCtx = Pick<BrowseCtx, "fetch" | "signal" | "now">;
type JikanCtx = FetchCtx & Pick<BrowseCtx, "kv">;
type AnimeGenre = (typeof ANIME_GENRES)[number];

/** MyAnimeList's genre (and theme) ids of the manifest's genres ("Thriller" is "Suspense"). */
export const MAL_GENRE_IDS: Record<AnimeGenre, number> = {
  Action: 1,
  Adventure: 2,
  Comedy: 4,
  Drama: 8,
  Ecchi: 9,
  Fantasy: 10,
  Horror: 14,
  "Mahou Shoujo": 66,
  Mecha: 18,
  Music: 19,
  Mystery: 7,
  Psychological: 40,
  Romance: 22,
  "Sci-Fi": 24,
  "Slice of Life": 36,
  Sports: 30,
  Supernatural: 37,
  Thriller: 41,
};

export type MalList =
  | { kind: "airing" }
  | { kind: "season"; season: string; year: number }
  | { kind: "top" }
  | { kind: "upcoming" }
  | { kind: "search"; text: string };

/** A Jikan /anime query (Jikan only): by status, genre and first air date, in an order. */
export interface JikanQuery {
  status?: "airing" | "upcoming";
  orderBy: "members" | "score";
  genre?: number;
  /** YYYY-MM-DD: started on or after */
  startDate?: string;
}

export function malKind(mediaType: string | null | undefined): AnimeKind {
  switch ((mediaType ?? "").toLowerCase().replace(/\s+/g, "_")) {
    case "movie":
      return "movie";
    case "tv":
    case "ona":
      return "series";
    case "ova":
    case "special":
    case "tv_special":
      return "special";
    default:
      return "other";
  }
}

const texts = (values: (string | null | undefined)[]) => [
  ...new Set(values.map((v) => v?.trim() ?? "").filter(Boolean)),
];

interface MalNode {
  id?: number;
  title?: string;
  alternative_titles?: { en?: string | null; ja?: string | null; synonyms?: string[] } | null;
  main_picture?: { medium?: string; large?: string } | null;
  synopsis?: string | null;
  start_date?: string | null;
  media_type?: string | null;
  genres?: { name?: string }[] | null;
}

function fromMal(n: MalNode): AnimeItem {
  const poster = n.main_picture?.large ?? n.main_picture?.medium;
  const description = plainText(n.synopsis);
  const alt = n.alternative_titles;
  return {
    kitsuId: null,
    malId: idNum(n.id),
    title: (alt?.en || n.title || "").trim(),
    titles: texts([n.title, alt?.ja, ...(alt?.synonyms ?? [])]),
    kind: malKind(n.media_type),
    ...(poster ? { poster } : {}),
    ...(description ? { description } : {}),
    year: yearOf(n.start_date),
    genres: (n.genres ?? []).map((g) => g.name ?? "").filter((g) => g && g !== "Hentai"),
  };
}

/** One page of a list from the official API. */
export async function malList(
  ctx: FetchCtx,
  clientId: string,
  list: MalList,
  type: BrowseType,
  offset: number,
  limit: number,
  includeAdult: boolean,
): Promise<AnimeItem[]> {
  let url: URL;
  if (list.kind === "season") {
    url = new URL(`${MAL_API}/anime/season/${list.year}/${list.season.toLowerCase()}`);
    url.searchParams.set("sort", "anime_num_list_users");
  } else if (list.kind === "search") {
    url = new URL(`${MAL_API}/anime`);
    url.searchParams.set("q", list.text);
  } else {
    url = new URL(`${MAL_API}/anime/ranking`);
    const ranking = list.kind === "top" ? (type === "movie" ? "movie" : "tv") : list.kind;
    url.searchParams.set("ranking_type", ranking);
  }
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("fields", MAL_FIELDS);
  if (includeAdult) url.searchParams.set("nsfw", "true");
  const body = await animeJson<{ data?: { node?: MalNode }[] }>(ctx, url.toString(), "MAL", {
    headers: { "X-MAL-CLIENT-ID": clientId },
    secrets: [clientId],
  });
  return (body?.data ?? []).map((d) => fromMal(d.node ?? {}));
}

interface JikanAnime {
  mal_id?: number;
  title?: string;
  title_english?: string | null;
  title_japanese?: string | null;
  title_synonyms?: string[] | null;
  images?: { jpg?: { large_image_url?: string; image_url?: string } } | null;
  synopsis?: string | null;
  type?: string | null;
  year?: number | null;
  aired?: { from?: string | null } | null;
  genres?: { name?: string }[] | null;
}

function fromJikan(a: JikanAnime): AnimeItem {
  const poster = a.images?.jpg?.large_image_url ?? a.images?.jpg?.image_url;
  const description = plainText(a.synopsis?.replace(/\[Written by MAL Rewrite\]/g, ""));
  return {
    kitsuId: null,
    malId: idNum(a.mal_id),
    title: (a.title_english || a.title || "").trim(),
    titles: texts([a.title, a.title_japanese, ...(a.title_synonyms ?? [])]),
    kind: malKind(a.type),
    ...(poster ? { poster } : {}),
    ...(description ? { description } : {}),
    year: a.year ?? yearOf(a.aired?.from),
    genres: (a.genres ?? []).map((g) => g.name ?? "").filter(Boolean),
  };
}

async function jikanPage(ctx: JikanCtx, url: URL, page: number, limit: number, adult: boolean) {
  url.searchParams.set("page", String(page));
  url.searchParams.set("limit", String(limit));
  if (!adult) url.searchParams.set("sfw", "true");
  const body = await animeJson<{ data?: JikanAnime[] }>(ctx, url.toString(), "Jikan", {
    shareDown: ctx.kv,
  });
  return (body?.data ?? []).map(fromJikan);
}

/** One page of a list from Jikan (pages of `limit`, numbered from 1). */
export function jikanList(
  ctx: JikanCtx,
  list: MalList,
  type: BrowseType,
  page: number,
  limit: number,
  includeAdult: boolean,
): Promise<AnimeItem[]> {
  let url: URL;
  const jikanType = type === "movie" ? "movie" : "tv";
  if (list.kind === "season") {
    url = new URL(`${JIKAN_API}/seasons/${list.year}/${list.season.toLowerCase()}`);
    url.searchParams.set("filter", jikanType);
  } else if (list.kind === "search") {
    url = new URL(`${JIKAN_API}/anime`);
    url.searchParams.set("q", list.text);
    url.searchParams.set("order_by", "members");
    url.searchParams.set("sort", "desc");
    if (type === "movie") url.searchParams.set("type", "movie");
  } else {
    url = new URL(`${JIKAN_API}/top/anime`);
    url.searchParams.set("type", jikanType);
    if (list.kind !== "top") url.searchParams.set("filter", list.kind);
  }
  return jikanPage(ctx, url, page, limit, includeAdult);
}

/** One page of a Jikan /anime query, most members (or best score) first. */
export function jikanQuery(
  ctx: JikanCtx,
  q: JikanQuery,
  type: BrowseType,
  page: number,
  limit: number,
  includeAdult: boolean,
): Promise<AnimeItem[]> {
  const url = new URL(`${JIKAN_API}/anime`);
  url.searchParams.set("type", type === "movie" ? "movie" : "tv");
  if (q.status) url.searchParams.set("status", q.status);
  if (q.genre) url.searchParams.set("genres", String(q.genre));
  if (q.startDate) url.searchParams.set("start_date", q.startDate);
  url.searchParams.set("order_by", q.orderBy);
  url.searchParams.set("sort", "desc");
  return jikanPage(ctx, url, page, limit, includeAdult);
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

interface JikanCharacter {
  character?: { name?: string; images?: { jpg?: { image_url?: string } } };
  role?: string;
  voice_actors?: { person?: { name?: string }; language?: string }[];
}

/** "Elric, Edward" → "Edward Elric" (MyAnimeList lists family name first, with a comma). */
export function displayName(name: string | undefined): string {
  const n = (name ?? "").trim();
  const m = /^([^,]+),\s*(.+)$/.exec(n);
  return m ? `${m[2]} ${m[1]}` : n;
}

/** Main characters first, from Jikan (GET /anime/<mal id>/characters, keyless). */
export async function jikanCast(ctx: JikanCtx, malId: number): Promise<AnimeCredit[]> {
  const body = await animeJson<{ data?: JikanCharacter[] }>(
    ctx,
    `${JIKAN_API}/anime/${malId}/characters`,
    "Jikan",
    { shareDown: ctx.kv },
  );
  const rows = [...(body?.data ?? [])].sort(
    (a, b) => Number(b.role === "Main") - Number(a.role === "Main"),
  );
  const out: AnimeCredit[] = [];
  for (const r of rows) {
    const character = displayName(r.character?.name);
    if (!character) continue;
    const actor = displayName(r.voice_actors?.find((v) => v.language === "Japanese")?.person?.name);
    const image = r.character?.images?.jpg?.image_url;
    // MyAnimeList's "no picture" placeholder is not a photo
    const photo = image && !/questionmark/i.test(image) ? image : undefined;
    out.push({ name: actor || character, character, ...(photo ? { photo } : {}) });
    if (out.length >= MAX_CAST) break;
  }
  return out;
}

interface EpisodesPage {
  data?: { mal_id?: number; aired?: string | null }[];
  pagination?: { last_visible_page?: number };
}

/**
 * How many episodes have aired, from MyAnimeList's episode list (GET /anime/<id>/episodes,
 * 100 a page; MyAnimeList lists an episode once it airs): the highest number on the last
 * page that is not dated later than now. Null when MyAnimeList lists none.
 */
export async function jikanAiredCount(ctx: JikanCtx, malId: number): Promise<number | null> {
  const page = (n: number) =>
    animeJson<EpisodesPage>(ctx, `${JIKAN_API}/anime/${malId}/episodes?page=${n}`, "Jikan", {
      shareDown: ctx.kv,
    });
  const first = await page(1);
  const last = Math.max(1, Math.floor(Number(first?.pagination?.last_visible_page) || 1));
  const rows = (last > 1 ? await page(last) : first)?.data ?? [];
  let count = 0;
  for (const r of rows) {
    const n = idNum(r.mal_id);
    const at = r.aired ? Date.parse(r.aired) : NaN;
    if (n && !(at > ctx.now)) count = Math.max(count, n);
  }
  return count || null;
}
