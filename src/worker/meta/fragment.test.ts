import { describe, expect, it } from "vite-plus/test";
import { mergeFragments, parseRuntime, type MetaFragment } from "./fragment.ts";
import { detailsToFragment, releaseWindows } from "./tmdb.ts";
import { airDateMap, extendedToFragment } from "./tvdb.ts";

const frag = (over: Partial<MetaFragment> & Pick<MetaFragment, "source">): MetaFragment => ({
  type: "movie",
  imdbId: "tt1",
  tmdbId: null,
  tvdbId: null,
  title: "Example",
  aliases: [],
  year: 2020,
  ...over,
});

describe("parseRuntime", () => {
  it("reads minutes from numbers and Cinemeta's '148 min' strings", () => {
    expect(parseRuntime(148)).toBe(148);
    expect(parseRuntime("148 min")).toBe(148);
    expect(parseRuntime(44.6)).toBe(45);
  });

  it("rejects missing or implausible values", () => {
    for (const v of [null, undefined, 0, -5, 2000, "", "two hours", Number.NaN]) {
      expect(parseRuntime(v), String(v)).toBeNull();
    }
  });
});

describe("adult flag in merged meta", () => {
  it("is set when a source flags the title, absent otherwise", () => {
    expect(
      mergeFragments([frag({ source: "cinemeta" }), frag({ source: "tmdb", adult: true })])?.meta
        .adult,
    ).toBe(true);
    expect(mergeFragments([frag({ source: "tmdb" })])?.meta).not.toHaveProperty("adult");
  });
});

describe("runtime in merged meta", () => {
  it("takes the first source that knows it", () => {
    const merged = mergeFragments([
      frag({ source: "tmdb" }),
      frag({ source: "cinemeta", runtimeMinutes: 120 }),
    ]);
    expect(merged?.meta.runtimeMinutes).toBe(120);
    expect(
      mergeFragments([frag({ source: "tmdb", runtimeMinutes: 90 }), frag({ source: "cinemeta" })])
        ?.meta.runtimeMinutes,
    ).toBe(90);
    expect(mergeFragments([frag({ source: "tmdb" })])?.meta.runtimeMinutes).toBeUndefined();
  });

  it("TVDB: per-episode air dates, first date wins, undated episodes skipped", () => {
    expect(
      airDateMap([
        { seasonNumber: 1, number: 1, aired: "2008-01-20" },
        { seasonNumber: 1, number: 1, aired: "2009-01-01" },
        { seasonNumber: 1, number: 2, aired: null },
        { seasonNumber: 2, number: 1, aired: "2009-03-08T00:00:00Z" },
      ]),
    ).toEqual({ "1:1": "2008-01-20", "2:1": "2009-03-08" });
    const merged = mergeFragments([
      frag({ source: "tvdb", type: "series", episodeAirDates: { "1:1": "2008-01-20" } }),
    ]);
    expect(merged?.episodeAirDates).toEqual({ "1:1": "2008-01-20" });
  });

  it("TMDB: release windows across countries and the next episode", () => {
    expect(
      releaseWindows({
        results: [
          {
            iso_3166_1: "US",
            release_dates: [
              { type: 3, release_date: "2024-03-01T00:00:00.000Z" },
              { type: 4, release_date: "2024-04-16T00:00:00.000Z" },
            ],
          },
          {
            iso_3166_1: "DE",
            release_dates: [
              { type: 1, release_date: "2024-02-15T00:00:00.000Z" },
              { type: 5, release_date: "2024-04-10T00:00:00.000Z" },
            ],
          },
        ],
      }),
    ).toEqual({ theatrical: "2024-02-15", digital: "2024-04-10" });
    expect(releaseWindows(undefined)).toEqual({ theatrical: null, digital: null });
    const show = detailsToFragment("series", {
      id: 1,
      name: "Show",
      next_episode_to_air: { season_number: 2, episode_number: 5, air_date: "2026-12-14" },
    });
    expect(show?.nextEpisode).toEqual({ season: 2, episode: 5, airDate: "2026-12-14" });
    const film = detailsToFragment("movie", { id: 2, title: "Film", release_date: "2026-11-20" });
    expect(film?.releaseDates).toEqual({ theatrical: null, digital: null, primary: "2026-11-20" });
  });

  it("the latest air date reaches the merged meta (freshness.ts)", () => {
    const merged = mergeFragments([
      frag({ source: "tmdb", type: "series", lastAirDate: "2026-12-04" }),
      frag({ source: "tvdb", type: "series" }),
    ]);
    expect(merged?.meta.lastAirDate).toBe("2026-12-04");
    expect(mergeFragments([frag({ source: "tmdb" })])?.meta).not.toHaveProperty("lastAirDate");
  });

  it("TVDB: averageRuntime becomes the episode runtime", () => {
    const f = extendedToFragment({ id: 81189, name: "Breaking Bad", averageRuntime: 47 }, []);
    expect(f?.runtimeMinutes).toBe(47);
  });
});
