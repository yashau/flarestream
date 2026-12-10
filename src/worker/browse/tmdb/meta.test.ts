import { describe, expect, it } from "vite-plus/test";
import { BROWSE_DEFAULTS } from "@shared/browse.ts";
import { parseMediaRequest } from "../../meta/request.ts";
import { MemoryKv, T0 } from "../../routes/test-fakes.ts";
import type { BrowseCtx, MetaQuery } from "../types.ts";
import { finalizeMeta } from "./links.ts";
import { ID_KV_PREFIX, parseMetaId, tmdbMetaBuilder } from "./meta.ts";
import { MOVIE_RECENT_TTL_S, MOVIE_TTL_S } from "./meta-movie.ts";
import { SERIES_AIRING_TTL_S, SERIES_TTL_S, SERIES_UNMAPPED_TTL_S } from "./meta-series.ts";
import { fakeTmdbFetch, imdbMirror, MOVIE, series, type FakeTmdb } from "./test-fixtures.ts";

function ctx(data: FakeTmdb, over: Partial<BrowseCtx> = {}) {
  const kv = new MemoryKv();
  const { fetch, calls } = fakeTmdbFetch(data);
  const c: BrowseCtx = {
    keys: { tmdb: "v3-test-key" },
    settings: { ...BROWSE_DEFAULTS },
    kv: kv as unknown as KVNamespace,
    edge: null,
    origin: "https://stream.example.com",
    manifestUrl: "https://stream.example.com/u/tok/manifest.json",
    fetch,
    signal: new AbortController().signal,
    now: T0,
    // cache writes run at once (the memory KV stores synchronously)
    background: (work) => void work(),
    ...over,
  };
  return { c, kv, calls };
}

const build = async (q: MetaQuery, c: BrowseCtx) => {
  const res = await tmdbMetaBuilder.build(q, c);
  if (!res) throw new Error("no meta");
  return res;
};

const tmdbPaths = (calls: URL[]) =>
  calls.filter((u) => u.hostname === "api.themoviedb.org").map((u) => u.pathname);

describe("meta ids", () => {
  it("accepts tt, tmdb: and tvdb: title ids only", () => {
    expect(parseMetaId("tt0133093")).toEqual({ kind: "imdb", id: "tt0133093" });
    expect(parseMetaId("tmdb:603")).toEqual({ kind: "tmdb", id: 603 });
    expect(parseMetaId("tvdb:81189")).toEqual({ kind: "tvdb", id: 81189 });
    for (const bad of ["tt0903747:1:1", "tmdb:0", "kitsu:1", "tmdb:abc", "603"]) {
      expect(parseMetaId(bad), bad).toBeNull();
    }
  });
});

describe("movie meta", () => {
  const data: FakeTmdb = {
    movies: { 603: MOVIE },
    find: { tt0133093: { movie_results: [{ id: 603 }] } },
  };

  it("builds a full movie meta from one TMDB call after the id lookup", async () => {
    const { c, calls } = ctx(data);
    const { meta, ttlSeconds } = await build({ type: "movie", id: "tt0133093" }, c);
    expect(tmdbPaths(calls)).toEqual(["/3/find/tt0133093", "/3/movie/603"]);
    const details = calls[1];
    expect(details?.searchParams.get("append_to_response")).toBe(
      "credits,videos,images,release_dates,external_ids,translations",
    );
    expect(details?.searchParams.get("include_image_language")).toBe("en,null");
    expect(ttlSeconds).toBe(MOVIE_TTL_S);
    expect(meta).toMatchObject({
      id: "tt0133093",
      type: "movie",
      name: "The Matrix",
      releaseInfo: "1999",
      released: "1999-03-31T12:00:00.000Z",
      runtime: "136 min",
      description: "A hacker learns the truth.",
      genres: ["Action", "Science Fiction"],
      poster: "https://image.tmdb.org/t/p/w500/poster.jpg",
      background: "https://image.tmdb.org/t/p/w1280/bd-textless.jpg",
      logo: "https://image.tmdb.org/t/p/w500/logo-en.png",
      country: "United States of America",
      language: "English",
      website: "https://www.example.com/matrix",
      director: ["Lana Wachowski"],
      writer: ["Lana Wachowski"],
      cast: ["Keanu Reeves", "Laurence Fishburne", "Carrie-Anne Moss"],
      trailers: [{ source: "yt-en", type: "Trailer", name: "Official Trailer" }],
      trailerStreams: [{ ytId: "yt-en", title: "Official Trailer" }],
      behaviorHints: { defaultVideoId: "tt0133093", hasScheduledVideos: false },
    });
    expect(meta.app_extras?.cast?.[0]).toEqual({
      name: "Keanu Reeves",
      character: "Neo",
      photo: "https://image.tmdb.org/t/p/w276_and_h350_face/keanu.jpg",
      tmdbId: 1,
    });
    // a reissue's NR does not erase the real rating
    expect(meta.app_extras?.certifications).toEqual({ US: "R", DE: "16" });
    expect(meta.links?.find((l) => l.category === "imdb")?.url).toBe(
      "https://imdb.com/title/tt0133093",
    );
  });

  it("keeps the requested id and points other stream addons at the IMDb id", async () => {
    const { c } = ctx(data);
    const { meta } = await build({ type: "movie", id: "tmdb:603" }, c);
    expect(meta.id).toBe("tmdb:603");
    expect(meta.behaviorHints?.defaultVideoId).toBe("tt0133093");
  });

  it("caches the id lookup, misses included", async () => {
    const { c, kv, calls } = ctx(data);
    await build({ type: "movie", id: "tt0133093" }, c);
    await build({ type: "movie", id: "tt0133093" }, c);
    expect(tmdbPaths(calls).filter((p) => p.startsWith("/3/find"))).toHaveLength(1);
    expect(await tmdbMetaBuilder.build({ type: "movie", id: "tt9999999" }, c)).toBeNull();
    expect(kv.store.get(`${ID_KV_PREFIX}movie:imdb:tt9999999`)).toMatchObject({
      value: JSON.stringify({ id: null }),
      ttl: 86_400,
    });
  });

  it("uses a short cache for recent movies and the user's language for art", async () => {
    const recent = { ...MOVIE, release_date: "2026-11-20" };
    const { c, calls } = ctx(
      { movies: { 603: recent } },
      { settings: { ...BROWSE_DEFAULTS, language: "de-DE" } },
    );
    const { meta, ttlSeconds } = await build({ type: "movie", id: "tmdb:603" }, c);
    expect(ttlSeconds).toBe(MOVIE_RECENT_TTL_S);
    expect(meta.logo).toBe("https://image.tmdb.org/t/p/w500/logo-de.png");
    expect(calls[0]?.searchParams.get("language")).toBe("de-DE");
    expect(calls[0]?.searchParams.get("include_video_language")).toBe("de,en,null");
  });

  it("returns nothing without a TMDB key, for a wrong type, or an unknown title", async () => {
    const { c, calls } = ctx(data, { keys: {} });
    expect(await tmdbMetaBuilder.build({ type: "movie", id: "tt0133093" }, c)).toBeNull();
    expect(calls).toHaveLength(0);
    const typed = ctx(data);
    expect(await tmdbMetaBuilder.build({ type: "series", id: "tt0133093" }, typed.c)).toBeNull();
    expect(await tmdbMetaBuilder.build({ type: "movie", id: "tmdb:404" }, typed.c)).toBeNull();
  });
});

