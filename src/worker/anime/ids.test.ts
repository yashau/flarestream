import { describe, expect, it, vi } from "vite-plus/test";
import { memoryKv } from "../sources/fetch-mock.ts";
import {
  ANIME_ID_BUCKETS,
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
      cache,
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

  it("returns null for unknown Kitsu ids and remembers the miss", async () => {
    const { fetch, resolver } = setup();
    expect(await resolver.byKitsu(1).catch(() => "threw")).toBe("threw");
    expect(await resolver.byKitsu(1)).toBeNull();
    expect(fetch.mock.calls.filter((c) => String(c[0]).includes("/anime/1/"))).toHaveLength(1);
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
