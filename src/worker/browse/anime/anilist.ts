/**
 * AniList (keyless GraphQL, POST https://graphql.anilist.co; ~90 requests/min per address,
 * sometimes 30). One request per catalog page, search or meta. Null variables are ignored by
 * AniList, so one query serves every list.
 */
import type { BrowseType } from "@shared/browse.ts";
import { idNum, plainText, type AnimeItem, type AnimeKind } from "./item.ts";
import { animeJson } from "./store.ts";
import type { BrowseCtx } from "../types.ts";

export const ANILIST_API = "https://graphql.anilist.co";

export type AnilistSort =
  | "TRENDING_DESC"
  | "POPULARITY_DESC"
  | "SCORE_DESC"
  | "START_DATE_DESC"
  | "SEARCH_MATCH";
export type AnilistSeason = "WINTER" | "SPRING" | "SUMMER" | "FALL";
type FetchCtx = Pick<BrowseCtx, "fetch" | "signal" | "now">;

export interface AnilistListQuery {
  type: BrowseType;
  page: number;
  perPage: number;
  sort: AnilistSort;
  status?: "RELEASING" | "NOT_YET_RELEASED" | "FINISHED";
  season?: { season: AnilistSeason; year: number };
  genre?: string;
  search?: string;
  includeAdult: boolean;
}

const SERIES_FORMATS = ["TV", "TV_SHORT", "ONA"];
const SEARCH_SERIES_FORMATS = [...SERIES_FORMATS, "OVA", "SPECIAL"];

export interface AnilistMedia {
  id?: number;
  idMal?: number | null;
  title?: { romaji?: string | null; english?: string | null; native?: string | null };
  format?: string | null;
  status?: string | null;
  description?: string | null;
  episodes?: number | null;
  duration?: number | null;
  seasonYear?: number | null;
  startDate?: { year?: number | null; month?: number | null; day?: number | null };
  endDate?: { year?: number | null; month?: number | null; day?: number | null };
  genres?: string[] | null;
  averageScore?: number | null;
  countryOfOrigin?: string | null;
  coverImage?: { extraLarge?: string | null; large?: string | null } | null;
  bannerImage?: string | null;
  trailer?: { id?: string | null; site?: string | null } | null;
  nextAiringEpisode?: { episode?: number; airingAt?: number } | null;
  studios?: { nodes?: { name?: string }[] } | null;
  streamingEpisodes?: { title?: string | null; thumbnail?: string | null }[] | null;
  characters?: {
    edges?: {
      role?: string;
      node?: { name?: { full?: string | null }; image?: { large?: string | null } };
      voiceActors?: { name?: { full?: string | null } }[];
    }[];
  } | null;
}

const PREVIEW_FIELDS = `id idMal title{romaji english} format description(asHtml:false) seasonYear
startDate{year} genres coverImage{extraLarge large} bannerImage`;

const LIST_QUERY = `query($page:Int,$perPage:Int,$sort:[MediaSort],$status:MediaStatus,$season:MediaSeason,
$seasonYear:Int,$genre:String,$search:String,$format:[MediaFormat],$isAdult:Boolean){
Page(page:$page,perPage:$perPage){media(type:ANIME,sort:$sort,status:$status,season:$season,
seasonYear:$seasonYear,genre:$genre,search:$search,format_in:$format,isAdult:$isAdult){${PREVIEW_FIELDS}}}}`;

const DETAIL_QUERY = `query($id:Int,$idMal:Int){Media(id:$id,idMal:$idMal,type:ANIME){
id idMal title{romaji english native} format status description(asHtml:false) episodes duration
seasonYear startDate{year month day} endDate{year month day} genres averageScore countryOfOrigin
coverImage{extraLarge large} bannerImage trailer{id site} nextAiringEpisode{episode airingAt}
studios(isMain:true){nodes{name}} streamingEpisodes{title thumbnail}
characters(sort:[ROLE,RELEVANCE],perPage:12){edges{role node{name{full} image{large}}
voiceActors(language:JAPANESE){name{full}}}}}}`;

