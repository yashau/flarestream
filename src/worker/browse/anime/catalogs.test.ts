import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { findCatalog, type BrowseType } from "@shared/browse.ts";
import type { CatalogQuery } from "../types.ts";
import { animeCatalogs, FRESH_S } from "./catalogs.ts";
import { fakeCtx, jikanAnime, json429, mappings, NOW, type Fake, type Route } from "./fake.ts";
import { resetAnimeStore } from "./store.ts";

function query(
  id: string,
  type: BrowseType = "series",
  extra: Partial<CatalogQuery["extra"]> = {},
): CatalogQuery {
  const def = findCatalog(type, id);
  if (!def) throw new Error(`no catalog ${type}/${id}`);
  return { def, extra: { genre: null, search: null, skip: 0, ...extra } };
}

const isJikan = (u: URL) => u.host === "api.jikan.moe";
const isKitsuMap = (u: URL) => u.host === "kitsu.io" && u.pathname.endsWith("/mappings");
const isKitsuList = (u: URL) => u.host === "kitsu.io" && u.pathname === "/api/edge/anime";
const kitsuItem = (id: string, title: string, subtype = "TV") => ({
  id,
  attributes: { canonicalTitle: title, subtype },
});
const jikanCalls = (f: Fake) => f.calls.filter((c) => isJikan(c.url));

/** Jikan answers `items`; Kitsu maps MAL 1001 → kitsu 77 and lists one entry; else 404. */
const jikanRoute =
  (items: unknown[]): Route =>
  (u) => {
    if (isJikan(u)) return { data: items };
    if (isKitsuMap(u)) return mappings([[1001, 77]]);
    if (isKitsuList(u)) return { data: [kitsuItem("9", "Kitsu Nine")] };
    return undefined;
  };

beforeEach(() => resetAnimeStore());
afterEach(() => vi.unstubAllGlobals());

