import { describe, expect, it } from "vite-plus/test";
import { parseMediaRequest, UNMAPPED_KITSU_ID } from "./request.ts";

describe("parseMediaRequest", () => {
  it("parses IMDb movie and episode ids", () => {
    expect(parseMediaRequest("movie", "tt0111161")).toEqual({
      type: "movie",
      rawId: "tt0111161",
      imdbId: "tt0111161",
      tmdbId: null,
      tvdbId: null,
      season: null,
      episode: null,
    });
    expect(parseMediaRequest("series", "tt0903747:1:2")).toMatchObject({
      imdbId: "tt0903747",
      season: 1,
      episode: 2,
    });
  });

  it("parses tmdb: and tvdb: ids", () => {
    expect(parseMediaRequest("movie", "tmdb:278")).toMatchObject({ imdbId: null, tmdbId: 278 });
    expect(parseMediaRequest("series", "tmdb:1396:5:16")).toMatchObject({
      tmdbId: 1396,
      season: 5,
      episode: 16,
    });
    expect(parseMediaRequest("series", "tvdb:81189:0:3")).toMatchObject({
      tvdbId: 81189,
      season: 0,
      episode: 3,
    });
    expect(parseMediaRequest("movie", "tvdb:12")).toMatchObject({ tvdbId: 12 });
  });

  it("parses kitsu ids for movie, series and anime types", () => {
    expect(parseMediaRequest("anime", "kitsu:11061:5")).toEqual({
      type: "series",
      rawId: "kitsu:11061:5",
      imdbId: null,
      tmdbId: null,
      tvdbId: null,
      kitsuId: 11061,
      season: null,
      episode: 5,
    });
    expect(parseMediaRequest("series", "kitsu:11061:5")).toMatchObject({ kitsuId: 11061 });
    expect(parseMediaRequest("anime", "kitsu:42")).toMatchObject({
      type: "movie",
      kitsuId: 42,
      episode: null,
    });
    expect(parseMediaRequest("movie", "kitsu:42")).toMatchObject({ type: "movie" });
  });

  it("parses mal: and anilist: ids, handing them to the anime mapper", () => {
    expect(parseMediaRequest("series", "mal:5114:3")).toEqual({
      type: "series",
      rawId: "mal:5114:3",
      imdbId: null,
      tmdbId: null,
      tvdbId: null,
      kitsuId: UNMAPPED_KITSU_ID,
      season: null,
      episode: 3,
      anime: { malId: 5114, anilistId: null, anidbId: null, absoluteEpisode: null },
    });
    expect(parseMediaRequest("anime", "anilist:21:1100")).toMatchObject({
      type: "series",
      kitsuId: UNMAPPED_KITSU_ID,
      anime: { malId: null, anilistId: 21 },
    });
    expect(parseMediaRequest("movie", "anilist:199")).toMatchObject({
      type: "movie",
      episode: null,
      anime: { anilistId: 199 },
    });
  });

  it.each([
    ["show", "tt1"],
    ["movie", "tt0903747:1:2"],
    ["series", "tt0903747"],
    ["series", "tt0903747:1"],
    ["series", "tt0903747:1:0"],
    ["movie", "tmdb:0"],
    ["movie", "tmdb:abc"],
    ["movie", "kitsu:1:5"],
    ["series", "kitsu:1"],
    ["anime", "kitsu:0:1"],
    ["anime", "kitsu:1:0"],
    ["show", "kitsu:1:2"],
    ["movie", "mal:1:5"],
    ["series", "anilist:1"],
    ["series", "mal:0:1"],
    ["anime", "anilist:x"],
    ["series", "kitsu:1:2:3"],
    ["anime", "tt0903747:1:2"],
    ["movie", "tt"],
    ["movie", "tt123 extra"],
    ["series", "tt1:1:2:3"],
    ["movie", ""],
  ])("rejects %s %s", (type, id) => {
    expect(parseMediaRequest(type, id)).toBeNull();
  });
});
