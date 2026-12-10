import { describe, expect, it } from "vite-plus/test";
import { TMDB_MOVIE_GENRES, TMDB_SERIES_GENRES } from "@shared/browse.ts";
import type { MetaDetail } from "../types.ts";
import { englishGenre, finalizeMeta, genreLinks, metaLinks } from "./links.ts";

const MANIFEST = "https://stream.example.com/u/tok/manifest.json";

const META: MetaDetail = {
  id: "tt1",
  type: "movie",
  name: "X",
  cast: ["A", "B", "C"],
  links: [
    { name: "Komödie", category: "Genres", url: "fs-genre:movie/Comedy" },
    { name: "A", category: "Cast", url: "stremio:///search?search=A" },
    { name: "B", category: "Cast", url: "stremio:///search?search=B" },
    { name: "D", category: "Directors", url: "stremio:///search?search=D" },
  ],
  app_extras: {
    cast: [{ name: "A" }, { name: "B" }, { name: "C" }],
    certifications: { US: "PG-13", GB: "12A" },
  },
};

describe("genre links", () => {
  it("maps every TMDB genre id to a Discover option", () => {
    const ids = [
      28, 12, 16, 35, 80, 99, 18, 10751, 14, 36, 27, 10402, 9648, 10749, 878, 10770, 53, 10752, 37,
    ];
    const movie = ids.map((id) => englishGenre("movie", id));
    expect(movie).toHaveLength(TMDB_MOVIE_GENRES.length);
    expect(new Set(movie)).toEqual(new Set(TMDB_MOVIE_GENRES));
    const tv = [
      10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10763, 10764, 10765, 10766, 10767, 10768, 37,
    ];
    const shows = tv.map((id) => englishGenre("series", id));
    expect(shows).toHaveLength(TMDB_SERIES_GENRES.length);
    expect(new Set(shows)).toEqual(new Set(TMDB_SERIES_GENRES));
  });

  it("shows the localized name, links the English option, skips unknown genres", () => {
    expect(
      genreLinks("series", [
        { id: 10765, name: "Sci-Fi & Fantasy" },
        { id: 1, name: "?" },
      ]),
    ).toEqual([
      { name: "Sci-Fi & Fantasy", category: "Genres", url: "fs-genre:series/Sci-Fi & Fantasy" },
    ]);
  });

  it("adds IMDb and share links only with an IMDb id", () => {
    const links = metaLinks({ type: "movie", name: "The Matrix", imdbId: "tt0133093", genres: [] });
    expect(links).toEqual([
      { name: "IMDb", category: "imdb", url: "https://imdb.com/title/tt0133093" },
      {
        name: "The Matrix",
        category: "share",
        url: "https://www.strem.io/s/movie/the-matrix-0133093",
      },
    ]);
    expect(metaLinks({ type: "movie", name: "X", imdbId: undefined, genres: [] })).toEqual([]);
  });
});

describe("finalizeMeta", () => {
  it("picks the region's rating, US as fallback", () => {
    const gb = finalizeMeta(META, { region: "GB", castCount: 15 }, MANIFEST);
    expect(gb.ageRating).toBe("12A");
    expect(gb.app_extras).toMatchObject({ certification: "PG-13", certificationLocal: "12A" });
    const fr = finalizeMeta(META, { region: "FR", castCount: 15 }, MANIFEST);
    expect(fr.ageRating).toBe("PG-13");
    expect(fr.app_extras?.certificationLocal).toBeUndefined();
  });

  it("trims cast to the setting and turns genre placeholders into this addon's Discover links", () => {
    const out = finalizeMeta(META, { region: "US", castCount: 1 }, MANIFEST);
    expect(out.cast).toEqual(["A"]);
    expect(out.app_extras?.cast).toEqual([{ name: "A" }]);
    expect(out.links).toEqual([
      {
        name: "Komödie",
        category: "Genres",
        url: `stremio:///discover/${encodeURIComponent(MANIFEST)}/movie/fs.tmdb.genre?genre=Comedy`,
      },
      { name: "A", category: "Cast", url: "stremio:///search?search=A" },
      { name: "D", category: "Directors", url: "stremio:///search?search=D" },
    ]);
    // the cached object is untouched
    expect(META.cast).toHaveLength(3);
    expect(META.links?.[0]?.url).toBe("fs-genre:movie/Comedy");
  });

  it("drops genre links when there is no manifest URL", () => {
    const out = finalizeMeta(META, { region: "US", castCount: 15 }, "");
    expect(out.links?.some((l) => l.category === "Genres")).toBe(false);
  });
});
