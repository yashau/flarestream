import { describe, expect, it, vi } from "vite-plus/test";
import { createKvCache } from "../lib/kv-cache.ts";
import { memoryKv } from "../sources/fetch-mock.ts";
import {
  ANIME_ID_BUCKETS,
  ANIME_IDS_LOCK_S,
  anilistForSeason,
  ANIME_IDS_REFRESH_S,
  bucketOf,
  buildBuckets,
  createAnimeIdResolver,
  parseAnimeIds,
  parseKitsuMappings,
} from "./ids.ts";

const DATASET = {
  "1": { tvdb_id: 72025, tvdb_season: 1, tvdb_epoffset: 0, mal_id: 290, anilist_id: 290 },
  "3": { tvdb_id: 70973, tvdb_season: 2, tvdb_epoffset: 12, mal_id: 1225, anilist_id: 1225 },
  "7": { tvdb_epoffset: 0, imdb_id: "tt0119698,tt1", mal_id: "164,165", anilist_id: 164 },
  "69": { tvdb_id: 81797, tvdb_season: -1, tvdb_epoffset: 0, imdb_id: "tt0388629", mal_id: 21 },
  bad: { tvdb_id: 1 },
};

const KITSU = {
  data: [
    { attributes: { externalSite: "myanimelist/anime", externalId: "1225" } },
    { attributes: { externalSite: "hulu", externalId: "50019061" } },
    { attributes: { externalSite: "thetvdb", externalId: "70973" } },
    { attributes: { externalSite: "anilist/anime", externalId: "1225" } },
    { attributes: { externalSite: "anidb", externalId: "3" } },
  ],
};

describe("anime id dataset", () => {
  it("parses entries, comma lists and absolute seasons; skips bad keys", () => {
    const entries = parseAnimeIds(DATASET);
    expect(entries.map((e) => e.anidb)).toEqual([1, 3, 7, 69]);
    expect(entries[2]).toEqual({
      anidb: 7,
      tvdb: null,
      season: null,
      offset: 0,
      imdb: "tt0119698",
      tmdbMovie: null,
      tmdbShow: null,
      mal: [164, 165],
      anilist: [164],
    });
    expect(entries[3]).toMatchObject({ tvdb: 81797, season: -1, imdb: "tt0388629" });
  });

  it("indexes every id kind into stable buckets", () => {
    const buckets = buildBuckets(parseAnimeIds(DATASET));
    expect(buckets).toHaveLength(ANIME_ID_BUCKETS);
    for (const key of ["a3", "m1225", "l1225", "t70973", "m165"]) {
      expect(buckets[bucketOf(key)]?.[key]?.length).toBeGreaterThan(0);
    }
    expect(bucketOf("a3")).toBe(bucketOf("a3"));
    expect(bucketOf("a3")).toBeLessThan(ANIME_ID_BUCKETS);
  });

  it("reads Kitsu's mappings", () => {
    expect(parseKitsuMappings(KITSU)).toEqual({ anidb: 3, mal: 1225, anilist: 1225, tvdb: 70973 });
    expect(parseKitsuMappings(null)).toEqual({ anidb: null, mal: null, anilist: null, tvdb: null });
  });

  it("picks the AniList id of a TVDB season, split cours by episode", () => {
    const entries = parseAnimeIds({
      "10": { tvdb_id: 5, tvdb_season: 1, tvdb_epoffset: 0, anilist_id: 100 },
      "11": { tvdb_id: 5, tvdb_season: 2, tvdb_epoffset: 0, anilist_id: 200 },
      "12": { tvdb_id: 5, tvdb_season: 2, tvdb_epoffset: 12, anilist_id: 201 },
      "13": { tvdb_id: 5, tvdb_season: 0, tvdb_epoffset: 0, anilist_id: 900 },
    });
    expect(anilistForSeason(entries, 1, 3)).toBe(100);
    expect(anilistForSeason(entries, 2, 12)).toBe(200);
    expect(anilistForSeason(entries, 2, 13)).toBe(201);
    expect(anilistForSeason(entries, 2, null)).toBe(201);
    expect(anilistForSeason(entries, 3, 1)).toBeNull();
    const absolute = parseAnimeIds({ "69": { tvdb_id: 81797, tvdb_season: -1, anilist_id: 21 } });
    expect(anilistForSeason(absolute, 4, 90)).toBe(21);
  });
});

