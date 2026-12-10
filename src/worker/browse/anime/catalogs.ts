/**
 * The "Anime: …" rows and anime search. Each row asks its services in order and keeps the
 * first non-empty answer:
 *   trending  AniList trending → Kitsu trending
 *   airing    MyAnimeList airing ranking (official API with MAL_CLIENT_ID, else Jikan)
 *             → AniList releasing → Kitsu current
 *   season    MyAnimeList this season → AniList this season → Kitsu this season
 *   top       MyAnimeList ranking (TV / movies) → AniList by score → Kitsu by rating
 *   upcoming  AniList not yet released → Kitsu upcoming
 *   search    the addon's engine (AniList, MyAnimeList, Kitsu), then the others
 * A genre filter (AniList's genre names) always asks AniList.
 *
 * Items get Kitsu ids (one Kitsu /mappings call per page) so other stream addons understand
 * them. The finished page is kept in KV (stale-on-error, see store.ts).
 */
import type { BrowseType } from "@shared/browse.ts";
import type { BrowseCtx, CatalogProvider, CatalogQuery, MetaPreview } from "../types.ts";
import { anilistList, seasonOf, type AnilistListQuery } from "./anilist.ts";
import { fitsType, PAGE_SIZE, toPreviews, type AnimeItem } from "./item.ts";
import { kitsuIdsFor, kitsuList, type KitsuList } from "./kitsu.ts";
import { jikanList, malList, type MalList } from "./mal.ts";
import { staleCached } from "./store.ts";

export const ANIME_CATALOG_IDS = [
  "fs.anime.trending",
  "fs.anime.airing",
  "fs.anime.season",
  "fs.anime.top",
  "fs.anime.upcoming",
  "fs.anime.search",
] as const;
type AnimeCatalogId = (typeof ANIME_CATALOG_IDS)[number];

const HOUR = 3600;
/** how long a page is fresh (then served stale while refreshed) */
export const FRESH_S: Record<AnimeCatalogId, number> = {
  "fs.anime.trending": 3 * HOUR,
  "fs.anime.airing": 6 * HOUR,
  "fs.anime.season": 12 * HOUR,
  "fs.anime.top": 24 * HOUR,
  "fs.anime.upcoming": 12 * HOUR,
  "fs.anime.search": 24 * HOUR,
};
/** how long a page is kept to answer while the services fail */
export const KEEP_S = 14 * 24 * HOUR;
/** edge (per-datacenter) cache of a page */
export const EDGE_TTL_S = 3 * HOUR;
/** time after which a row asks no further service (each call times out after 2.5 s) */
export const STEPS_BUDGET_MS = 4500;

type Step = { name: string; run: () => Promise<AnimeItem[]> };

function steps(id: AnimeCatalogId, q: CatalogQuery, ctx: BrowseCtx): Step[] {
  const type = q.def.type;
  const page = Math.floor(q.extra.skip / PAGE_SIZE) + 1;
  // whole pages, so the services' paging matches the cache key
  const skip = (page - 1) * PAGE_SIZE;
  const adult = ctx.settings.includeAdult;
  const season = seasonOf(ctx.now);
  const base = { type, page, perPage: PAGE_SIZE, includeAdult: adult };
  const anilist = (over: Partial<AnilistListQuery>): Step => ({
    name: "anilist",
    run: () => anilistList(ctx, { ...base, sort: "POPULARITY_DESC", ...over }),
  });
  const mal = (list: MalList): Step => {
    const key = ctx.keys.mal;
    return key
      ? { name: "mal", run: () => malList(ctx, key, list, type, skip, PAGE_SIZE, adult) }
      : { name: "jikan", run: () => jikanList(ctx, list, type, page, PAGE_SIZE, adult) };
  };
  const kitsu = (list: KitsuList): Step => ({
    name: "kitsu",
    run: () => kitsuList(ctx, list, type, skip),
  });

  const genre = q.extra.genre ?? undefined;
  if (genre) {
    const sort = id === "fs.anime.trending" ? "TRENDING_DESC" : "POPULARITY_DESC";
    if (id === "fs.anime.top") return [anilist({ sort: "SCORE_DESC", genre })];
    if (id === "fs.anime.airing") return [anilist({ status: "RELEASING", genre })];
    if (id === "fs.anime.season") return [anilist({ season, genre })];
    if (id === "fs.anime.upcoming") return [anilist({ status: "NOT_YET_RELEASED", genre })];
    return [anilist({ sort, genre })];
  }
  switch (id) {
    case "fs.anime.trending":
      return [anilist({ sort: "TRENDING_DESC" }), kitsu({ kind: "trending" })];
    case "fs.anime.airing":
      return [
        mal({ kind: "airing" }),
        anilist({ status: "RELEASING" }),
        kitsu({ kind: "status", status: "current", sort: "-userCount" }),
      ];
    case "fs.anime.season":
      return [
        mal({ kind: "season", ...season }),
        anilist({ season }),
        kitsu({ kind: "season", ...season }),
      ];
    case "fs.anime.top":
      return [mal({ kind: "top" }), anilist({ sort: "SCORE_DESC" }), kitsu({ kind: "top" })];
    case "fs.anime.upcoming":
      return [
        anilist({ status: "NOT_YET_RELEASED" }),
        kitsu({ kind: "status", status: "upcoming", sort: "-userCount" }),
      ];
    case "fs.anime.search": {
      const text = q.extra.search ?? "";
      const all: Record<string, Step> = {
        anilist: anilist({ sort: "SEARCH_MATCH", search: text }),
        mal: mal({ kind: "search", text }),
        kitsu: kitsu({ kind: "search", text }),
      };
      const first = ctx.settings.animeSearch;
      return [
        all[first] as Step,
        ...Object.entries(all).flatMap(([k, s]) => (k === first ? [] : [s])),
      ];
    }
  }
}

