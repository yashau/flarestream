import { describe, expect, it } from "vite-plus/test";
import { parseMediaRequest } from "./request.ts";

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

  it.each([
    ["show", "tt1"],
    ["movie", "tt0903747:1:2"],
    ["series", "tt0903747"],
    ["series", "tt0903747:1"],
    ["series", "tt0903747:1:0"],
    ["movie", "tmdb:0"],
    ["movie", "tmdb:abc"],
    ["movie", "kitsu:1"],
    ["movie", "tt"],
    ["movie", "tt123 extra"],
    ["series", "tt1:1:2:3"],
    ["movie", ""],
  ])("rejects %s %s", (type, id) => {
    expect(parseMediaRequest(type, id)).toBeNull();
  });
});
