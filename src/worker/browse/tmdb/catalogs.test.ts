import { describe, expect, it } from "vite-plus/test";
import {
  catalogRequest,
  certificationParams,
  pageOf,
  pagePreviews,
  tmdbCatalogs,
  toPreview,
  type TmdbItem,
} from "./catalogs.ts";
import { ctxWith, NOW, Paged, paramsOf, query, tmdbFetch } from "./test-helpers.ts";
import { resolveBrowse, type BrowseSettings } from "@shared/browse.ts";

const MATRIX: TmdbItem = {
  id: 603,
  title: "The Matrix",
  overview: "A hacker learns the truth.",
  poster_path: "/p.jpg",
  backdrop_path: "/b.jpg",
  release_date: "1999-03-30",
  genre_ids: [28, 878],
  vote_count: 26000,
};

const BB: TmdbItem = {
  id: 1396,
  name: "Breaking Bad",
  first_air_date: "2008-01-20",
  poster_path: "/bb.jpg",
  genre_ids: [18, 80],
  vote_count: 15000,
};

const settings = (s: BrowseSettings = {}) => resolveBrowse(s);

function request(type: "movie" | "series", id: string, genre: string | null, s = settings()) {
  return catalogRequest(query(type, id, { genre }), s, NOW, 1);
}

describe("TMDB previews and paging", () => {
  it("turns a list entry into a Stremio preview with a tmdb: id", () => {
    expect(toPreview("movie", MATRIX)).toEqual({
      id: "tmdb:603",
      type: "movie",
      name: "The Matrix",
      poster: "https://image.tmdb.org/t/p/w342/p.jpg",
      posterShape: "poster",
      background: "https://image.tmdb.org/t/p/w780/b.jpg",
      description: "A hacker learns the truth.",
      releaseInfo: "1999",
      genres: ["Action", "Science Fiction"],
    });
    expect(toPreview("series", BB)).toEqual({
      id: "tmdb:1396",
      type: "series",
      name: "Breaking Bad",
      poster: "https://image.tmdb.org/t/p/w342/bb.jpg",
      posterShape: "poster",
      releaseInfo: "2008",
      genres: ["Drama", "Crime"],
    });
    expect(toPreview("movie", { id: 1 })).toBeNull();
  });

  it("maps skip (items loaded so far) to TMDB pages of 20", () => {
    expect([0, 20, 40, 39, 18].map(pageOf)).toEqual([1, 2, 3, 3, 2]);
  });

  it("is empty past TMDB's last page and drops placeholder schedule entries", () => {
    const res = { results: [MATRIX], total_pages: 1 };
    expect(pagePreviews("movie", res, 1)).toHaveLength(1);
    expect(pagePreviews("movie", res, 2)).toEqual([]);
    expect(pagePreviews("movie", { results: [MATRIX], total_pages: 900 }, 501)).toEqual([]);
    const stub: TmdbItem = { id: 9, name: "Local News 9pm" };
    expect(pagePreviews("series", { results: [stub, BB], total_pages: 1 }, 1)).toHaveLength(1);
  });
});

