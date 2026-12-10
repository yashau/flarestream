import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { json, mockFetch, must, notFound } from "../sources/fetch-mock.ts";
import { createTmdbClient, detailsToFragment, detectTmdbAuthMode } from "./tmdb.ts";
import { parseMediaRequest } from "./request.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const V3 = "0123456789abcdef0123456789abcdef";
const V4 = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.c2lnbmF0dXJlLXNpZ25hdHVyZQ";

/** Recorded-shape fixtures (developer.themoviedb.org examples, trimmed). */
const findMovie = {
  movie_results: [{ id: 278, title: "The Shawshank Redemption" }],
  tv_results: [],
};
const movieDetails = {
  id: 278,
  imdb_id: "tt0111161",
  title: "The Shawshank Redemption",
  original_title: "The Shawshank Redemption",
  release_date: "1994-09-23",
  original_language: "en",
  genres: [
    { id: 18, name: "Drama" },
    { id: 80, name: "Crime" },
  ],
  external_ids: { imdb_id: "tt0111161", tvdb_id: null },
  alternative_titles: {
    titles: [
      { iso_3166_1: "US", title: "Shawshank", type: "" },
      { iso_3166_1: "BR", title: "Um Sonho de Liberdade", type: "" },
      { iso_3166_1: "GB", title: "shawshank", type: "" },
    ],
  },
  translations: {
    translations: [
      { iso_3166_1: "RU", iso_639_1: "ru", data: { title: "Побег из Шоушенка" } },
      { iso_3166_1: "BR", iso_639_1: "pt", data: { title: " Um Sonho de Liberdade " } },
      { iso_3166_1: "US", iso_639_1: "en", data: { title: "The Shawshank Redemption" } },
      { iso_3166_1: "DE", iso_639_1: "de", data: { title: "" } },
      { iso_3166_1: "FR", iso_639_1: "fr", data: null },
    ],
  },
};
const findTv = { movie_results: [], tv_results: [{ id: 1396, name: "Breaking Bad" }] };
const tvDetails = {
  id: 1396,
  name: "Breaking Bad",
  original_name: "Breaking Bad",
  first_air_date: "2008-01-20",
  seasons: [
    { season_number: 0, episode_count: 9 },
    { season_number: 1, episode_count: 7 },
    { season_number: 2, episode_count: 13 },
  ],
  external_ids: { imdb_id: "tt0903747", tvdb_id: 81189 },
  alternative_titles: { results: [{ iso_3166_1: "US", title: "BB", type: "abbreviation" }] },
  translations: {
    translations: [{ iso_3166_1: "RU", iso_639_1: "ru", data: { name: "Во все тяжкие" } }],
  },
};

describe("detectTmdbAuthMode", () => {
  it("tells v3 keys from v4 read-access tokens", () => {
    expect(detectTmdbAuthMode(V3)).toBe("v3-api-key");
    expect(detectTmdbAuthMode(V4)).toBe("v4-bearer");
    expect(detectTmdbAuthMode(` ${V4} `)).toBe("v4-bearer");
  });
});

