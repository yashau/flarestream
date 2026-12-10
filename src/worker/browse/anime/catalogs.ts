/**
 * The "Anime: …" rows and anime search. Each row asks its services in order and keeps the
 * first non-empty answer ("MyAnimeList" is the official API with MAL_CLIENT_ID, else Jikan;
 * Jikan's filtered /anime query has no official equivalent):
 *   trending  airing now, most members first (Jikan) → Kitsu current, most users first
 *             (never an all-time list)
 *   airing    MyAnimeList airing ranking (by score) → Kitsu current, best rated first
 *   season    MyAnimeList this season → Kitsu this season
 *   top       MyAnimeList ranking (TV / movies) → Kitsu by rating
 *   upcoming  MyAnimeList upcoming (English titles) → Kitsu upcoming
 *   search    the addon's engine (MyAnimeList or Kitsu), then the other; only titles that
 *             hold every word of the query are kept
 * A genre filter asks Jikan's /anime query (MyAnimeList genre ids), then Kitsu (categories).
 * AniList is not asked: it refuses Cloudflare's addresses.
 *
 * Items get Kitsu ids (one Kitsu /mappings call per page) so other stream addons understand
 * them. The finished page is kept in KV (stale-on-error, see store.ts).
 */
import { ANIME_GENRES, type BrowseType } from "@shared/browse.ts";
import type { BrowseCtx, CatalogProvider, CatalogQuery, MetaPreview } from "../types.ts";
import {
  fitsType,
  matchesQuery,
  PAGE_SIZE,
  seasonOf,
  toPreviews,
  type AnimeItem,
  type Season,
} from "./item.ts";
import { KITSU_CATEGORY, kitsuIdsFor, kitsuList, type KitsuList } from "./kitsu.ts";
import {
  jikanList,
  jikanQuery,
  MAL_GENRE_IDS,
  malList,
  type JikanQuery,
  type MalList,
} from "./mal.ts";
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
/** lifetime (KV freshness and edge) of a page built while Kitsu's id lookup failed */
export const PARTIAL_TTL_S = HOUR;
/** time after which a row asks no further service (each call times out after 2.5 s) */
export const STEPS_BUDGET_MS = 4500;

type Step = { name: string; run: () => Promise<AnimeItem[]> };

const SEASON_MONTH: Record<Season, string> = {
  WINTER: "01",
  SPRING: "04",
  SUMMER: "07",
  FALL: "10",
};

const isGenre = (g: string): g is (typeof ANIME_GENRES)[number] =>
  (ANIME_GENRES as readonly string[]).includes(g);

function steps(id: AnimeCatalogId, q: CatalogQuery, ctx: BrowseCtx): Step[] {
  const type = q.def.type;
  const page = Math.floor(q.extra.skip / PAGE_SIZE) + 1;
  // whole pages, so the services' paging matches the cache key
  const skip = (page - 1) * PAGE_SIZE;
  const adult = ctx.settings.includeAdult;
  const season = seasonOf(ctx.now);
  const mal = (list: MalList): Step => {
    const key = ctx.keys.mal;
    return key
      ? { name: "mal", run: () => malList(ctx, key, list, type, skip, PAGE_SIZE, adult) }
      : { name: "jikan", run: () => jikanList(ctx, list, type, page, PAGE_SIZE, adult) };
  };
  const jikan = (query: JikanQuery): Step => ({
    name: "jikan",
    run: () => jikanQuery(ctx, query, type, page, PAGE_SIZE, adult),
  });
  const kitsu = (list: KitsuList): Step => ({
    name: "kitsu",
    run: () => kitsuList(ctx, list, type, skip),
  });

  const genre = q.extra.genre ?? undefined;
  if (genre && id !== "fs.anime.search") {
    if (!isGenre(genre)) return [];
    const g = { genre: MAL_GENRE_IDS[genre] };
    const category = KITSU_CATEGORY[genre];
    switch (id) {
      case "fs.anime.trending":
        return [
          jikan({ status: "airing", orderBy: "members", ...g }),
          kitsu({ kind: "status", status: "current", sort: "-userCount", category }),
        ];
      case "fs.anime.airing":
        return [
          jikan({ status: "airing", orderBy: "score", ...g }),
          kitsu({ kind: "status", status: "current", sort: "-averageRating", category }),
        ];
      case "fs.anime.season":
        return [
          kitsu({ kind: "season", ...season, category }),
          jikan({
            status: "airing",
            orderBy: "members",
            startDate: `${season.year}-${SEASON_MONTH[season.season]}-01`,
            ...g,
          }),
        ];
      case "fs.anime.top":
        return [jikan({ orderBy: "score", ...g }), kitsu({ kind: "top", category })];
      case "fs.anime.upcoming":
        return [
          jikan({ status: "upcoming", orderBy: "members", ...g }),
          kitsu({ kind: "status", status: "upcoming", sort: "-userCount", category }),
        ];
    }
  }
  switch (id) {
    case "fs.anime.trending":
      // what is popular right now: airing shows by audience, whenever they started (This
      // Season lists only this season's premieres)
      return [
        jikan({ status: "airing", orderBy: "members" }),
        kitsu({ kind: "status", status: "current", sort: "-userCount" }),
      ];
    case "fs.anime.airing":
      return [
        mal({ kind: "airing" }),
        kitsu({ kind: "status", status: "current", sort: "-averageRating" }),
      ];
    case "fs.anime.season":
      return [mal({ kind: "season", ...season }), kitsu({ kind: "season", ...season })];
    case "fs.anime.top":
      return [mal({ kind: "top" }), kitsu({ kind: "top" })];
    case "fs.anime.upcoming":
      return [
        mal({ kind: "upcoming" }),
        kitsu({ kind: "status", status: "upcoming", sort: "-userCount" }),
      ];
    case "fs.anime.search": {
      const text = q.extra.search ?? "";
      const byMal = mal({ kind: "search", text });
      const byKitsu = kitsu({ kind: "search", text });
      // "anilist" (a stored setting from before AniList was dropped) searches MyAnimeList
      return ctx.settings.animeSearch === "kitsu" ? [byKitsu, byMal] : [byMal, byKitsu];
    }
  }
}