describe("anime catalogs", () => {
  it("lists Trending as what airs now by audience, with Kitsu ids, then serves KV", async () => {
    const f = fakeCtx(
      jikanRoute([jikanAnime(1001), jikanAnime(1002), jikanAnime(1003, { type: "Movie" })]),
    );
    const page = await animeCatalogs.list(query("fs.anime.trending"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:77", "mal:1002"]);
    expect(page.metas[0]).toEqual({
      id: "kitsu:77",
      type: "series",
      name: "Anime 1001",
      poster: "https://img.example/1001.jpg",
      posterShape: "poster",
      description: "A story.",
      releaseInfo: "2026",
      genres: ["Action"],
    });
    const list = f.calls[0]?.url;
    expect(list?.pathname).toBe("/v4/anime");
    expect(Object.fromEntries(list?.searchParams ?? [])).toMatchObject({
      status: "airing",
      order_by: "members",
      sort: "desc",
      type: "tv",
      page: "1",
      limit: "20",
      sfw: "true",
    });
    const mapUrl = f.calls[1]?.url;
    expect(mapUrl?.searchParams.get("filter[externalId]")).toBe("1001,1002");
    // Kitsu only sends the mapping's item (the Kitsu id) when it is included
    expect(mapUrl?.searchParams.get("include")).toBe("item");
    // measured: a cold page costs 2 remote calls (Jikan + one Kitsu mapping batch)
    expect(f.calls).toHaveLength(2);
    await animeCatalogs.list(query("fs.anime.trending"), f.ctx);
    expect(f.calls).toHaveLength(2);
    // This Season is another list: this season's premieres
    await animeCatalogs.list(query("fs.anime.season"), f.ctx);
    expect(f.calls[2]?.url.pathname).toBe("/v4/seasons/2026/fall");
    expect(f.calls.some((c) => c.url.host === "graphql.anilist.co")).toBe(false);
  });

  it("falls back to Kitsu's airing shows for Trending, never an all-time list", async () => {
    const f = fakeCtx((u) => (isJikan(u) ? json429() : jikanRoute([])(u, null)));
    const page = await animeCatalogs.list(query("fs.anime.trending"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
    const kitsu = f.calls.find((c) => isKitsuList(c.url))?.url;
    expect(kitsu?.searchParams.get("filter[status]")).toBe("current");
    expect(kitsu?.searchParams.get("sort")).toBe("-userCount");
    expect(f.calls.some((c) => c.url.pathname.includes("/trending"))).toBe(false);
    // Airing Now falls back to Kitsu's airing shows too, best rated first: a different list
    await animeCatalogs.list(query("fs.anime.airing"), f.ctx);
    const airing = f.calls.filter((c) => isKitsuList(c.url))[1]?.url;
    expect(airing?.searchParams.get("sort")).toBe("-averageRating");
  });

  it("uses the official MyAnimeList API with MAL_CLIENT_ID, Jikan without it", async () => {
    const malRoute: Route = (u) => {
      if (u.host === "api.myanimelist.net")
        return { data: [{ node: { id: 5, title: "Five", media_type: "tv" } }] };
      if (isJikan(u)) return { data: [jikanAnime(6)] };
      if (isKitsuMap(u)) return { data: [] };
      return undefined;
    };
    const keyed = fakeCtx(malRoute, { keys: { mal: "client-123" } });
    const a = await animeCatalogs.list(query("fs.anime.airing"), keyed.ctx);
    expect(a.metas.map((m) => m.id)).toEqual(["mal:5"]);
    const call = keyed.calls[0];
    expect(call?.url.pathname).toBe("/v2/anime/ranking");
    expect(call?.url.searchParams.get("ranking_type")).toBe("airing");
    expect(call?.headers.get("X-MAL-CLIENT-ID")).toBe("client-123");
    expect(call?.url.toString()).not.toContain("client-123");

    resetAnimeStore();
    const keyless = fakeCtx(malRoute);
    const b = await animeCatalogs.list(query("fs.anime.top", "movie"), keyless.ctx);
    expect(b.metas).toEqual([]); // Jikan answered a TV title to a movie row; others 404
    const jikan = keyless.calls[0]?.url;
    expect(jikan?.pathname).toBe("/v4/top/anime");
    expect(jikan?.searchParams.get("type")).toBe("movie");
    expect(jikan?.searchParams.get("sfw")).toBe("true");
  });

  it("falls through to Kitsu when Jikan is rate-limited, and rests Jikan after", async () => {
    const f = fakeCtx((u) => (isJikan(u) ? json429() : jikanRoute([])(u, null)));
    const page = await animeCatalogs.list(query("fs.anime.season"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
    const kitsu = f.calls.find((c) => isKitsuList(c.url))?.url;
    expect(kitsu?.searchParams.get("filter[season]")).toBe("fall");
    expect(kitsu?.searchParams.get("filter[seasonYear]")).toBe("2026");
    expect(jikanCalls(f)).toHaveLength(1);
    await animeCatalogs.list(query("fs.anime.top"), f.ctx);
    expect(jikanCalls(f)).toHaveLength(1);
  });

  it("marks Jikan down for every isolate, so other rows skip it at once", async () => {
    const f = fakeCtx((u) =>
      isJikan(u) ? new Response("{}", { status: 504 }) : jikanRoute([])(u, null),
    );
    await animeCatalogs.list(query("fs.anime.airing"), f.ctx);
    resetAnimeStore(); // another isolate: no in-memory cooldown, same KV
    const page = await animeCatalogs.list(query("fs.anime.top"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
    expect(jikanCalls(f)).toHaveLength(1);
    // once the marker has passed, Jikan is asked again
    resetAnimeStore();
    f.ctx.now = NOW + 61_000;
    await animeCatalogs.list(query("fs.anime.season"), f.ctx);
    expect(jikanCalls(f)).toHaveLength(2);
  });

  it("gives a page built while Kitsu's id lookup failed a one-hour life", async () => {
    let kitsuUp = false;
    const f = fakeCtx((u) => {
      if (isKitsuMap(u) && !kitsuUp) return new Response("{}", { status: 503 });
      return jikanRoute([jikanAnime(1001)])(u, null);
    });
    const q = query("fs.anime.trending");
    const partial = await animeCatalogs.list(q, f.ctx);
    expect(partial).toEqual({
      metas: [expect.objectContaining({ id: "mal:1001" })],
      ttlSeconds: 3600,
    });
    kitsuUp = true;
    resetAnimeStore();
    f.ctx.now = NOW + 30 * 60_000;
    expect((await animeCatalogs.list(q, f.ctx)).metas[0]?.id).toBe("mal:1001"); // still fresh
    f.ctx.now = NOW + 61 * 60_000;
    await animeCatalogs.list(q, f.ctx); // stale: refreshed in the background
    await f.flush();
    const full = await animeCatalogs.list(q, f.ctx);
    expect(full).toEqual({
      metas: [expect.objectContaining({ id: "kitsu:77" })],
      ttlSeconds: 3 * 3600,
    });
  });

  it("serves the stored page when every service fails, and refreshes stale pages later", async () => {
    let up = true;
    const route: Route = (u) => (up ? jikanRoute([jikanAnime(1001)])(u, null) : json429());
    const f = fakeCtx(route);
    const q = query("fs.anime.upcoming");
    expect((await animeCatalogs.list(q, f.ctx)).metas).toHaveLength(1);
    up = false;
    f.ctx.now = NOW + (FRESH_S["fs.anime.upcoming"] + 60) * 1000;
    const before = f.calls.length;
    expect((await animeCatalogs.list(q, f.ctx)).metas.map((m) => m.id)).toEqual(["kitsu:77"]);
    expect(f.calls.length).toBe(before); // stale answer first, refresh in the background
    await f.flush();
    expect(f.calls.length).toBeGreaterThan(before);
    expect((await animeCatalogs.list(q, f.ctx)).metas).toHaveLength(1);
  });

  it("never throws: every service down and nothing stored is an empty page", async () => {
    const f = fakeCtx(() => {
      throw new Error("down");
    });
    for (const id of ["fs.anime.trending", "fs.anime.airing", "fs.anime.top"]) {
      expect((await animeCatalogs.list(query(id), f.ctx)).metas).toEqual([]);
    }
    const s = await animeCatalogs.list(query("fs.anime.search", "movie", { search: "x" }), f.ctx);
    expect(s.metas).toEqual([]);
  });

  it("filters every row by genre: Jikan's genre ids, then Kitsu's categories", async () => {
    const f = fakeCtx(jikanRoute([jikanAnime(1001)]));
    const top = await animeCatalogs.list(
      query("fs.anime.top", "series", { genre: "Mecha", skip: 40 }),
      f.ctx,
    );
    expect(top.metas.map((m) => m.id)).toEqual(["kitsu:77"]);
    expect(Object.fromEntries(f.calls[0]?.url.searchParams ?? [])).toMatchObject({
      genres: "18",
      order_by: "score",
      page: "3",
    });
    const trending = await animeCatalogs.list(
      query("fs.anime.trending", "series", { genre: "Action" }),
      f.ctx,
    );
    expect(trending.metas).toHaveLength(1);
    const call = jikanCalls(f)[1]?.url;
    expect(call?.searchParams.get("genres")).toBe("1");
    expect(call?.searchParams.get("status")).toBe("airing");

    resetAnimeStore();
    const down = fakeCtx((u) => (isJikan(u) ? json429() : jikanRoute([])(u, null)));
    const comedy = await animeCatalogs.list(
      query("fs.anime.upcoming", "series", { genre: "Comedy" }),
      down.ctx,
    );
    expect(comedy.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
    const kitsu = down.calls.find((c) => isKitsuList(c.url))?.url;
    expect(kitsu?.searchParams.get("filter[categories]")).toBe("comedy");
    expect(kitsu?.searchParams.get("filter[status]")).toBe("upcoming");
  });

  it("lists Upcoming from MyAnimeList, by English title where there is one", async () => {
    const f = fakeCtx(
      jikanRoute([
        jikanAnime(1001, {
          title: "Sekai Saikou no Ansatsusha 2nd Season",
          title_english: "The World's Finest Assassin Season 2",
        }),
      ]),
    );
    const page = await animeCatalogs.list(query("fs.anime.upcoming"), f.ctx);
    expect(page.metas.map((m) => m.name)).toEqual(["The World's Finest Assassin Season 2"]);
    expect(f.calls[0]?.url.pathname).toBe("/v4/top/anime");
    expect(f.calls[0]?.url.searchParams.get("filter")).toBe("upcoming");
  });

  it("keeps only search results whose titles hold every word of the query", async () => {
    const movies = [
      jikanAnime(1001, { type: "Movie", title: "Kimi no Na wa.", title_english: "Your Name." }),
      jikanAnime(1002, { type: "Movie", title: "Bleach: Memories of Nobody" }),
      jikanAnime(1003, { type: "Movie", title: "Digimon Adventure: Our War Game!" }),
      jikanAnime(1004, { type: "Movie", title: "Name of the Wind", title_english: null }),
    ];
    const f = fakeCtx(jikanRoute(movies), { settings: { animeSearch: "anilist" } });
    const page = await animeCatalogs.list(
      query("fs.anime.search", "movie", { search: "your name" }),
      f.ctx,
    );
    expect(page.metas.map((m) => m.name)).toEqual(["Your Name."]);
    // the romaji title matches too
    const romaji = await animeCatalogs.list(
      query("fs.anime.search", "movie", { search: "kimi no na" }),
      f.ctx,
    );
    expect(romaji.metas.map((m) => m.id)).toEqual(["kitsu:77"]);
    // "anilist" (a stored setting) searches MyAnimeList: AniList is never asked
    expect(f.calls[0]?.url.host).toBe("api.jikan.moe");
    expect(f.calls.some((c) => c.url.host === "graphql.anilist.co")).toBe(false);
  });

  it("searches with the addon's engine first, specials included for series", async () => {
    const route: Route = (u) => {
      if (isKitsuList(u)) return { data: [kitsuItem("9", "Nine", "OVA")] };
      return jikanRoute([jikanAnime(1001)])(u, null);
    };
    const f = fakeCtx(route, { settings: { animeSearch: "kitsu" } });
    const page = await animeCatalogs.list(
      query("fs.anime.search", "series", { search: "nine" }),
      f.ctx,
    );
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
    expect(f.calls[0]?.url.searchParams.get("filter[text]")).toBe("nine");
    expect(f.calls[0]?.url.searchParams.get("filter[subtype]")).toBe("TV,ONA,OVA,special");
    expect(jikanCalls(f)).toHaveLength(0);
  });
});