describe("series meta", () => {
  const show = series(20, 13);
  const allSeasons = imdbMirror(show);

  it("lists every episode of a 20-season show with tt:S:E ids our stream route accepts", async () => {
    const { c, calls } = ctx({ tv: { 1396: show }, cinemeta: { tt0903747: allSeasons } });
    const { meta, ttlSeconds } = await build({ type: "series", id: "tmdb:1396" }, c);
    // details, then the 21 seasons (262 episodes) split over three parallel calls
    const seasonCalls = calls
      .slice(1)
      .filter((u) => u.hostname === "api.themoviedb.org")
      .map((u) => u.searchParams.get("append_to_response")?.split(",") ?? []);
    expect(tmdbPaths(calls)[0]).toBe("/3/tv/1396");
    expect(seasonCalls).toHaveLength(3);
    expect(seasonCalls.flat()).toEqual(Array.from({ length: 21 }, (_, n) => `season/${n}`));
    expect(Math.max(...seasonCalls.map((c) => c.length))).toBeLessThanOrEqual(20);
    expect(ttlSeconds).toBe(SERIES_TTL_S);
    const videos = meta.videos ?? [];
    expect(videos).toHaveLength(2 + 20 * 13);
    expect(new Set(videos.map((v) => v.id)).size).toBe(videos.length);
    expect(videos[0]).toMatchObject({ id: "tt0903747:0:1", season: 0, episode: 1 });
    expect(videos.at(-1)).toMatchObject({
      id: "tt0903747:20:13",
      title: "S20E13 title",
      season: 20,
      episode: 13,
      available: true,
      runtime: "45 min",
      rating: "8.1",
      thumbnail: "https://image.tmdb.org/t/p/w500/still-20-13.jpg",
      seasonPoster: "https://image.tmdb.org/t/p/w500/season-20.jpg",
    });
    for (const v of videos) {
      const req = parseMediaRequest("series", v.id);
      expect(req, v.id).toMatchObject({
        imdbId: "tt0903747",
        season: v.season,
        episode: v.episode,
      });
    }
    expect(meta).toMatchObject({
      id: "tmdb:1396",
      name: "Long Show",
      releaseInfo: "2001–2020",
      runtime: "45 min",
      writer: ["Vince Gilligan"],
      behaviorHints: { hasScheduledVideos: false },
    });
    expect(meta.app_extras?.writers?.[0]).toMatchObject({ name: "Vince Gilligan", tmdbId: 66633 });
    expect(meta.app_extras?.certifications).toEqual({ US: "TV-MA", DE: "16" });
  });

  it("uses tmdb: ids for episodes IMDb does not have", async () => {
    const anime = series(3, 12);
    const { c } = ctx({
      tv: { 1396: anime },
      find: { tt0903747: { tv_results: [{ id: 1396 }] } },
      cinemeta: { tt0903747: imdbMirror(anime, [0, 1, 2]) },
    });
    const { meta } = await build({ type: "series", id: "tt0903747" }, c);
    const ids = (s: number) => (meta.videos ?? []).filter((v) => v.season === s).map((v) => v.id);
    expect(ids(0)[0]).toBe("tt0903747:0:1");
    expect(ids(1)[0]).toBe("tt0903747:1:1");
    expect(ids(2)[11]).toBe("tt0903747:2:12");
    // season 3 is not on IMDb (yet)
    expect(ids(3)[0]).toBe("tmdb:1396:3:1");
    expect(ids(3)[11]).toBe("tmdb:1396:3:12");
    for (const id of ids(3)) {
      expect(parseMediaRequest("series", id)?.tmdbId, id).toBe(1396);
    }
  });

  it("keeps IMDb ids when Cinemeta cannot be asked, and tmdb: ids without an IMDb id", async () => {
    const down = ctx({ tv: { 1396: series(2, 3) }, cinemeta: { tt0903747: "fail" } });
    const { meta, ttlSeconds } = await build({ type: "series", id: "tmdb:1396" }, down.c);
    expect(meta.videos?.map((v) => v.id)).toContain("tt0903747:2:3");
    // rebuilt soon, with IMDb's list
    expect(ttlSeconds).toBe(SERIES_UNMAPPED_TTL_S);
    const noImdb = series(1, 2, { external_ids: { imdb_id: null } });
    const plain = ctx({ tv: { 1396: noImdb } });
    const res = await build({ type: "series", id: "tmdb:1396" }, plain.c);
    expect(res.meta.videos?.map((v) => v.id)).toEqual([
      "tmdb:1396:0:1",
      "tmdb:1396:0:2",
      "tmdb:1396:1:1",
      "tmdb:1396:1:2",
    ]);
    expect(plain.calls.some((u) => u.hostname === "v3-cinemeta.strem.io")).toBe(false);
  });

  it("resolves tvdb: ids and marks an airing show's unaired episodes", async () => {
    const airing = series(1, 3, {
      status: "Returning Series",
      next_episode_to_air: { season_number: 2, episode_number: 1, air_date: "2026-12-20" },
      seasons: [
        { season_number: 1, episode_count: 3 },
        { season_number: 2, episode_count: 1 },
      ],
    });
    const seasonData = (n: number) =>
      n === 2
        ? {
            season_number: 2,
            episodes: [{ episode_number: 1, air_date: "2026-12-20" }, { episode_number: 2 }],
          }
        : airing.seasonData(n);
    const { c } = ctx({
      tv: { 1396: { tv: airing.tv, seasonData } },
      find: { "81189": { tv_results: [{ id: 1396 }] } },
      cinemeta: {
        tt0903747: [
          ...imdbMirror(airing, [1]),
          { season: 2, episode: 1, released: "2026-12-21T02:00:00.000Z" },
          { season: 2, episode: 2 },
        ],
      },
    });
    const { meta, ttlSeconds } = await build({ type: "series", id: "tvdb:81189" }, c);
    expect(ttlSeconds).toBe(SERIES_AIRING_TTL_S);
    expect(meta.releaseInfo).toBe("2001–");
    expect(meta.behaviorHints?.hasScheduledVideos).toBe(true);
    const s2 = (meta.videos ?? []).filter((v) => v.season === 2);
    expect(s2).toEqual([
      expect.objectContaining({
        id: "tt0903747:2:1",
        available: false,
        released: "2026-12-20T12:00:00.000Z",
        title: "Episode 1",
      }),
      expect.objectContaining({ id: "tt0903747:2:2", available: false, title: "Episode 2" }),
    ]);
    expect(s2[1]?.released).toBeUndefined();
  });

  it("fails (so the dispatcher answers 404) when a season call fails", async () => {
    const { c, calls } = ctx({ tv: { 1396: series(2, 2) } });
    const broken = {
      ...c,
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await c.fetch(input, init);
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        return url.includes("season%2F") ? new Response("busy", { status: 503 }) : res;
      },
    };
    await expect(
      tmdbMetaBuilder.build({ type: "series", id: "tmdb:1396" }, broken),
    ).rejects.toThrow(/HTTP 503/);
    expect(calls.length).toBeGreaterThan(0);
  });

  it("finishes per request: region rating, cast count, Discover genre links", async () => {
    const { c } = ctx({ tv: { 1396: show }, cinemeta: { tt0903747: allSeasons } });
    const { meta } = await build({ type: "series", id: "tmdb:1396" }, c);
    const out = finalizeMeta(meta, { region: "DE", castCount: 0 }, c.manifestUrl);
    expect(out.ageRating).toBe("16");
    expect(out.app_extras?.cast).toEqual([]);
    expect(out.links?.find((l) => l.category === "Genres")?.url).toBe(
      `stremio:///discover/${encodeURIComponent(c.manifestUrl)}/series/fs.tmdb.genre?genre=Drama`,
    );
    // the cached meta stays addon-neutral
    expect(JSON.stringify(meta)).not.toContain("/u/tok/");
  });
});