describe("anime id resolver", () => {
  function setup() {
    let now = Date.parse("2026-12-10T00:00:00Z");
    const fetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.startsWith("https://data.example/")) return Response.json(DATASET);
      if (url.startsWith("https://kitsu.example/anime/7442/mappings")) return Response.json(KITSU);
      return new Response("{}", { status: 404 });
    });
    const cache = memoryKv();
    const resolver = createAnimeIdResolver({
      store: createKvCache(cache),
      fetch: fetch as unknown as typeof globalThis.fetch,
      now: () => now,
      datasetUrl: "https://data.example/anime_ids.json",
      kitsuApi: "https://kitsu.example",
    });
    return { fetch, cache, resolver, advance: (ms: number) => (now += ms) };
  }

  it("maps a Kitsu id through its AniDB id, building the KV index once", async () => {
    const { fetch, cache, resolver } = setup();
    expect(await resolver.byKitsu(7442)).toEqual({
      kitsuId: 7442,
      anidbId: 3,
      malId: 1225,
      anilistId: 1225,
      tvdbId: 70973,
      tvdbSeason: 2,
      episodeOffset: 12,
      imdbId: null,
      tmdbMovieId: null,
      tmdbShowId: null,
    });
    expect(await resolver.byKitsu(7442)).toMatchObject({ anidbId: 3 });
    const urls = fetch.mock.calls.map((c) => String(c[0]));
    expect(urls.filter((u) => u.includes("data.example"))).toHaveLength(1);
    expect(urls.filter((u) => u.includes("kitsu.example"))).toHaveLength(1);
    expect([...cache.store.keys()].filter((k) => /^anime:ids:v1:b\d+$/.test(k))).toHaveLength(
      ANIME_ID_BUCKETS,
    );
    expect((await resolver.byTvdb(81797))[0]).toMatchObject({ anidb: 69, season: -1 });
  });

  it("maps MyAnimeList and AniList ids through the same index, with no Kitsu call", async () => {
    const { fetch, resolver } = setup();
    expect(await resolver.byMal(165)).toEqual({
      kitsuId: null,
      anidbId: 7,
      malId: 165,
      anilistId: 164,
      tvdbId: null,
      tvdbSeason: null,
      episodeOffset: 0,
      imdbId: "tt0119698",
      tmdbMovieId: null,
      tmdbShowId: null,
    });
    expect(await resolver.byAnilist(1225)).toMatchObject({
      anidbId: 3,
      malId: 1225,
      anilistId: 1225,
      tvdbId: 70973,
      tvdbSeason: 2,
      episodeOffset: 12,
    });
    expect(await resolver.byMal(999_999)).toBeNull();
    expect(fetch.mock.calls.filter((c) => String(c[0]).includes("kitsu"))).toHaveLength(0);
  });

  it("never downloads the dataset for read-only lookups", async () => {
    const { fetch, resolver } = setup();
    expect(await resolver.byTvdb(81797, { readOnly: true })).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    await resolver.byKitsu(7442);
    expect((await resolver.byTvdb(81797, { readOnly: true }))[0]).toMatchObject({ anidb: 69 });
  });

  it("returns null for unknown Kitsu ids and remembers the miss", async () => {
    const { fetch, resolver } = setup();
    expect(await resolver.byKitsu(1).catch(() => "threw")).toBe("threw");
    expect(await resolver.byKitsu(1)).toBeNull();
    expect(fetch.mock.calls.filter((c) => String(c[0]).includes("/anime/1/"))).toHaveLength(1);
  });

  const datasetCalls = (fetch: ReturnType<typeof setup>["fetch"]) =>
    fetch.mock.calls.filter((c) => String(c[0]).includes("data.example")).length;

  it("warm(): builds a missing index once, then reads it as fresh", async () => {
    const { fetch, cache, resolver } = setup();
    expect(await Promise.all([resolver.warm(), resolver.warm()])).toEqual(["built", "built"]);
    expect(datasetCalls(fetch)).toBe(1);
    expect(cache.store.has("anime:ids:v1:built")).toBe(true);
    expect(await resolver.warm()).toBe("fresh");
    expect(datasetCalls(fetch)).toBe(1);
    // the built index answers read-only lookups
    expect((await resolver.byTvdb(81797, { readOnly: true }))[0]).toMatchObject({ anidb: 69 });
  });

  it("warm(): leaves a build another isolate holds the lock for, until the lock is old", async () => {
    const a = setup();
    const b = createAnimeIdResolver({
      store: createKvCache(a.cache),
      fetch: a.fetch as unknown as typeof globalThis.fetch,
      now: () => Date.parse("2026-12-10T00:00:00Z"),
      datasetUrl: "https://data.example/anime_ids.json",
    });
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    a.fetch.mockImplementationOnce(async () => {
      await gate;
      return Response.json(DATASET);
    });
    const first = a.resolver.warm();
    await vi.waitFor(() => expect(datasetCalls(a.fetch)).toBe(1));
    expect(await b.warm()).toBe("busy");
    release();
    expect(await first).toBe("built");
    expect(await b.warm()).toBe("fresh");
    expect(datasetCalls(a.fetch)).toBe(1);
  });

  it("warm(): a stale index is rebuilt; a failed build lets the next warm-up retry after the lock", async () => {
    const { fetch, resolver, advance } = setup();
    fetch.mockImplementationOnce(async () => new Response("down", { status: 500 }));
    fetch.mockImplementationOnce(async () => new Response("down", { status: 500 }));
    await expect(resolver.warm()).rejects.toThrow();
    // this isolate's lock still stands: a second call now is "busy", not a second download
    expect(await resolver.warm()).toBe("busy");
    advance(ANIME_IDS_LOCK_S * 1000);
    expect(await resolver.warm()).toBe("built");
    expect(datasetCalls(fetch)).toBe(3);
    advance(ANIME_IDS_REFRESH_S * 1000 - 1);
    expect(await resolver.warm()).toBe("fresh");
    advance(2);
    expect(await resolver.warm()).toBe("built");
    expect(datasetCalls(fetch)).toBe(4);
  });

  it("rebuilds a stale index in the background", async () => {
    const { fetch, resolver, advance } = setup();
    await resolver.byKitsu(7442);
    advance(ANIME_IDS_REFRESH_S * 1000 + 60 * 60_000);
    const work: (() => Promise<unknown>)[] = [];
    // a fresh bucket read (memo expired) notices the stale index
    await resolver.byTvdb(72025, { background: (w) => work.push(w) });
    expect(work).toHaveLength(1);
    await work[0]?.();
    expect(fetch.mock.calls.filter((c) => String(c[0]).includes("data.example"))).toHaveLength(2);
  });
});
