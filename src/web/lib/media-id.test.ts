import { describe, expect, it } from "vite-plus/test";
import { buildStreamId, parseMediaId } from "./media-id.ts";

describe("parseMediaId", () => {
  it("accepts IMDb ids and URLs", () => {
    expect(parseMediaId("tt0903747")).toEqual({ id: "tt0903747", type: null });
    expect(parseMediaId(" TT0903747 ")).toEqual({ id: "tt0903747", type: null });
    expect(parseMediaId("https://www.imdb.com/title/tt0903747/?ref_=nv")).toEqual({
      id: "tt0903747",
      type: null,
    });
  });

  it("accepts prefixed TMDB and TVDB ids", () => {
    expect(parseMediaId("tmdb:1396")).toEqual({ id: "tmdb:1396", type: null });
    expect(parseMediaId("TVDB:81189")).toEqual({ id: "tvdb:81189", type: null });
  });

  it("infers type from TMDB URLs", () => {
    expect(parseMediaId("https://www.themoviedb.org/tv/1396-breaking-bad")).toEqual({
      id: "tmdb:1396",
      type: "series",
    });
    expect(parseMediaId("https://www.themoviedb.org/movie/603-the-matrix")).toEqual({
      id: "tmdb:603",
      type: "movie",
    });
  });

  it("treats bare numbers as TMDB ids", () => {
    expect(parseMediaId("603")).toEqual({ id: "tmdb:603", type: null });
  });

  it("rejects anything else", () => {
    expect(parseMediaId("")).toBeNull();
    expect(parseMediaId("breaking bad")).toBeNull();
    expect(parseMediaId("tt12")).toBeNull();
    expect(parseMediaId("imdb:123")).toBeNull();
  });
});

describe("buildStreamId", () => {
  it("uses the base id for movies", () => {
    expect(buildStreamId("tt0133093", "movie", 1, 2)).toBe("tt0133093");
  });

  it("appends season and episode for series", () => {
    expect(buildStreamId("tt0903747", "series", 1, 2)).toBe("tt0903747:1:2");
    expect(buildStreamId("tmdb:1396", "series", 0, 1)).toBe("tmdb:1396:0:1");
  });

  it("requires a valid season and episode for series", () => {
    expect(buildStreamId("tt0903747", "series", null, 2)).toBeNull();
    expect(buildStreamId("tt0903747", "series", 1, 0)).toBeNull();
  });
});
