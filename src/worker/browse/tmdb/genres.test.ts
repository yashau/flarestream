import { describe, expect, it } from "vite-plus/test";
import {
  LANGUAGE_OPTIONS,
  STREAMING_SERVICES,
  TMDB_MOVIE_GENRES,
  TMDB_SERIES_GENRES,
} from "@shared/browse.ts";
import { genreId, genreNames, languageCode } from "./genres.ts";
import { serviceParams } from "./services.ts";

describe("TMDB option lookups", () => {
  it("maps every manifest genre option of each type to a TMDB genre id", () => {
    for (const g of TMDB_MOVIE_GENRES) expect(genreId("movie", g), g).toBeTypeOf("number");
    for (const g of TMDB_SERIES_GENRES) expect(genreId("series", g), g).toBeTypeOf("number");
    expect(genreId("movie", "Science Fiction")).toBe(878);
    expect(genreId("series", "Sci-Fi & Fantasy")).toBe(10765);
    expect(genreId("series", "Science Fiction")).toBeNull();
    expect(genreId("movie", "constructor")).toBeNull();
  });

  it("names genre ids in the manifest's English, dropping unknown ids", () => {
    expect(genreNames("movie", [28, 878, 1])).toEqual(["Action", "Science Fiction"]);
    expect(genreNames("series", [10759, 18])).toEqual(["Action & Adventure", "Drama"]);
    expect(genreNames("series", undefined)).toEqual([]);
  });

  it("maps every language option to an ISO 639-1 code", () => {
    for (const l of LANGUAGE_OPTIONS) expect(languageCode(l), l).toMatch(/^[a-z]{2}$/);
    expect(languageCode("Cantonese")).toBe("cn");
    expect(languageCode("Klingon")).toBeNull();
  });

  it("maps every streaming service to watch providers in the addon's region", () => {
    for (const s of STREAMING_SERVICES) expect(serviceParams(s, "GB"), s).not.toBeNull();
    expect(serviceParams("Netflix", "DE")).toEqual({
      with_watch_providers: "8",
      watch_region: "DE",
      with_watch_monetization_types: "flatrate|free|ads",
    });
    expect(serviceParams("Nope+", "US")).toBeNull();
  });
});
