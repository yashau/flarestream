import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { findCatalog, type BrowseType } from "@shared/browse.ts";
import type { CatalogQuery } from "../types.ts";
import { animeCatalogs, FRESH_S } from "./catalogs.ts";
import { fakeCtx, json429, mappings, media, NOW, type Route } from "./fake.ts";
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

const isAnilist = (u: URL) => u.host === "graphql.anilist.co";
const isKitsuMap = (u: URL) => u.host === "kitsu.io" && u.pathname.endsWith("/mappings");

/** AniList lists answer `items`; Kitsu maps MAL 1001 → kitsu 77; everything else 404. */
const anilistRoute =
  (items: unknown[]): Route =>
  (u) => {
    if (isAnilist(u)) return { data: { Page: { media: items } } };
    if (isKitsuMap(u)) return mappings([[1001, 77]]);
    return undefined;
  };

beforeEach(() => resetAnimeStore());
afterEach(() => vi.unstubAllGlobals());

describe("anime catalogs", () => {
  it("lists AniList trending with Kitsu ids where Kitsu maps them, then serves KV", async () => {
    const f = fakeCtx(anilistRoute([media(1), media(2), media(3, { format: "MOVIE" })]));
    const page = await animeCatalogs.list(query("fs.anime.trending"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:77", "mal:1002"]);
    expect(page.metas[0]).toEqual({
      id: "kitsu:77",
      type: "series",
      name: "Anime 1",
      poster: "https://img.example/1.jpg",
      posterShape: "poster",
      description: "A story.\nMore & more.",
      releaseInfo: "2026",
      genres: ["Action"],
    });
    const gql = f.calls[0]?.body as { variables: Record<string, unknown> };
    expect(gql.variables).toMatchObject({ sort: ["TRENDING_DESC"], page: 1, perPage: 20 });
    expect(gql.variables).toMatchObject({ isAdult: false, format: ["TV", "TV_SHORT", "ONA"] });
    expect(gql.variables).not.toHaveProperty("genre");
    const mapUrl = f.calls[1]?.url;
    expect(mapUrl?.searchParams.get("filter[externalId]")).toBe("1001,1002");
    // Kitsu only sends the mapping's item (the Kitsu id) when it is included
    expect(mapUrl?.searchParams.get("include")).toBe("item");
    // measured: a cold page costs 2 remote calls (AniList + one Kitsu mapping batch)
    expect(f.calls).toHaveLength(2);
    await animeCatalogs.list(query("fs.anime.trending"), f.ctx);
    expect(f.calls).toHaveLength(2);
  });

  it("falls back to this season's most followed titles for Trending, never an all-time list", async () => {
    const f = fakeCtx((u) => {
      if (u.host === "graphql.anilist.co") return new Response("{}", { status: 403 });
      if (u.host === "api.jikan.moe") return { data: [{ mal_id: 6, title: "Six", type: "TV" }] };
      if (isKitsuMap(u)) return { data: [] };
      return { data: [{ id: "1", attributes: { canonicalTitle: "All-time", subtype: "TV" } }] };
    });
    const page = await animeCatalogs.list(query("fs.anime.trending"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["mal:6"]);
    const jikan = f.calls.find((c) => c.url.host === "api.jikan.moe")?.url;
    expect(jikan?.pathname).toBe("/v4/seasons/2026/fall");
    expect(f.calls.some((c) => c.url.pathname.includes("/trending/"))).toBe(false);
    // AniList refused (403): it rests, so the next row goes straight to its next service
    const before = f.calls.filter((c) => c.url.host === "graphql.anilist.co").length;
    await animeCatalogs.list(query("fs.anime.upcoming"), f.ctx);
    expect(f.calls.filter((c) => c.url.host === "graphql.anilist.co")).toHaveLength(before);
  });

  it("uses the official MyAnimeList API with MAL_CLIENT_ID, Jikan without it", async () => {
    const malRoute: Route = (u) => {
      if (u.host === "api.myanimelist.net")
        return { data: [{ node: { id: 5, title: "Five", media_type: "tv" } }] };
      if (u.host === "api.jikan.moe") return { data: [{ mal_id: 6, title: "Six", type: "TV" }] };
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

  it("falls through to AniList when Jikan is rate-limited, and rests Jikan after", async () => {
    const route: Route = (u) => {
      if (u.host === "api.jikan.moe") return json429();
      return anilistRoute([media(1)])(u, null);
    };
    const f = fakeCtx(route);
    const page = await animeCatalogs.list(query("fs.anime.season"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:77"]);
    const gql = f.calls.find((c) => isAnilist(c.url))?.body as { variables: object };
    expect(gql.variables).toMatchObject({ season: "FALL", seasonYear: 2026 });
    const jikanCalls = () => f.calls.filter((c) => c.url.host === "api.jikan.moe").length;
    expect(jikanCalls()).toBe(1);
    await animeCatalogs.list(query("fs.anime.top"), f.ctx);
    expect(jikanCalls()).toBe(1);
  });

  it("marks Jikan down for every isolate, so other rows skip it at once", async () => {
    const route: Route = (u) => {
      if (u.host === "api.jikan.moe") return new Response("{}", { status: 504 });
      return anilistRoute([media(1)])(u, null);
    };
    const f = fakeCtx(route);
    await animeCatalogs.list(query("fs.anime.airing"), f.ctx);
    resetAnimeStore(); // another isolate: no in-memory cooldown, same KV
    const page = await animeCatalogs.list(query("fs.anime.top"), f.ctx);
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:77"]);
    expect(f.calls.filter((c) => c.url.host === "api.jikan.moe")).toHaveLength(1);
    // once the marker has passed, Jikan is asked again
    resetAnimeStore();
    f.ctx.now = NOW + 61_000;
    await animeCatalogs.list(query("fs.anime.season"), f.ctx);
    expect(f.calls.filter((c) => c.url.host === "api.jikan.moe")).toHaveLength(2);
  });

  it("gives a page built while Kitsu's id lookup failed a one-hour life", async () => {
    let kitsuUp = false;
    const f = fakeCtx((u) => {
      if (isKitsuMap(u) && !kitsuUp) return new Response("{}", { status: 503 });
      return anilistRoute([media(1)])(u, null);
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
    const route: Route = (u) => (up ? anilistRoute([media(1)])(u, null) : json429());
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

  it("filters by genre through AniList and pages by skip", async () => {
    const f = fakeCtx(anilistRoute([media(1)]));
    await animeCatalogs.list(query("fs.anime.top", "series", { genre: "Mecha", skip: 40 }), f.ctx);
    expect(f.calls[0]?.body).toMatchObject({
      variables: { genre: "Mecha", sort: ["SCORE_DESC"], page: 3 },
    });
  });

  it("searches with the addon's engine first, specials included for series", async () => {
    const route: Route = (u) => {
      if (u.host === "kitsu.io" && u.pathname.endsWith("/anime"))
        return { data: [{ id: "9", attributes: { canonicalTitle: "Nine", subtype: "OVA" } }] };
      return anilistRoute([media(1)])(u, null);
    };
    const f = fakeCtx(route, { settings: { animeSearch: "kitsu" } });
    const page = await animeCatalogs.list(
      query("fs.anime.search", "series", { search: "nine" }),
      f.ctx,
    );
    expect(page.metas.map((m) => m.id)).toEqual(["kitsu:9"]);
    expect(f.calls[0]?.url.searchParams.get("filter[text]")).toBe("nine");
    expect(f.calls[0]?.url.searchParams.get("filter[subtype]")).toBe("TV,ONA,OVA,special");
    expect(f.calls.some((c) => isAnilist(c.url))).toBe(false);
  });
});
