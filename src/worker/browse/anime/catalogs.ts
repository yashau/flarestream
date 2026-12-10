/**
 * The "Anime: …" rows and anime search. Each row asks its services in order and keeps the
 * first non-empty answer ("MyAnimeList" is its official API, asked only with MAL_CLIENT_ID):
 *   trending  Kitsu's airing shows, most users first → MyAnimeList this season (never an
 *             all-time list)
 *   airing    MyAnimeList airing ranking (by score) → Kitsu's airing shows, best rated first
 *   season    MyAnimeList this season → Kitsu this season
 *   top       MyAnimeList ranking (TV / movies) → Kitsu by rating
 *   upcoming  MyAnimeList upcoming (English titles) → Kitsu upcoming
 *   search    the addon's engine (MyAnimeList or Kitsu), then the other; only titles that
 *             hold every word of the query are kept
 * A genre filter asks Kitsu (its categories), then for the first page MyAnimeList's list
 * (MAL_GENRE_SCAN items) kept to that genre: MyAnimeList's API cannot filter by genre.
 * AniList and Jikan are not asked: neither answers Cloudflare's addresses (the AniList API
 * refuses them; Jikan times out).
 *
 * Items get Kitsu ids (one Kitsu /mappings call per page) so other stream addons understand
 * them. The finished page is kept in KV (stale-on-error, see store.ts).
 */
import { ANIME_GENRES, type BrowseType } from "@shared/browse.ts";
import type { BrowseCtx, CatalogProvider, CatalogQuery, MetaPreview } from "../types.ts";
import { fitsType, matchesQuery, PAGE_SIZE, seasonOf, toPreviews, type AnimeItem } from "./item.ts";
import { KITSU_CATEGORY, kitsuIdsFor, kitsuList, type KitsuList } from "./kitsu.ts";
import { MAL_GENRE_NAMES, malList, type MalList } from "./mal.ts";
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
/** MyAnimeList items scanned for a genre (one request) */
export const MAL_GENRE_SCAN = 100;

type Step = { name: string; run: () => Promise<AnimeItem[]> };

const isGenre = (g: string): g is (typeof ANIME_GENRES)[number] =>
  (ANIME_GENRES as readonly string[]).includes(g);

function steps(id: AnimeCatalogId, q: CatalogQuery, ctx: BrowseCtx): Step[] {
  const type = q.def.type;
  const page = Math.floor(q.extra.skip / PAGE_SIZE) + 1;
  // whole pages, so the services' paging matches the cache key
  const skip = (page - 1) * PAGE_SIZE;
  const adult = ctx.settings.includeAdult;
  const season = seasonOf(ctx.now);
  const key = ctx.keys.mal;
  const mal = (list: MalList): Step[] =>
    key ? [{ name: "mal", run: () => malList(ctx, key, list, type, skip, PAGE_SIZE, adult) }] : [];
  const kitsu = (list: KitsuList): Step => ({
    name: "kitsu",
    run: () => kitsuList(ctx, list, type, skip),
  });

  const genre = q.extra.genre ?? undefined;
  if (genre && id !== "fs.anime.search") {
    if (!isGenre(genre)) return [];
    const category = KITSU_CATEGORY[genre];
    const name = MAL_GENRE_NAMES[genre];
    // MyAnimeList cannot filter by genre: one long first page, kept to the genre
    const malGenre = (list: MalList): Step[] =>
      key && skip === 0
        ? [
            {
              name: "mal",
              run: async () =>
                (await malList(ctx, key, list, type, 0, MAL_GENRE_SCAN, adult)).filter((a) =>
                  a.genres?.includes(name),
                ),
            },
          ]
        : [];
    switch (id) {
      case "fs.anime.trending":
        return [
          kitsu({ kind: "status", status: "current", sort: "-userCount", category }),
          ...malGenre({ kind: "season", ...season }),
        ];
      case "fs.anime.airing":
        return [
          kitsu({ kind: "status", status: "current", sort: "-averageRating", category }),
          ...malGenre({ kind: "airing" }),
        ];
      case "fs.anime.season":
        return [
          kitsu({ kind: "season", ...season, category }),
          ...malGenre({ kind: "season", ...season }),
        ];
      case "fs.anime.top":
        return [kitsu({ kind: "top", category }), ...malGenre({ kind: "top" })];
      case "fs.anime.upcoming":
        return [
          kitsu({ kind: "status", status: "upcoming", sort: "-userCount", category }),
          ...malGenre({ kind: "upcoming" }),
        ];
    }
  }
  switch (id) {
    case "fs.anime.trending":
      // what is popular right now: airing shows by audience, whenever they started (This
      // Season lists only this season's premieres)
      return [
        kitsu({ kind: "status", status: "current", sort: "-userCount" }),
        ...mal({ kind: "season", ...season }),
      ];
    case "fs.anime.airing":
      return [
        ...mal({ kind: "airing" }),
        kitsu({ kind: "status", status: "current", sort: "-averageRating" }),
      ];
    case "fs.anime.season":
      return [...mal({ kind: "season", ...season }), kitsu({ kind: "season", ...season })];
    case "fs.anime.top":
      return [...mal({ kind: "top" }), kitsu({ kind: "top" })];
    case "fs.anime.upcoming":
      return [
        ...mal({ kind: "upcoming" }),
        kitsu({ kind: "status", status: "upcoming", sort: "-userCount" }),
      ];
    case "fs.anime.search": {
      const text = q.extra.search ?? "";
      const byMal = mal({ kind: "search", text });
      const byKitsu = kitsu({ kind: "search", text });
      return ctx.settings.animeSearch === "kitsu" ? [byKitsu, ...byMal] : [...byMal, byKitsu];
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