/** Fills Kitsu ids from MyAnimeList ids, then from AniList ids (a failure leaves them out). */
export async function withKitsuIds(ctx: BrowseCtx, items: AnimeItem[]): Promise<AnimeItem[]> {
  const byMal = items.filter((a) => !a.kitsuId && a.malId).map((a) => a.malId as number);
  const mal = byMal.length ? await kitsuIdsFor(ctx, "myanimelist/anime", byMal) : new Map();
  const byAnilist = items
    .filter((a) => !a.kitsuId && !a.malId && a.anilistId)
    .map((a) => a.anilistId as number);
  const anilist = byAnilist.length
    ? await kitsuIdsFor(ctx, "anilist/anime", byAnilist)
    : new Map<number, number>();
  return items.map((a) => {
    if (a.kitsuId) return a;
    const k = (a.malId && mal.get(a.malId)) || (a.anilistId && anilist.get(a.anilistId)) || null;
    return k ? { ...a, kitsuId: k } : a;
  });
}

/**
 * The first service answer with items of the catalog's type. No further service is asked
 * once STEPS_BUDGET_MS have passed (the page must arrive within the dispatcher's 8 s).
 */
async function firstAnswer(steps: Step[], type: BrowseType, search: boolean) {
  const started = Date.now();
  for (const step of steps) {
    if (Date.now() - started > STEPS_BUDGET_MS) break;
    try {
      const items = await step.run();
      if (toPreviews(items, type, search).length > 0) return items;
    } catch (err) {
      console.warn(
        `anime catalog: ${step.name}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return [];
}

export async function animePage(q: CatalogQuery, ctx: BrowseCtx): Promise<MetaPreview[]> {
  const id = q.def.id as AnimeCatalogId;
  if (!ANIME_CATALOG_IDS.includes(id)) return [];
  const search = id === "fs.anime.search";
  const key = JSON.stringify([
    "page",
    q.def.type,
    id,
    q.extra.genre,
    q.extra.search?.toLowerCase() ?? null,
    Math.floor(q.extra.skip / PAGE_SIZE),
    ctx.settings.includeAdult,
    search ? ctx.settings.animeSearch : null,
    id === "fs.anime.season" ? seasonOf(ctx.now) : null,
  ]);
  return staleCached(
    ctx,
    key,
    { freshS: FRESH_S[id], keepS: KEEP_S, keep: (metas) => metas.length > 0 },
    async () => {
      const answer = await firstAnswer(steps(id, q, ctx), q.def.type, search);
      const items = answer.filter((a) => fitsType(a.kind, q.def.type, search));
      if (items.length === 0) return [];
      return toPreviews(await withKitsuIds(ctx, items), q.def.type, search);
    },
  );
}

export const animeCatalogs: CatalogProvider = {
  ids: ANIME_CATALOG_IDS,
  async list(q, ctx) {
    try {
      const metas = await animePage(q, ctx);
      return { metas, ttlSeconds: EDGE_TTL_S };
    } catch {
      return { metas: [] };
    }
  },
};
