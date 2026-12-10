import { describe, expect, it } from "vite-plus/test";
import { mergeFragments, parseRuntime, type MetaFragment } from "./fragment.ts";
import { extendedToFragment } from "./tvdb.ts";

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

  it("TVDB: averageRuntime becomes the episode runtime", () => {
    const f = extendedToFragment({ id: 81189, name: "Breaking Bad", averageRuntime: 47 }, []);
    expect(f?.runtimeMinutes).toBe(47);
  });
});
