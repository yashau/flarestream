import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { findCatalog, type BrowseType } from "@shared/browse.ts";
import type { CatalogQuery } from "../types.ts";
import { animeCatalogs, EDGE_TTL_S, FRESH_S, MAL_GENRE_SCAN, PARTIAL_TTL_S } from "./catalogs.ts";
import { fakeCtx, json429, malNode, mappings, NOW, type Fake, type Route } from "./fake.ts";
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

const MAL_KEY = { mal: "client-123" };
const isMal = (u: URL) => u.host === "api.myanimelist.net";
const isKitsuMap = (u: URL) => u.host === "kitsu.io" && u.pathname.endsWith("/mappings");
const isKitsuList = (u: URL) => u.host === "kitsu.io" && u.pathname === "/api/edge/anime";
const kitsuItem = (id: string, title: string, subtype = "TV") => ({
  id,
  attributes: { canonicalTitle: title, subtype },
});
const malCalls = (f: Fake) => f.calls.filter((c) => isMal(c.url));
const kitsuLists = (f: Fake) => f.calls.filter((c) => isKitsuList(c.url)).map((c) => c.url);
const noRetiredHosts = (f: Fake) =>
  expect(
    f.calls.filter((c) => c.url.host === "graphql.anilist.co" || c.url.host === "api.jikan.moe"),
  ).toEqual([]);

/** MyAnimeList answers `rows`; Kitsu maps MAL 1001 → kitsu 77 and lists one entry; else 404. */
const route =
  (rows: unknown[]): Route =>
  (u) => {
    if (isMal(u)) return { data: rows };
    if (isKitsuMap(u)) return mappings([[1001, 77]]);
    if (isKitsuList(u)) return { data: [kitsuItem("9", "Kitsu Nine")] };
    return undefined;
  };

beforeEach(() => resetAnimeStore());
afterEach(() => vi.unstubAllGlobals());

