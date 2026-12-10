import { describe, expect, it } from "vite-plus/test";
import { MAX_SKIP, parseCatalogExtra, rawCatalogExtra } from "./extra.ts";

describe("catalog extras", () => {
  it("reads the raw segment, keeping percent-encoding", () => {
    const url =
      "https://s.example.com/u/tok/catalog/series/fs.tmdb.genre/genre=Sci-Fi%20%26%20Fantasy&skip=20.json";
    expect(rawCatalogExtra(url)).toBe("genre=Sci-Fi%20%26%20Fantasy&skip=20");
    expect(rawCatalogExtra("https://s.example.com/u/tok/catalog/movie/fs.search.json")).toBe("");
  });

  it("decodes values that contain & and =", () => {
    expect(parseCatalogExtra("genre=Sci-Fi%20%26%20Fantasy&skip=20")).toEqual({
      genre: "Sci-Fi & Fantasy",
      search: null,
      skip: 20,
    });
    expect(parseCatalogExtra("search=Tom%20%26%20Jerry").search).toBe("Tom & Jerry");
  });

  it("bounds skip and search and drops blanks", () => {
    expect(parseCatalogExtra("skip=-5").skip).toBe(0);
    expect(parseCatalogExtra("skip=1.5").skip).toBe(0);
    expect(parseCatalogExtra("skip=999999999").skip).toBe(MAX_SKIP);
    expect(parseCatalogExtra(`search=${"a".repeat(300)}`).search).toHaveLength(100);
    expect(parseCatalogExtra("search=%20&genre=")).toEqual({ genre: null, search: null, skip: 0 });
    expect(parseCatalogExtra(undefined)).toEqual({ genre: null, search: null, skip: 0 });
  });
});
