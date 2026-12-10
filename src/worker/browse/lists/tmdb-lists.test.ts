import { describe, expect, it } from "vite-plus/test";
import { createTmdbApi } from "../tmdb/api.ts";
import type { BrowseCtx } from "../types.ts";
import { discoverQuery, tmdbCollectionPage, tmdbDiscoverPage, tmdbListPage } from "./tmdb-lists.ts";
import { testCtx, type Route } from "./test-ctx.ts";

const KEY = "v3-key";

function movie(id: number, extra: Record<string, unknown> = {}) {
  return { id, media_type: "movie", title: `M${id}`, release_date: "2000-01-01", ...extra };
}
function show(id: number) {
  return { id, media_type: "tv", name: `S${id}`, first_air_date: "2010-05-01" };
}

/** external_ids: tt for even ids, none for odd */
const externalIds: Route = (u) => {
  const m = /^\/3\/(movie|tv)\/(\d+)\/external_ids$/.exec(u.pathname);
  if (!m) return undefined;
  return { imdb_id: Number(m[2]) % 2 === 0 ? `tt${m[2]}` : null };
};

function setup(route: Route, settings = {}) {
  const t = testCtx((u) => externalIds(u) ?? route(u), { keys: { tmdb: KEY }, settings });
  const api = createTmdbApi(KEY, { fetch: t.ctx.fetch, retries: 0 });
  return { ...t, api, ctx: t.ctx as BrowseCtx };
}

describe("TMDB list slots", () => {
  it("reads every page of a list, filters the type, pages by skip and maps tt ids", async () => {
    const pages: Record<string, unknown> = {
      "1": { page: 1, total_pages: 2, items: [movie(2), show(4), movie(3, { adult: true })] },
      "2": { page: 2, total_pages: 2, items: [movie(6, { poster_path: "/p.jpg" })] },
    };
    const t = setup((u) =>
      u.pathname === "/3/list/8136" ? pages[u.searchParams.get("page") ?? ""] : undefined,
    );
    const metas = await tmdbListPage(t.api, 8136, "movie", 0, t.ctx);
    expect(metas).toEqual([
      { id: "tt2", type: "movie", name: "M2", releaseInfo: "2000" },
      {
        id: "tt6",
        type: "movie",
        name: "M6",
        releaseInfo: "2000",
        poster: "https://image.tmdb.org/t/p/w342/p.jpg",
      },
    ]);
    // subrequests for a cold page: 2 list pages + 2 id lookups (the adult title is skipped)
    const paths = t.urls.map((u) => u.pathname);
    expect(paths.slice(0, 2)).toEqual(["/3/list/8136", "/3/list/8136"]);
    // the id lookups run in parallel, so the order they reach fetch in is not fixed
    expect(new Set(paths.slice(2))).toEqual(
      new Set(["/3/movie/2/external_ids", "/3/movie/6/external_ids"]),
    );
    expect(paths).toHaveLength(4);
    const series = await tmdbListPage(t.api, 8136, "series", 0, t.ctx);
    expect(series.map((m) => m.id)).toEqual(["tt4"]);
    // the list and the movie ids come from the cache now: only the series lookup was new
    expect(t.urls).toHaveLength(5);
    expect(await tmdbListPage(t.api, 8136, "movie", 20, t.ctx)).toEqual([]);
  });

  it("pages a list after filtering, so the next skip neither repeats nor skips items", async () => {
    const items = Array.from({ length: 25 }, (_, i) => movie(i + 1, { adult: i === 1 }));
    const t = setup((u) =>
      u.pathname === "/3/list/7" ? { page: 1, total_pages: 1, items } : undefined,
    );
    const first = await tmdbListPage(t.api, 7, "movie", 0, t.ctx);
    const second = await tmdbListPage(t.api, 7, "movie", first.length, t.ctx);
    const names = [...first, ...second].map((m) => m.name);
    expect(first).toHaveLength(20);
    expect(names).toHaveLength(24);
    expect(new Set(names).size).toBe(24);
    expect(names).not.toContain("M2");
  });

  it("orders a collection by release date, undated last, and falls back to tmdb: ids", async () => {
    const t = setup((u) =>
      u.pathname === "/3/collection/645"
        ? {
            parts: [
              movie(1, { release_date: "1973-06-27" }),
              movie(3, { release_date: "" }),
              movie(2, { release_date: "1962-10-05" }),
            ],
          }
        : undefined,
    );
    const asc = await tmdbCollectionPage(t.api, 645, "movie", 0, undefined, t.ctx);
    expect(asc.map((m) => m.id)).toEqual(["tt2", "tmdb:1", "tmdb:3"]);
    const desc = await tmdbCollectionPage(t.api, 645, "movie", 0, "release.desc", t.ctx);
    expect(desc.map((m) => m.id)).toEqual(["tmdb:1", "tt2", "tmdb:3"]);
    expect(await tmdbCollectionPage(t.api, 645, "series", 0, undefined, t.ctx)).toEqual([]);
  });

  it("hides unreleased titles when the settings say so", async () => {
    const t = setup(
      (u) =>
        u.pathname === "/3/collection/1"
          ? { parts: [movie(2), movie(4, { release_date: "2030-01-01" })] }
          : undefined,
      { hideUnreleased: true },
    );
    const metas = await tmdbCollectionPage(t.api, 1, "movie", 0, undefined, t.ctx);
    expect(metas.map((m) => m.id)).toEqual(["tt2"]);
  });

  it("asks discover for the page holding skip, with settings and whitelisted params", async () => {
    const results = Array.from({ length: 20 }, (_, i) => movie(100 + i));
    const t = setup((u) => (u.pathname === "/3/discover/movie" ? { results } : undefined));
    const metas = await tmdbDiscoverPage(
      t.api,
      { with_genres: "28", with_watch_providers: "8" },
      "movie",
      25,
      undefined,
      t.ctx,
    );
    const q = Object.fromEntries(t.urls[0]?.searchParams ?? []);
    expect(q).toMatchObject({
      with_genres: "28",
      with_watch_providers: "8",
      watch_region: "US",
      with_watch_monetization_types: "flatrate|free|ads",
      sort_by: "popularity.desc",
      language: "en-US",
      include_adult: "false",
      page: "2",
    });
    expect(metas).toHaveLength(15);
    expect(metas[0]?.id).toBe("tmdb:105");
  });

  it("uses the slot's sort unless the query has sort_by", () => {
    const t = setup(() => undefined);
    expect(discoverQuery({}, "vote_average.desc", 1, t.ctx).sort_by).toBe("vote_average.desc");
    expect(discoverQuery({ sort_by: "revenue.desc" }, "x.asc", 1, t.ctx).sort_by).toBe(
      "revenue.desc",
    );
  });
});
