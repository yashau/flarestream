import { describe, expect, it } from "vite-plus/test";
import { absoluteFor, fromAbsolute, mapKitsuEpisode } from "./episodes.ts";

// specials (season 0) never count towards absolute numbers
const counts = { 0: 3, 1: 12, 2: 12, 3: 24 };

describe("absolute numbering", () => {
  it("converts season/episode to absolute and back", () => {
    expect(absoluteFor(counts, 1, 5)).toBe(5);
    expect(absoluteFor(counts, 2, 5)).toBe(17);
    expect(absoluteFor(counts, 3, 24)).toBe(48);
    expect(fromAbsolute(counts, 17)).toEqual({ season: 2, episode: 5 });
    expect(fromAbsolute(counts, 12)).toEqual({ season: 1, episode: 12 });
    expect(fromAbsolute(counts, 13)).toEqual({ season: 2, episode: 1 });
    expect(fromAbsolute(counts, 48)).toEqual({ season: 3, episode: 24 });
  });

  it("gives up when the counts don't cover it", () => {
    expect(absoluteFor({ 1: 12 }, 3, 1)).toBeNull();
    expect(absoluteFor(undefined, 2, 1)).toBeNull();
    expect(absoluteFor(counts, 0, 1)).toBeNull();
    expect(fromAbsolute(counts, 49)).toBeNull();
    expect(fromAbsolute(undefined, 5)).toBeNull();
    expect(fromAbsolute(counts, 0)).toBeNull();
  });
});

describe("mapKitsuEpisode", () => {
  it("uses the dataset's TVDB season and offset", () => {
    expect(mapKitsuEpisode({ tvdbSeason: 2, episodeOffset: 0 }, 5, counts)).toEqual({
      season: 2,
      episode: 5,
      absolute: 17,
    });
    // a second cour continues the TVDB season: episode 1 of the cour is episode 13
    expect(mapKitsuEpisode({ tvdbSeason: 3, episodeOffset: 12 }, 1, counts)).toEqual({
      season: 3,
      episode: 13,
      absolute: 37,
    });
    expect(mapKitsuEpisode({ tvdbSeason: 2, episodeOffset: 0 }, 5, undefined)).toEqual({
      season: 2,
      episode: 5,
      absolute: null,
    });
  });

  it("splits absolutely numbered shows (season -1) with the counts", () => {
    expect(mapKitsuEpisode({ tvdbSeason: -1, episodeOffset: 0 }, 30, counts)).toEqual({
      season: 3,
      episode: 6,
      absolute: 30,
    });
    expect(mapKitsuEpisode({ tvdbSeason: -1, episodeOffset: 0 }, 1080, undefined)).toEqual({
      season: 1,
      episode: 1080,
      absolute: 1080,
    });
  });

  it("maps specials and unmapped entries", () => {
    expect(mapKitsuEpisode({ tvdbSeason: 0, episodeOffset: 2 }, 1, counts)).toEqual({
      season: 0,
      episode: 3,
      absolute: null,
    });
    expect(mapKitsuEpisode({ tvdbSeason: null, episodeOffset: 0 }, 4, counts)).toEqual({
      season: 1,
      episode: 4,
      absolute: 4,
    });
  });
});
