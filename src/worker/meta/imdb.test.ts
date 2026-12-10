import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { json, mockFetch, notFound } from "../sources/fetch-mock.ts";
import { createCinemetaProvider, createImdbSuggestionProvider } from "./imdb.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Shapes from live responses (trimmed). */
const cinemetaSeries = {
  meta: {
    id: "tt0903747",
    imdb_id: "tt0903747",
    type: "series",
    name: "Breaking Bad",
    year: "2008–2013",
    videos: [
      { id: "tt0903747:0:1", season: 0, episode: 1 },
      { id: "tt0903747:1:1", season: 1, episode: 1, number: 1 },
      { id: "tt0903747:1:2", season: 1, episode: 2, number: 2 },
      { id: "tt0903747:1:2", season: 1, episode: 2, number: 2 },
      { id: "tt0903747:2:1", season: 2, number: 1 },
    ],
  },
};
const suggestion = {
  d: [
    {
      id: "tt0903747",
      l: "Breaking Bad",
      q: "TV series",
      qid: "tvSeries",
      y: 2008,
      s: "Bryan Cranston",
    },
    { id: "tt9999999", l: "Other", y: 2020 },
  ],
  q: "tt0903747",
  v: 1,
};

describe("Cinemeta", () => {
  it("maps title, year and per-season episode counts", async () => {
    const calls = mockFetch((req) =>
      req.url.pathname === "/meta/series/tt0903747.json" ? json(cinemetaSeries) : notFound(req),
    );
    const f = await createCinemetaProvider().lookup("tt0903747", "series");
    expect(calls[0]?.url.origin).toBe("https://v3-cinemeta.strem.io");
    expect(f).toEqual({
      source: "cinemeta",
      type: "series",
      imdbId: "tt0903747",
      tmdbId: null,
      tvdbId: null,
      title: "Breaking Bad",
      aliases: [],
      year: 2008,
      seasonEpisodeCounts: { 0: 1, 1: 2, 2: 1 },
    });
  });

  it("returns null for empty meta, 404 and invalid ids", async () => {
    mockFetch(() => json({ meta: null }));
    expect(await createCinemetaProvider().lookup("tt1", "movie")).toBeNull();
    mockFetch(() => json({}, 404));
    expect(await createCinemetaProvider().lookup("tt1", "movie")).toBeNull();
    const calls = mockFetch(() => json({}));
    expect(await createCinemetaProvider().lookup("../x", "movie")).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("IMDb suggestions", () => {
  it("maps the matching entry", async () => {
    const calls = mockFetch(() => json(suggestion));
    const f = await createImdbSuggestionProvider().lookup("tt0903747", "series");
    expect(calls[0]?.url.href).toBe("https://v2.sg.media-imdb.com/suggestion/t/tt0903747.json");
    expect(f).toMatchObject({
      source: "imdb",
      title: "Breaking Bad",
      year: 2008,
      imdbId: "tt0903747",
    });
  });

  it("rejects a type mismatch and missing entries", async () => {
    mockFetch(() => json(suggestion));
    expect(await createImdbSuggestionProvider().lookup("tt0903747", "movie")).toBeNull();
    expect(await createImdbSuggestionProvider().lookup("tt1234", "movie")).toBeNull();
  });
});