describe("TMDB catalog requests", () => {
  it("uses the weekly trending list, filtered while read for a genre; discover only for a cap", () => {
    expect(request("movie", "fs.tmdb.trending", null)).toEqual({
      path: "/trending/movie/week",
      params: { language: "en-US", page: 1 },
    });
    const genre = request("series", "fs.tmdb.trending", "Drama");
    expect(genre?.path).toBe("/trending/tv/week");
    expect(genre?.keep?.({ id: 1, genre_ids: [18, 80] })).toBe(true);
    expect(genre?.keep?.({ id: 2, genre_ids: [35] })).toBe(false);
    expect(request("series", "fs.tmdb.trending", "Nope")).toBeNull();
    const unreleased = request(
      "movie",
      "fs.tmdb.trending",
      null,
      settings({ hideUnreleased: true }),
    );
    expect(unreleased?.keep?.({ id: 1, release_date: "2027-01-01" })).toBe(false);
    expect(unreleased?.keep?.({ id: 1, release_date: "2026-01-01" })).toBe(true);
    const capped = request("movie", "fs.tmdb.trending", null, settings({ maxCertification: "PG" }));
    expect(capped?.path).toBe("/discover/movie");
  });

  it("builds popular and top rated as discover queries", () => {
    expect(request("movie", "fs.tmdb.popular", "Science Fiction")).toEqual({
      path: "/discover/movie",
      params: {
        language: "en-US",
        page: 1,
        include_adult: false,
        include_video: false,
        sort_by: "popularity.desc",
        "vote_count.gte": 50,
        with_genres: 878,
      },
    });
  });

  it("keeps new titles with a few hundred eager votes out of Top Rated", () => {
    expect(request("series", "fs.tmdb.top_rated", null)?.params).toMatchObject({
      sort_by: "vote_average.desc",
      "vote_count.gte": 1000,
      "first_air_date.lte": "2026-06-13",
      without_genres: "99,10763,10767",
    });
    const movie = request("movie", "fs.tmdb.top_rated", null, settings({ hideUnreleased: true }));
    expect(movie?.params).toMatchObject({
      "vote_count.gte": 2000,
      // hide-unreleased never loosens the row's own bound
      "primary_release_date.lte": "2026-06-13",
      without_genres: "99",
    });
  });

  it("dates now playing / upcoming in the addon's region and airing rows by air date", () => {
    const s = settings({ region: "GB" });
    expect(request("movie", "fs.tmdb.now_playing", null, s)?.params).toMatchObject({
      "release_date.gte": "2026-10-29",
      "release_date.lte": "2026-12-10",
      with_release_type: "2|3",
      region: "GB",
      // re-releases ("Dune" in IMAX again) have an old first release
      "primary_release_date.gte": "2026-09-11",
      "vote_count.gte": null,
    });
    expect(request("movie", "fs.tmdb.upcoming", null, s)?.params).toMatchObject({
      "release_date.gte": "2026-12-11",
      "release_date.lte": "2027-02-08",
      "primary_release_date.gte": "2026-09-11",
    });
    expect(request("series", "fs.tmdb.airing_today", null, s)?.params).toMatchObject({
      "air_date.gte": "2026-12-10",
      "air_date.lte": "2026-12-10",
      with_type: "2|3|4",
      // the region's own shows, not every country's daily soaps
      with_origin_country: "GB",
    });
    expect(request("series", "fs.tmdb.on_the_air", "Comedy")?.params).toMatchObject({
      "air_date.lte": "2026-12-17",
      with_genres: 35,
      with_origin_country: "US",
    });
  });

  it("reads the Discover-only rows' option as genre, year, language or service", () => {
    expect(request("series", "fs.tmdb.genre", "Sci-Fi & Fantasy")?.params.with_genres).toBe(10765);
    expect(request("movie", "fs.tmdb.year", "1999")?.params.primary_release_year).toBe("1999");
    expect(request("series", "fs.tmdb.year", "2008")?.params.first_air_date_year).toBe("2008");
    expect(request("movie", "fs.tmdb.language", "Korean")?.params.with_original_language).toBe(
      "ko",
    );
    const services = request("series", "fs.tmdb.services", "Max", settings({ region: "NL" }));
    expect(services?.params).toMatchObject({
      with_watch_providers: "1899|384",
      watch_region: "NL",
      with_watch_monetization_types: "flatrate|free|ads",
    });
    expect(services?.params.with_genres).toBeUndefined();
  });

  it("refuses options it does not know instead of dropping the filter", () => {
    expect(request("movie", "fs.tmdb.popular", "Kids")).toBeNull();
    expect(request("movie", "fs.tmdb.language", "Klingon")).toBeNull();
    expect(request("movie", "fs.tmdb.services", "Nope+")).toBeNull();
    expect(request("movie", "fs.tmdb.year", "MCMXCIX")).toBeNull();
    expect(request("movie", "fs.search", null)).toBeNull();
  });

  it("applies the adult switch, the certification cap and hide-unreleased", () => {
    const s = settings({ includeAdult: true, maxCertification: "PG-13", hideUnreleased: true });
    expect(request("movie", "fs.tmdb.popular", null, s)?.params).toMatchObject({
      include_adult: true,
      certification_country: "US",
      certification: "G|PG|PG-13",
      "primary_release_date.lte": "2026-12-10",
    });
    expect(request("series", "fs.tmdb.popular", null, s)?.params).toMatchObject({
      certification: "TV-Y|TV-Y7|TV-G|TV-PG|TV-14",
      "first_air_date.lte": "2026-12-10",
    });
    // "Upcoming" is unreleased by definition
    expect(request("movie", "fs.tmdb.upcoming", null, s)?.params).not.toHaveProperty(
      "primary_release_date.lte",
    );
    expect(certificationParams("NC-17", "movie")).toBeNull();
    expect(certificationParams(null, "series")).toBeNull();
    expect(certificationParams("R", "series")?.certification).toBe(
      "TV-Y|TV-Y7|TV-G|TV-PG|TV-14|TV-MA",
    );
  });
});

