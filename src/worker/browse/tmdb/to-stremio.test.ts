import { describe, expect, it } from "vite-plus/test";
import {
  castOf,
  mediaLanguages,
  movieCertifications,
  overviewOf,
  pickImage,
  releasedOf,
  trailersOf,
  tvCertifications,
} from "./to-stremio.ts";

describe("TMDB mappers", () => {
  it("picks art in the user's language, then English, then the original, then any", () => {
    const imgs = [
      { file_path: "/xx.png", iso_639_1: "xx" },
      { file_path: "/ja.png", iso_639_1: "ja" },
      { file_path: "/en.png", iso_639_1: "en" },
      { file_path: "/fr.png", iso_639_1: "fr" },
    ];
    expect(pickImage(imgs, "fr-FR")?.file_path).toBe("/fr.png");
    expect(pickImage(imgs, "de-DE")?.file_path).toBe("/en.png");
    expect(pickImage(imgs.slice(0, 2), "de-DE", "ja")?.file_path).toBe("/ja.png");
    expect(pickImage(imgs.slice(0, 1), "de-DE")?.file_path).toBe("/xx.png");
    expect(pickImage([], "en-US")).toBeUndefined();
    expect(mediaLanguages("en-US")).toBe("en,null");
  });

  it("prefers trailers in the user's language, else English, else any, official first", () => {
    const v = (key: string, lang: string, official = false) => ({
      key,
      name: key,
      site: "YouTube",
      type: "Trailer",
      iso_639_1: lang,
      official,
    });
    expect(
      trailersOf([v("en1", "en"), v("de1", "de")], "de-DE").trailers.map((t) => t.source),
    ).toEqual(["de1"]);
    expect(
      trailersOf([v("ja1", "ja"), v("en1", "en")], "fr-FR").trailers.map((t) => t.source),
    ).toEqual(["en1"]);
    expect(trailersOf([v("ja1", "ja"), v("ja2", "ja", true)], "fr-FR").trailerStreams).toEqual([
      { ytId: "ja2", title: "ja2" },
      { ytId: "ja1", title: "ja1" },
    ]);
  });

  it("falls back to the English overview when the translation is empty", () => {
    const d = {
      id: 1,
      overview: "",
      translations: { translations: [{ iso_639_1: "en", data: { overview: "English text" } }] },
    };
    expect(overviewOf(d)).toBe("English text");
    expect(overviewOf({ id: 1, overview: " Eigener Text " })).toBe("Eigener Text");
  });

  it("reads certifications, skipping unrated spellings", () => {
    expect(
      movieCertifications({
        results: [
          {
            iso_3166_1: "US",
            release_dates: [
              { certification: "", type: 4, release_date: "2001-01-01" },
              { certification: "PG", type: 4, release_date: "2000-06-01" },
              { certification: "PG-13", type: 3, release_date: "2000-01-01" },
            ],
          },
          { iso_3166_1: "FR", release_dates: [{ certification: "NR", type: 3 }] },
        ],
      }),
    ).toEqual({ US: "PG-13" });
    expect(
      tvCertifications({
        results: [
          { iso_3166_1: "US", rating: "TV-14" },
          { iso_3166_1: "BR", rating: "" },
        ],
      }),
    ).toEqual({
      US: "TV-14",
    });
  });

  it("dates episodes at noon UTC and orders cast by billing, once per person", () => {
    expect(releasedOf("2008-01-20")).toBe("2008-01-20T12:00:00.000Z");
    expect(releasedOf("2008")).toBeUndefined();
    expect(releasedOf(null)).toBeUndefined();
    const cast = castOf({
      cast: [
        { id: 2, name: "B", order: 1 },
        { id: 1, name: "A", order: 0, character: "Lead" },
        { id: 1, name: "A", order: 5, character: "Cameo" },
      ],
    });
    expect(cast).toEqual([
      { name: "A", character: "Lead", tmdbId: 1 },
      { name: "B", tmdbId: 2 },
    ]);
  });
});
