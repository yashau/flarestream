import { describe, expect, it } from "vite-plus/test";
import { resolveBrowse } from "@shared/browse.ts";
import { nameMatches, normalizeName, rankCredits, tmdbPeopleSearch, tmdbSearch } from "./search.ts";
import { ctxWith, NOW, paramsOf, query, tmdbFetch } from "./test-helpers.ts";

const NOLAN = {
  id: 525,
  name: "Christopher Nolan",
  popularity: 9,
  known_for: [{ vote_count: 36000 }],
};

const film = (id: number, title: string, votes: number, extra = {}) => ({
  id,
  title,
  release_date: "2010-07-15",
  vote_count: votes,
  ...extra,
});

describe("title search", () => {
  it("searches TMDB titles with the addon's language and adult switch, paged by skip", async () => {
    const { f, urls } = tmdbFetch({
      "/search/movie": {
        results: [film(27205, "Inception", 37000), film(1, "Inception 2", 0, { release_date: "" })],
        total_pages: 3,
      },
    });
    const res = await tmdbSearch.list(
      query("movie", "fs.search", { search: "inception", skip: 20 }),
      ctxWith(f, { language: "fr-FR" }),
    );
    expect(res.metas.map((m) => m.id)).toEqual(["tmdb:27205", "tmdb:1"]);
    expect(res.ttlSeconds).toBe(6 * 3600);
    expect(paramsOf(urls[0])).toEqual({
      query: "inception",
      language: "fr-FR",
      include_adult: "false",
      page: "2",
    });
  });

  it("leaves unreleased titles out when the addon hides them", async () => {
    const { f } = tmdbFetch({
      "/search/movie": {
        results: [
          film(27205, "Inception", 37000),
          film(2, "Inception: Next", 0, { release_date: "2027-05-01" }),
          film(3, "Inception: Someday", 0, { release_date: "" }),
        ],
        total_pages: 1,
      },
    });
    const res = await tmdbSearch.list(
      query("movie", "fs.search", { search: "inception" }),
      ctxWith(f, { hideUnreleased: true }),
    );
    expect(res.metas.map((m) => m.id)).toEqual(["tmdb:27205"]);
  });

  it("looks an IMDb id up directly", async () => {
    const { f, urls } = tmdbFetch({
      "/find/tt0903747": { tv_results: [{ id: 1396, name: "Breaking Bad" }], movie_results: [] },
    });
    const res = await tmdbSearch.list(
      query("series", "fs.search", { search: "TT0903747" }),
      ctxWith(f),
    );
    expect(res.metas.map((m) => m.id)).toEqual(["tmdb:1396"]);
    expect(paramsOf(urls[0]).external_source).toBe("imdb_id");
  });
});

describe("people search", () => {
  it("matches names, give or take accents, middle initials and suffixes", () => {
    expect(normalizeName("  Zoë  Saldaña-Perez ")).toBe("zoe saldana perez");
    expect(nameMatches("christopher nolan", NOLAN)).toBe(true);
    expect(nameMatches("nolan", NOLAN)).toBe(true);
    const jackson = { id: 1, name: "Samuel L. Jackson", popularity: 1.6 };
    expect(nameMatches("samuel jackson", jackson)).toBe(true);
    const junior = { id: 2, name: "Robert Downey Jr.", popularity: 1.6 };
    expect(nameMatches("robert downey", junior)).toBe(true);
    // a part of the name only finds well-known people
    expect(nameMatches("downey", junior)).toBe(false);
    expect(nameMatches("christopher nolan", { ...NOLAN, popularity: 0.5, known_for: [] })).toBe(
      false,
    );
    expect(nameMatches("chris nolan", NOLAN)).toBe(false);
  });

  it("ranks credits best known first, once each, without talk-show and news guest spots", () => {
    const s = resolveBrowse({});
    const ranked = rankCredits(
      "series",
      {
        cast: [
          { id: 1, name: "Late Show", genre_ids: [10767], vote_count: 9000 },
          { id: 2, name: "Drama", genre_ids: [18], vote_count: 100 },
          { id: 3, name: "Unlabelled", vote_count: 50 },
        ],
        crew: [
          { id: 2, name: "Drama", genre_ids: [18], vote_count: 100, job: "Director" },
          { id: 4, name: "Hit", genre_ids: [18, 10767], vote_count: 5000, adult: false },
          { id: 5, name: "Adult", vote_count: 6000, adult: true },
        ],
      },
      s,
      NOW,
    );
    expect(ranked.map((c) => c.id)).toEqual([4, 2, 3]);
  });

  it("finds the person, then pages their credits", async () => {
    const cast = Array.from({ length: 45 }, (_, i) =>
      film(i + 1, `Film ${i + 1}`, 1000 - i, { character: `Role ${i + 1}` }),
    );
    const { f, urls } = tmdbFetch({
      "/search/person": { results: [{ id: 9, name: "Christopher Nolan", popularity: 1 }, NOLAN] },
      "/person/525/movie_credits": {
        cast,
        crew: [film(27205, "Inception", 37000, { job: "Director", overview: "Dreams." })],
      },
    });
    const ctx = ctxWith(f);
    const first = await tmdbPeopleSearch.list(
      query("movie", "fs.people.search", { search: "Christopher Nolan" }),
      ctx,
    );
    expect(first.metas).toHaveLength(40);
    expect(first.metas[0]).toMatchObject({ id: "tmdb:27205", description: "Dreams." });
    expect(first.metas[1]).toMatchObject({ id: "tmdb:1", description: "As Role 1" });
    expect(first.ttlSeconds).toBe(24 * 3600);
    const next = await tmdbPeopleSearch.list(
      query("movie", "fs.people.search", { search: "Christopher Nolan", skip: 40 }),
      ctx,
    );
    expect(next.metas.map((m) => m.id)).toEqual(
      ["40", "41", "42", "43", "44", "45"].map((n) => `tmdb:${n}`),
    );
    expect(urls.map((u) => u.pathname)).toEqual([
      "/3/search/person",
      "/3/person/525/movie_credits",
      "/3/search/person",
      "/3/person/525/movie_credits",
    ]);
  });

  it("asks nothing for queries that are not names and is empty when nobody matches", async () => {
    const { f } = tmdbFetch({ "/search/person": { results: [NOLAN] } });
    const ctx = ctxWith(f);
    const title = await tmdbPeopleSearch.list(
      query("movie", "fs.people.search", { search: "Alien: Romulus" }),
      ctx,
    );
    expect(title.metas).toEqual([]);
    expect(f).not.toHaveBeenCalled();
    const nobody = await tmdbPeopleSearch.list(
      query("series", "fs.people.search", { search: "Jonathan Nolan" }),
      ctx,
    );
    expect(nobody.metas).toEqual([]);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