describe("TMDB catalog provider", () => {
  it("serves a genre's trending titles from the trending feed, not popular discover", async () => {
    // feed of 10 pages × 20; every fourth title is a drama
    const feed = new Paged((page) => ({
      page,
      total_pages: 10,
      results: Array.from({ length: 20 }, (_, i) => {
        const n = (page - 1) * 20 + i + 1;
        return { id: n, name: `Show ${n}`, genre_ids: n % 4 === 0 ? [18] : [35], vote_count: 9 };
      }),
    }));
    const { f, urls } = tmdbFetch({ "/trending/tv/week": feed });
    const ctx = ctxWith(f);
    const first = await tmdbCatalogs.list(
      query("series", "fs.tmdb.trending", { genre: "Drama" }),
      ctx,
    );
    expect(first.metas.map((m) => m.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => `tmdb:${(i + 1) * 4}`),
    );
    expect(urls.map((u) => u.searchParams.get("page"))).toEqual(["1", "2", "3", "4", "5"]);
    expect(urls.every((u) => u.pathname === "/3/trending/tv/week")).toBe(true);
    const next = await tmdbCatalogs.list(
      query("series", "fs.tmdb.trending", { genre: "Drama", skip: 20 }),
      ctx,
    );
    expect(next.metas.map((m) => m.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => `tmdb:${(i + 21) * 4}`),
    );
    expect(f).toHaveBeenCalledTimes(15);
    // past the scanned window: nothing more
    const end = await tmdbCatalogs.list(
      query("series", "fs.tmdb.trending", { genre: "Drama", skip: 60 }),
      ctx,
    );
    expect(end.metas).toEqual([]);
  });

  it("serves one page with one TMDB request", async () => {
    const { f, urls } = tmdbFetch({
      "/trending/tv/week": { page: 2, results: [BB], total_pages: 50 },
    });
    const res = await tmdbCatalogs.list(
      query("series", "fs.tmdb.trending", { skip: 20 }),
      ctxWith(f, { language: "de-DE" }),
    );
    expect(res.metas.map((m) => m.id)).toEqual(["tmdb:1396"]);
    expect(res.ttlSeconds).toBe(3 * 3600);
    expect(f).toHaveBeenCalledTimes(1);
    expect(paramsOf(urls[0])).toEqual({ language: "de-DE", page: "2" });
  });

  it("asks nothing without a key, past page 500 or for an unknown option", async () => {
    const { f } = tmdbFetch({});
    const none = await tmdbCatalogs.list(query("movie", "fs.tmdb.popular"), ctxWith(f, {}, null));
    expect(none.metas).toEqual([]);
    await tmdbCatalogs.list(query("movie", "fs.tmdb.popular", { skip: 10_000 }), ctxWith(f));
    await tmdbCatalogs.list(query("movie", "fs.tmdb.genre", { genre: "Nope" }), ctxWith(f));
    expect(f).not.toHaveBeenCalled();
  });

  it("answers an empty list when TMDB has nothing", async () => {
    const { f } = tmdbFetch({});
    const res = await tmdbCatalogs.list(query("movie", "fs.tmdb.top_rated"), ctxWith(f));
    expect(res.metas).toEqual([]);
  });
});
