/**
 * MyAnimeList's official API v2 (https://api.myanimelist.net/v2), asked only when the optional
 * MAL_CLIENT_ID secret is set. The client id goes in the X-MAL-CLIENT-ID header only, never in
 * a URL or a log line. Lists (ranking, season, search) and an entry's details; the API has no
 * genre filter (callers filter a list by its items' genres) and no characters.
 */
import type { ANIME_GENRES, BrowseType } from "@shared/browse.ts";
import { HttpError } from "../../lib/http.ts";
import type { BrowseCtx } from "../types.ts";
import { idNum, plainText, yearOf, type AnimeItem, type AnimeKind } from "./item.ts";
import { animeJson, staleCached } from "./store.ts";

export const MAL_API = "https://api.myanimelist.net/v2";
const MAL_FIELDS =
  "alternative_titles,start_date,start_season,synopsis,genres,media_type,main_picture";
const DETAIL_FIELDS = "alternative_titles,num_episodes,status,rating,genres,media_type";
type MalCtx = Pick<BrowseCtx, "fetch" | "signal" | "now" | "kv">;
type AnimeGenre = (typeof ANIME_GENRES)[number];

/** MyAnimeList's names of the manifest's genres ("Thriller" is "Suspense"). */
export const MAL_GENRE_NAMES: Record<AnimeGenre, string> = {
  Action: "Action",
  Adventure: "Adventure",
  Comedy: "Comedy",
  Drama: "Drama",
  Ecchi: "Ecchi",
  Fantasy: "Fantasy",
  Horror: "Horror",
  "Mahou Shoujo": "Mahou Shoujo",
  Mecha: "Mecha",
  Music: "Music",
  Mystery: "Mystery",
  Psychological: "Psychological",
  Romance: "Romance",
  "Sci-Fi": "Sci-Fi",
  "Slice of Life": "Slice of Life",
  Sports: "Sports",
  Supernatural: "Supernatural",
  Thriller: "Suspense",
};

export type MalList =
  | { kind: "airing" }
  /** premieres: only titles that started this season (MyAnimeList also lists carry-overs) */
  | { kind: "season"; season: string; year: number; premieres?: boolean }
  | { kind: "top" }
  | { kind: "upcoming" }
  | { kind: "search"; text: string };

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
  start_season?: { year?: number; season?: string } | null;
  media_type?: string | null;
  genres?: { name?: string }[] | null;
}

const genreNames = (g: MalNode["genres"]) =>
  (g ?? []).map((x) => x.name ?? "").filter((n) => n && n !== "Hentai");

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
    genres: genreNames(n.genres),
  };
}

function malGet<T>(ctx: MalCtx, clientId: string, url: URL): Promise<T> {
  return animeJson<T>(ctx, url.toString(), "MAL", {
    headers: { "X-MAL-CLIENT-ID": clientId },
    secrets: [clientId],
    shareDown: ctx.kv,
  });
}

/** One page of a list (`limit` items from `offset`). */
export async function malList(
  ctx: MalCtx,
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
  const body = await malGet<{ data?: { node?: MalNode }[] }>(ctx, clientId, url);
  let nodes = (body?.data ?? []).map((d) => d.node ?? {});
  if (list.kind === "season" && list.premieres) {
    const season = list.season.toLowerCase();
    nodes = nodes.filter(
      (n) => n.start_season?.year === list.year && n.start_season.season === season,
    );
  }
  return nodes.map(fromMal);
}

/** What a meta takes from MyAnimeList's entry. */
export interface MalDetails {
  /** English title */
  title: string | null;
  genres: string[];
  /** finished_airing, currently_airing, not_yet_aired */
  status: string | null;
  /** planned (or final) episode count; null when unknown */
  episodes: number | null;
  /** g, pg, pg_13, r, r+, rx */
  rating: string | null;
}

/** An entry's details (GET /anime/<id>); null when MyAnimeList has no such entry. */
export async function malDetails(
  ctx: MalCtx,
  clientId: string,
  malId: number,
): Promise<MalDetails | null> {
  const url = new URL(`${MAL_API}/anime/${malId}`);
  url.searchParams.set("fields", DETAIL_FIELDS);
  type Detail = MalNode & {
    num_episodes?: number | null;
    status?: string | null;
    rating?: string | null;
  };
  let n: Detail | null;
  try {
    n = await malGet<Detail | null>(ctx, clientId, url);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return null;
    throw err;
  }
  if (!n?.id) return null;
  return {
    title: n.alternative_titles?.en?.trim() || null,
    genres: genreNames(n.genres),
    status: n.status ?? null,
    episodes: idNum(n.num_episodes),
    rating: n.rating ?? null,
  };
}

const DAY_S = 86_400;

/**
 * An entry's details through KV (fresh a day, kept 30 days while MyAnimeList fails): the anime
 * meta and the English titles of catalog rows share it. Rejects when MyAnimeList fails with
 * nothing stored.
 */
export function cachedMalDetails(
  ctx: BrowseCtx,
  clientId: string,
  malId: number,
): Promise<MalDetails | null> {
  const key = JSON.stringify(["md", malId]);
  return staleCached(ctx, key, { freshS: DAY_S, keepS: 30 * DAY_S }, () =>
    malDetails(ctx, clientId, malId),
  );
}

/** MyAnimeList's rating as a US-style certification. */
export function malCertification(rating: string | null | undefined): string | undefined {
  switch ((rating ?? "").toLowerCase()) {
    case "g":
      return "G";
    case "pg":
      return "PG";
    case "pg_13":
      return "PG-13";
    case "r":
    case "r+":
      return "R";
    case "rx":
      return "NC-17";
    default:
      return undefined;
  }
}