/**
 * Fills Kitsu ids from MyAnimeList ids. `complete` is false when a Kitsu request failed
 * (those items keep their mal: ids).
 */
export async function withKitsuIds(
  ctx: BrowseCtx,
  items: AnimeItem[],
): Promise<{ items: AnimeItem[]; complete: boolean }> {
  const byMal = items.filter((a) => !a.kitsuId && a.malId).map((a) => a.malId as number);
  if (byMal.length === 0) return { items, complete: true };
  const mal = await kitsuIdsFor(ctx, "myanimelist/anime", byMal);
  const out = items.map((a) => {
    const k = !a.kitsuId && a.malId ? mal.ids.get(a.malId) : undefined;
    return k ? { ...a, kitsuId: k } : a;
  });
  return { items: out, complete: mal.complete };
}

/**
 * The first service answer with items of the catalog's type (for a search: items whose
 * titles match the query; when no service has one, the first answer as it came). No further
 * service is asked once STEPS_BUDGET_MS have passed (the page must arrive within the
 * dispatcher's 8 s); a service marked down (store.ts) fails at once, so the next one is
 * asked straight away.
 */
async function firstAnswer(steps: Step[], type: BrowseType, query: string | null) {
  const started = Date.now();
  const search = query !== null;
  let unmatched: AnimeItem[] = [];
  for (const step of steps) {
    if (Date.now() - started > STEPS_BUDGET_MS) break;
    try {
      const items = await step.run();
      if (toPreviews(items, type, search).length === 0) continue;
      if (!search) return items;
      const matched = items.filter((a) => matchesQuery(a, query));
      if (toPreviews(matched, type, search).length > 0) return matched;
      if (unmatched.length === 0) unmatched = items;
    } catch (err) {
      console.warn(
        `anime catalog: ${step.name}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return unmatched;
}

/** A finished page; `partial`: built while Kitsu's id lookup failed (lives PARTIAL_TTL_S). */
export interface AnimePage {
  metas: MetaPreview[];
  partial: boolean;
}

export async function animePage(q: CatalogQuery, ctx: BrowseCtx): Promise<AnimePage> {
  const id = q.def.id as AnimeCatalogId;
  const empty: AnimePage = { metas: [], partial: false };
  if (!ANIME_CATALOG_IDS.includes(id)) return empty;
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
  const opts = {
    freshS: FRESH_S[id],
    keepS: KEEP_S,
    keep: (p: AnimePage) => p.metas.length > 0,
    freshFor: (p: AnimePage) => (p.partial ? PARTIAL_TTL_S : FRESH_S[id]),
  };
  return staleCached(ctx, key, opts, async () => {
    const query = search ? (q.extra.search ?? "") : null;
    const answer = await firstAnswer(steps(id, q, ctx), q.def.type, query);
    const items = answer.filter((a) => fitsType(a.kind, q.def.type, search));
    if (items.length === 0) return empty;
    const mapped = await withKitsuIds(ctx, items);
    return { metas: toPreviews(mapped.items, q.def.type, search), partial: !mapped.complete };
  });
}

export const animeCatalogs: CatalogProvider = {
  ids: ANIME_CATALOG_IDS,
  async list(q, ctx) {
    try {
      const page = await animePage(q, ctx);
      return { metas: page.metas, ttlSeconds: page.partial ? PARTIAL_TTL_S : EDGE_TTL_S };
    } catch {
      return { metas: [] };
    }
  },
};
