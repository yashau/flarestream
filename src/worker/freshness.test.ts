import { describe, expect, it } from "vite-plus/test";
import type { MediaMeta } from "./core/types.ts";
import { FRESHNESS, freshnessOf, visibilityBoundS } from "./freshness.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString().slice(0, 10);

const movie = (over: Partial<MediaMeta> = {}): MediaMeta => ({
  type: "movie",
  imdbId: "tt1",
  tmdbId: 1,
  title: "Film",
  aliases: [],
  year: 2026,
  ...over,
});
const series = (over: Partial<MediaMeta> = {}): MediaMeta => ({
  ...movie(),
  type: "series",
  ...over,
});

describe("freshness bounds", () => {
  it("a new upload shows within ~2 minutes for hot titles and 15 minutes for the rest", () => {
    expect(visibilityBoundS(FRESHNESS.hot)).toBeLessThanOrEqual(120);
    expect(visibilityBoundS(FRESHNESS.cold)).toBeLessThanOrEqual(15 * 60);
    for (const b of Object.values(FRESHNESS)) {
      expect(b.refreshAfterS).toBeLessThan(b.mustRefreshAfterS);
      // KV can't keep anything shorter than a minute; pool refreshes stay above that
      expect(b.mustRefreshAfterS).toBeGreaterThanOrEqual(60);
    }
  });
});

describe("freshnessOf", () => {
  it("movies: hot for 30 days after the digital release, else 120 days after release", () => {
    expect(freshnessOf(movie({ digitalReleaseDate: daysAgo(10) }), NOW)).toBe("hot");
    expect(freshnessOf(movie({ digitalReleaseDate: daysAgo(-1) }), NOW)).toBe("hot");
    expect(freshnessOf(movie({ digitalReleaseDate: daysAgo(31) }), NOW)).toBe("cold");
    // a known digital date wins over the theatrical one
    expect(
      freshnessOf(movie({ releaseDate: daysAgo(20), digitalReleaseDate: daysAgo(60) }), NOW),
    ).toBe("cold");
    expect(freshnessOf(movie({ releaseDate: daysAgo(90) }), NOW)).toBe("hot");
    expect(freshnessOf(movie({ releaseDate: daysAgo(200) }), NOW)).toBe("cold");
    expect(freshnessOf(movie({ releaseDate: daysAgo(-30) }), NOW)).toBe("cold");
  });

  it("series: hot while an episode aired in the last 14 days (or an announced one came)", () => {
    expect(freshnessOf(series({ lastAirDate: daysAgo(3) }), NOW)).toBe("hot");
    expect(freshnessOf(series({ lastAirDate: daysAgo(20) }), NOW)).toBe("cold");
    // meta cached before the latest episode aired: its announced date has passed
    expect(freshnessOf(series({ lastAirDate: daysAgo(30), nextAirDate: daysAgo(1) }), NOW)).toBe(
      "hot",
    );
    expect(freshnessOf(series({ lastAirDate: daysAgo(30), nextAirDate: daysAgo(-9) }), NOW)).toBe(
      "cold",
    );
    // a series' release date is not an air date
    expect(freshnessOf(series({ releaseDate: daysAgo(1) }), NOW)).toBe("cold");
  });

  it("no dates (or no meta) is cold; odd dates are ignored", () => {
    expect(freshnessOf(null, NOW)).toBe("cold");
    expect(freshnessOf(series(), NOW)).toBe("cold");
    expect(freshnessOf(series({ lastAirDate: "soon" }), NOW)).toBe("cold");
  });
});