describe("TMDB client", () => {
  it("v3 key: api_key query param, /find then details", async () => {
    const calls = mockFetch((req) => {
      if (req.url.pathname === "/3/find/tt0111161") return json(findMovie);
      if (req.url.pathname === "/3/movie/278") return json(movieDetails);
      return notFound(req);
    });
    const f = await createTmdbClient(V3).lookup(must(parseMediaRequest("movie", "tt0111161")));
    expect(calls[0]?.url.searchParams.get("api_key")).toBe(V3);
    expect(calls[0]?.url.searchParams.get("external_source")).toBe("imdb_id");
    expect(calls[0]?.headers.get("authorization")).toBeNull();
    expect(calls[1]?.url.searchParams.get("append_to_response")).toBe(
      "alternative_titles,external_ids,translations,release_dates",
    );
    expect(f).toEqual({
      releaseDate: "1994-09-23",
      source: "tmdb",
      type: "movie",
      imdbId: "tt0111161",
      tmdbId: 278,
      tvdbId: null,
      title: "The Shawshank Redemption",
      aliases: ["Shawshank"],
      year: 1994,
      localTitles: { "ru-RU": "Побег из Шоушенка", "pt-BR": "Um Sonho de Liberdade" },
      originalLanguage: "en",
    });
  });

  it("v4 token: Bearer header, no api_key; series mapping with season counts", async () => {
    const calls = mockFetch((req) => {
      if (req.url.pathname === "/3/find/tt0903747") return json(findTv);
      if (req.url.pathname === "/3/tv/1396") return json(tvDetails);
      return notFound(req);
    });
    const f = await createTmdbClient(V4).lookup(must(parseMediaRequest("series", "tt0903747:1:2")));
    for (const c of calls) {
      expect(c.headers.get("authorization")).toBe(`Bearer ${V4}`);
      expect(c.url.searchParams.has("api_key")).toBe(false);
    }
    expect(f).toMatchObject({
      tmdbId: 1396,
      imdbId: "tt0903747",
      tvdbId: 81189,
      title: "Breaking Bad",
      aliases: ["BB"],
      year: 2008,
      seasonEpisodeCounts: { 0: 9, 1: 7, 2: 13 },
      localTitles: { "ru-RU": "Во все тяжкие" },
    });
  });

  it("tmdb: ids skip /find; tvdb: ids use external_source=tvdb_id", async () => {
    let calls = mockFetch((req) =>
      req.url.pathname === "/3/tv/1396" ? json(tvDetails) : notFound(req),
    );
    await createTmdbClient(V3).lookup(must(parseMediaRequest("series", "tmdb:1396:1:1")));
    expect(calls).toHaveLength(1);

    calls = mockFetch((req) => {
      if (req.url.pathname === "/3/find/81189") return json(findTv);
      if (req.url.pathname === "/3/tv/1396") return json(tvDetails);
      return notFound(req);
    });
    await createTmdbClient(V3).lookup(must(parseMediaRequest("series", "tvdb:81189:1:1")));
    expect(calls[0]?.url.searchParams.get("external_source")).toBe("tvdb_id");
  });

  it("returns null when /find has no result of the requested type", async () => {
    mockFetch(() => json(findMovie));
    expect(
      await createTmdbClient(V3).lookup(must(parseMediaRequest("series", "tt0111161:1:1"))),
    ).toBeNull();
  });

  it("a rejected key gives a clear error without the key", async () => {
    mockFetch(() => json({ status_code: 7, status_message: "Invalid API key" }, 401));
    const err = (await createTmdbClient(V3)
      .lookup(must(parseMediaRequest("movie", "tt1")))
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toBe("TMDB rejected the API key (401)");
    expect(err.message).not.toContain(V3);
  });
});

describe("detailsToFragment: release and air dates (freshness)", () => {
  it("movies: the first release and the earliest digital release (type 4) in any country", () => {
    const f = detailsToFragment("movie", {
      ...movieDetails,
      release_date: "2026-10-30",
      release_dates: {
        results: [
          {
            iso_3166_1: "US",
            release_dates: [
              { release_date: "2026-10-30T00:00:00.000Z", type: 3 },
              { release_date: "2026-12-01T00:00:00.000Z", type: 4 },
            ],
          },
          {
            iso_3166_1: "GB",
            release_dates: [{ release_date: "2026-11-28T00:00:00.000Z", type: 4 }],
          },
        ],
      },
    });
    expect(f).toMatchObject({ releaseDate: "2026-10-30", digitalReleaseDate: "2026-11-28" });
  });

  it("series: the last aired and the next announced episode; tv lookups don't ask for release_dates", async () => {
    const f = detailsToFragment("series", {
      ...tvDetails,
      last_air_date: "2026-12-04",
      next_episode_to_air: { air_date: "2026-12-11" },
    });
    expect(f).toMatchObject({ lastAirDate: "2026-12-04", nextAirDate: "2026-12-11" });
    expect(
      detailsToFragment("series", { ...tvDetails, next_episode_to_air: null }),
    ).not.toHaveProperty("nextAirDate");
    const calls = mockFetch((req) =>
      req.url.pathname === "/3/tv/1396" ? json(tvDetails) : notFound(req),
    );
    await createTmdbClient(V3).lookup(must(parseMediaRequest("series", "tmdb:1396:1:1")));
    expect(calls[0]?.url.searchParams.get("append_to_response")).toBe(
      "alternative_titles,external_ids,translations",
    );
  });
});

describe("detailsToFragment: original language", () => {
  it("reads original_language and the Animation genre (anime)", () => {
    const f = detailsToFragment("series", {
      ...tvDetails,
      id: 209867,
      name: "Frieren: Beyond Journey's End",
      original_name: "葬送のフリーレン",
      original_language: "ja",
      genres: [
        { id: 16, name: "Animation" },
        { id: 10765, name: "Sci-Fi & Fantasy" },
      ],
    });
    expect(f).toMatchObject({ originalLanguage: "ja", animation: true });
  });

  it("leaves both out when TMDB has no language ('xx') or no genres", () => {
    const f = detailsToFragment("movie", { ...movieDetails, original_language: "xx", genres: [] });
    expect(f?.originalLanguage).toBeUndefined();
    expect(f?.animation).toBeUndefined();
  });
});