export function anilistKind(format: string | null | undefined): AnimeKind {
  switch (format) {
    case "MOVIE":
      return "movie";
    case "TV":
    case "TV_SHORT":
    case "ONA":
      return "series";
    case "OVA":
    case "SPECIAL":
      return "special";
    default:
      return "other";
  }
}

export function anilistTitle(m: AnilistMedia): string {
  return (m.title?.english || m.title?.romaji || m.title?.native || "").trim();
}

export function fromAnilist(m: AnilistMedia): AnimeItem {
  return {
    kitsuId: null,
    malId: idNum(m.idMal),
    anilistId: idNum(m.id),
    title: anilistTitle(m),
    kind: anilistKind(m.format),
    ...(m.coverImage?.extraLarge || m.coverImage?.large
      ? { poster: (m.coverImage.extraLarge || m.coverImage.large) as string }
      : {}),
    ...(m.bannerImage ? { background: m.bannerImage } : {}),
    ...(plainText(m.description) ? { description: plainText(m.description) as string } : {}),
    year: m.seasonYear ?? m.startDate?.year ?? null,
    genres: (m.genres ?? []).filter((g) => g !== "Hentai"),
  };
}

/** Variables without null ones: AniList reads `id: null` as a filter, not as "absent". */
async function graphql<T>(ctx: FetchCtx, query: string, vars: Record<string, unknown>): Promise<T> {
  const variables = Object.fromEntries(Object.entries(vars).filter(([, v]) => v != null));
  const body = await animeJson<{ data?: T; errors?: { message?: string }[] }>(
    ctx,
    ANILIST_API,
    "AniList",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query, variables }),
    },
  );
  if (!body?.data) throw new Error(`AniList: ${body?.errors?.[0]?.message ?? "no data"}`);
  return body.data;
}

export async function anilistList(ctx: FetchCtx, q: AnilistListQuery): Promise<AnimeItem[]> {
  const format = q.type === "movie" ? ["MOVIE"] : q.search ? SEARCH_SERIES_FORMATS : SERIES_FORMATS;
  const data = await graphql<{ Page?: { media?: AnilistMedia[] } }>(ctx, LIST_QUERY, {
    page: q.page,
    perPage: q.perPage,
    sort: [q.sort],
    status: q.status ?? null,
    season: q.season?.season ?? null,
    seasonYear: q.season?.year ?? null,
    genre: q.genre ?? null,
    search: q.search ?? null,
    format,
    isAdult: q.includeAdult ? null : false,
  });
  return (data.Page?.media ?? []).map(fromAnilist);
}

/** One anime by AniList id or MyAnimeList id (null: AniList has no such entry). */
export async function anilistMedia(
  ctx: FetchCtx,
  by: { anilistId?: number | null; malId?: number | null },
): Promise<AnilistMedia | null> {
  if (!by.anilistId && !by.malId) return null;
  try {
    const data = await graphql<{ Media?: AnilistMedia | null }>(ctx, DETAIL_QUERY, {
      id: by.anilistId ?? null,
      idMal: by.anilistId ? null : (by.malId ?? null),
    });
    return data.Media ?? null;
  } catch (err) {
    // AniList answers an unknown id with HTTP 404 and "Not Found."
    if (err instanceof Error && /\b404\b|Not Found/.test(err.message)) return null;
    throw err;
  }
}

/** The anime season of a date (AniList / MyAnimeList: winter = January–March). */
export function seasonOf(now: number, offset = 0): { season: AnilistSeason; year: number } {
  const d = new Date(now);
  const index = Math.floor(d.getUTCMonth() / 3) + offset;
  const year = d.getUTCFullYear() + Math.floor(index / 4);
  const seasons: AnilistSeason[] = ["WINTER", "SPRING", "SUMMER", "FALL"];
  return { season: seasons[((index % 4) + 4) % 4] as AnilistSeason, year };
}