describe("anime catalogs", () => {
  it("leads Trending with MyAnimeList's season by members, never an all-time list", async () => {
    const f = fakeCtx(route([malNode(1001), malNode(1002)]), { keys: MAL_KEY });
    const page = await animeCatalogs.list(query("fs.anime.trending"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:77", "mal:1002"]);
    const call = malCalls(f)[0]?.url;
    expect(call?.pathname).toBe("/v2/anime/season/2026/fall");
    expect(call?.searchParams.get("sort")).toBe("anime_num_list_users");
    expect(kitsuLists(f)).toEqual([]);
    expect(f.calls.some((c) => c.url.pathname.includes("/trending"))).toBe(false);
    noRetiredHosts(f);
  });

  it("keeps This Season to premieres; Trending also lists carry-overs and long runners", async () => {
    const rows = [
      malNode(21, {
        alternative_titles: { en: "One Piece" },
        start_date: "1999-10-20",
        start_season: { year: 1999, season: "fall" },
      }),
      malNode(1002, { alternative_titles: { en: "New This Fall" } }),
      malNode(1003, {
        alternative_titles: { en: "Second Cour" },
        start_season: { year: 2026, season: "summer" },
      }),
    ];
    const f = fakeCtx(route(rows), { keys: MAL_KEY });
    const names = async (id: string) =>
      (await animeCatalogs.list(query(id), f.ctx)).metas.map((m) => m.name);
    expect(await names("fs.anime.trending")).toEqual(["One Piece", "New This Fall", "Second Cour"]);
    expect(await names("fs.anime.season")).toEqual(["New This Fall"]);
    // both read MyAnimeList's season list by members; only the filter differs
    expect(malCalls(f).map((c) => c.url.searchParams.get("sort"))).toEqual([
      "anime_num_list_users",
      "anime_num_list_users",
    ]);
    expect(malCalls(f)[1]?.url.searchParams.get("fields")).toContain("start_season");
  });

  it("starts finished pages fresh on every deploy (never older code's pages)", async () => {
    let rows = [malNode(1001, { alternative_titles: { en: "Old Code's Pick" } })];
    const f = fakeCtx((u) => route(rows)(u, null), { keys: MAL_KEY });
    const names = async () =>
      (await animeCatalogs.list(query("fs.anime.trending"), f.ctx)).metas.map((m) => m.name);
    f.ctx.deployVersion = "version-1";
    expect(await names()).toEqual(["Old Code's Pick"]);
    rows = [malNode(1002, { alternative_titles: { en: "New Code's Pick" } })];
    expect(await names()).toEqual(["Old Code's Pick"]);
    expect(malCalls(f)).toHaveLength(1);
    f.ctx.deployVersion = "version-2";
    expect(await names()).toEqual(["New Code's Pick"]);
    expect(malCalls(f)).toHaveLength(2);
  });

  it("falls back to Kitsu's airing shows since last year for Trending (no long runners)", async () => {
    for (const keys of [MAL_KEY, {}]) {
      resetAnimeStore();
      const f = fakeCtx(
        (u) => (isMal(u) ? json429() : route([malNode(1001), malNode(1002)])(u, null)),
        { keys },
      );
      const page = await animeCatalogs.list(query("fs.anime.trending"), f.ctx);
      expect(page.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
      const list = kitsuLists(f)[0];
      expect(list?.searchParams.get("filter[status]")).toBe("current");
      expect(list?.searchParams.get("sort")).toBe("-userCount");
      // shows that started before last year (One Piece, Detective Conan, ...) are left out
      expect(list?.searchParams.get("filter[year]")).toBe("2025..");
      expect(f.calls.some((c) => c.url.pathname.includes("/trending"))).toBe(false);
    }
    const genre = fakeCtx(route([]));
    await animeCatalogs.list(query("fs.anime.trending", "series", { genre: "Action" }), genre.ctx);
    expect(kitsuLists(genre)[0]?.searchParams.get("filter[year]")).toBe("2025..");
  });

  it("asks MyAnimeList's API with the client id in a header only, Kitsu ids added", async () => {
    const f = fakeCtx(route([malNode(1001), malNode(5)]), { keys: MAL_KEY });
    const a = await animeCatalogs.list(query("fs.anime.airing"), f.ctx);
    expect(a.metas.map((m) => m.id)).toEqual(["kitsu:77", "mal:5"]);
    const mapUrl = f.calls.find((c) => isKitsuMap(c.url))?.url;
    expect(mapUrl?.searchParams.get("filter[externalId]")).toBe("1001,5");
    // Kitsu only sends the mapping's item (the Kitsu id) when it is included
    expect(mapUrl?.searchParams.get("include")).toBe("item");
    // measured: a cold MyAnimeList page costs 2 remote calls (MAL + one Kitsu mapping batch)
    expect(f.calls).toHaveLength(2);
    const call = f.calls[0];
    expect(call?.url.pathname).toBe("/v2/anime/ranking");
    expect(call?.url.searchParams.get("ranking_type")).toBe("airing");
    expect(call?.headers.get("X-MAL-CLIENT-ID")).toBe("client-123");
    expect(call?.url.toString()).not.toContain("client-123");
    await animeCatalogs.list(query("fs.anime.top", "movie"), f.ctx);
    expect(malCalls(f)[1]?.url.searchParams.get("ranking_type")).toBe("movie");
    noRetiredHosts(f);
  });

  it("lists Kitsu alone without MAL_CLIENT_ID", async () => {
    const f = fakeCtx(route([malNode(5)]));
    const page = await animeCatalogs.list(query("fs.anime.airing"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
    expect(kitsuLists(f)[0]?.searchParams.get("sort")).toBe("-averageRating");
    expect(malCalls(f)).toEqual([]);
    noRetiredHosts(f);
  });

  it("falls through to Kitsu when MyAnimeList is rate-limited, and rests it after", async () => {
    const f = fakeCtx((u) => (isMal(u) ? json429() : route([])(u, null)), { keys: MAL_KEY });
    const page = await animeCatalogs.list(query("fs.anime.season"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
    const kitsu = kitsuLists(f)[0];
    expect(kitsu?.searchParams.get("filter[season]")).toBe("fall");
    expect(kitsu?.searchParams.get("filter[seasonYear]")).toBe("2026");
    expect(malCalls(f)).toHaveLength(1);
    await animeCatalogs.list(query("fs.anime.top"), f.ctx);
    expect(malCalls(f)).toHaveLength(1);
  });

  it("marks MyAnimeList down for every isolate, so other rows skip it at once", async () => {
    const f = fakeCtx(
      (u) => (isMal(u) ? new Response("{}", { status: 504 }) : route([])(u, null)),
      { keys: MAL_KEY },
    );
    await animeCatalogs.list(query("fs.anime.airing"), f.ctx);
    resetAnimeStore(); // another isolate: no in-memory cooldown, same KV
    const page = await animeCatalogs.list(query("fs.anime.top"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
    expect(malCalls(f)).toHaveLength(1);
    // once the marker has passed, MyAnimeList is asked again
    resetAnimeStore();
    f.ctx.now = NOW + 61_000;
    await animeCatalogs.list(query("fs.anime.season"), f.ctx);
    expect(malCalls(f)).toHaveLength(2);
  });

  it("gives a page built while Kitsu's id lookup failed a one-hour life", async () => {
    let kitsuUp = false;
    const f = fakeCtx(
      (u) => {
        if (isKitsuMap(u) && !kitsuUp) return new Response("{}", { status: 503 });
        return route([malNode(1001)])(u, null);
      },
      { keys: MAL_KEY },
    );
    const q = query("fs.anime.season");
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
    const f = fakeCtx((u) => (up ? route([malNode(1001)])(u, null) : json429()), {
      keys: MAL_KEY,
    });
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
    const f = fakeCtx(
      () => {
        throw new Error("down");
      },
      { keys: MAL_KEY },
    );
    for (const id of ["fs.anime.trending", "fs.anime.airing", "fs.anime.top"]) {
      expect((await animeCatalogs.list(query(id), f.ctx)).metas).toEqual([]);
    }
    const s = await animeCatalogs.list(query("fs.anime.search", "movie", { search: "x" }), f.ctx);
    expect(s.metas).toEqual([]);
  });

  it("filters every row by genre: Kitsu's categories, then MyAnimeList kept to the genre", async () => {
    const f = fakeCtx(route([]), { keys: MAL_KEY });
    const top = await animeCatalogs.list(
      query("fs.anime.top", "series", { genre: "Mecha", skip: 40 }),
      f.ctx,
    );
    expect(top.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
    const kitsu = kitsuLists(f)[0];
    expect(kitsu?.searchParams.get("filter[categories]")).toBe("mecha");
    expect(kitsu?.searchParams.get("page[offset]")).toBe("40");

    resetAnimeStore();
    const rows = [
      malNode(1001, { genres: [{ name: "Comedy" }] }),
      malNode(1002, { genres: [{ name: "Drama" }] }),
      malNode(1003, { genres: [{ name: "Suspense" }] }),
    ];
    const down = fakeCtx((u) => (isKitsuList(u) ? json429() : route(rows)(u, null)), {
      keys: MAL_KEY,
    });
    const comedy = await animeCatalogs.list(
      query("fs.anime.upcoming", "series", { genre: "Comedy" }),
      down.ctx,
    );
    expect(comedy.metas.map((m) => m.id)).toEqual(["mal:1001"]);
    const scan = malCalls(down)[0]?.url;
    expect(scan?.searchParams.get("ranking_type")).toBe("upcoming");
    expect(scan?.searchParams.get("limit")).toBe(String(MAL_GENRE_SCAN));
    // the manifest's Thriller is MyAnimeList's Suspense
    const thriller = await animeCatalogs.list(
      query("fs.anime.top", "series", { genre: "Thriller" }),
      down.ctx,
    );
    expect(thriller.metas.map((m) => m.id)).toEqual(["mal:1003"]);
  });

  it("lists Upcoming from MyAnimeList, by English title where there is one", async () => {
    const f = fakeCtx(
      route([
        malNode(1001, {
          title: "Sekai Saikou no Ansatsusha 2nd Season",
          alternative_titles: { en: "The World's Finest Assassin Season 2" },
        }),
      ]),
      { keys: MAL_KEY },
    );
    const page = await animeCatalogs.list(query("fs.anime.upcoming"), f.ctx);
    expect(page.metas.map((m) => m.name)).toEqual(["The World's Finest Assassin Season 2"]);
    expect(f.calls[0]?.url.searchParams.get("ranking_type")).toBe("upcoming");
  });

  it("gives Kitsu's romaji-only items MyAnimeList's English title, and names no year twice", async () => {
    const assassin = "Sekai Saikou no Ansatsusha, Isekai Kizoku ni Tensei suru 2nd Season";
    const kitsuRows = {
      data: [
        {
          id: "48903",
          attributes: { canonicalTitle: assassin, titles: { en_jp: assassin }, subtype: "TV" },
          relationships: { mappings: { data: [{ type: "mappings", id: "m2" }] } },
        },
        {
          id: "6006",
          attributes: {
            canonicalTitle: "Doraemon (2005)",
            titles: { en_jp: "Doraemon (2005)" },
            subtype: "TV",
            startDate: "2005-04-15",
          },
          relationships: { mappings: { data: [{ type: "mappings", id: "m1" }] } },
        },
        {
          id: "11",
          attributes: { canonicalTitle: "Naruto", titles: { en: "Naruto" }, subtype: "TV" },
          relationships: { mappings: { data: [{ type: "mappings", id: "m3" }] } },
        },
      ],
      included: [
        { type: "mappings", id: "m1", attributes: { externalSite: "anidb", externalId: "4" } },
        {
          type: "mappings",
          id: "m2",
          attributes: { externalSite: "myanimelist/anime", externalId: "6001" },
        },
        {
          type: "mappings",
          id: "m3",
          attributes: { externalSite: "myanimelist/anime", externalId: "20" },
        },
      ],
    };
    const english = "The World's Finest Assassin Gets Reincarnated as an Aristocrat Season 2";
    let malUp = true;
    const routed: Route = (u) => {
      if (isKitsuList(u)) return kitsuRows;
      if (isMal(u) && !malUp) return json429();
      if (isMal(u) && u.pathname === "/v2/anime/6001") {
        return { id: 6001, title: assassin, alternative_titles: { en: english } };
      }
      return undefined;
    };
    const upcoming = query("fs.anime.upcoming", "series", { genre: "Action" });
    const f = fakeCtx(routed, { keys: MAL_KEY });
    const page = await animeCatalogs.list(upcoming, f.ctx);
    expect(page.metas.map((m) => m.name)).toEqual([english, "Doraemon", "Naruto"]);
    expect(page.metas[1]?.releaseInfo).toBe("2005");
    // only the romaji-only item with a MyAnimeList id is looked up (a genre row's first page
    // also scans MyAnimeList's upcoming list, unused here)
    const details = malCalls(f).filter((c) => c.url.pathname !== "/v2/anime/ranking");
    expect(details.map((c) => c.url.pathname)).toEqual(["/v2/anime/6001"]);
    expect(details[0]?.headers.get("X-MAL-CLIENT-ID")).toBe("client-123");
    expect(page.ttlSeconds).toBe(EDGE_TTL_S);

    // MyAnimeList down: the romaji title stays, and the page is rebuilt within the hour
    resetAnimeStore();
    malUp = false;
    const down = fakeCtx(routed, { keys: MAL_KEY });
    const again = await animeCatalogs.list(upcoming, down.ctx);
    expect(again.metas[0]?.name).toBe(assassin);
    expect(again.ttlSeconds).toBe(PARTIAL_TTL_S);
  });

  it("keeps only search results whose titles hold every word of the query", async () => {
    const movies = [
      malNode(1001, {
        media_type: "movie",
        title: "Kimi no Na wa.",
        alternative_titles: { en: "Your Name." },
      }),
      malNode(1002, {
        media_type: "movie",
        title: "Bleach: Memories of Nobody",
        alternative_titles: {},
      }),
      malNode(1003, { media_type: "movie", title: "Digimon Adventure: Our War Game!" }),
      malNode(1004, { media_type: "movie", title: "Name of the Wind", alternative_titles: {} }),
    ];
    const f = fakeCtx(route(movies), { keys: MAL_KEY });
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
    expect(f.calls[0]?.url.searchParams.get("q")).toBe("your name");
    noRetiredHosts(f);
  });

  it("searches with the addon's engine first, specials included for series", async () => {
    const f = fakeCtx(
      (u) =>
        isKitsuList(u)
          ? { data: [kitsuItem("9", "Nine", "OVA")] }
          : route([malNode(1001)])(u, null),
      { keys: MAL_KEY, settings: { animeSearch: "kitsu" } },
    );
    const page = await animeCatalogs.list(
      query("fs.anime.search", "series", { search: "nine" }),
      f.ctx,
    );
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
    expect(f.calls[0]?.url.searchParams.get("filter[text]")).toBe("nine");
    expect(f.calls[0]?.url.searchParams.get("filter[subtype]")).toBe("TV,ONA,OVA,special");
    expect(malCalls(f)).toHaveLength(0);
  });
});
