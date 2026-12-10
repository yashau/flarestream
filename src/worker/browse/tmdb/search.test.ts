import { describe, expect, it } from "vite-plus/test";
import { resolveBrowse } from "@shared/browse.ts";
import {
  nameMatches,
  normalizeName,
  rankCredits,
  titleMatches,
  tmdbPeopleSearch,
  tmdbSearch,
  words,
} from "./search.ts";
import { KEANU_TV_CREDITS } from "./search-fixtures.ts";
import { ctxWith, NOW, Paged, paramsOf, query, tmdbFetch } from "./test-helpers.ts";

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
    // 3 TMDB pages of 20 matching titles (ids 1..60)
    const pages = new Paged((page) => ({
      total_pages: 3,
      results: Array.from({ length: 20 }, (_, i) => film((page - 1) * 20 + i + 1, "Inception", 9)),
    }));
    const { f, urls } = tmdbFetch({ "/search/movie": pages });
    const ctx = ctxWith(f, { language: "fr-FR" });
    const first = await tmdbSearch.list(query("movie", "fs.search", { search: "inception" }), ctx);
    expect(first.metas).toHaveLength(20);
    expect(first.ttlSeconds).toBe(6 * 3600);
    expect(paramsOf(urls[0])).toEqual({
      query: "inception",
      language: "fr-FR",
      include_adult: "false",
      page: "1",
    });
    expect(f).toHaveBeenCalledTimes(1);
    const next = await tmdbSearch.list(
      query("movie", "fs.search", { search: "inception", skip: 20 }),
      ctx,
    );
    expect(next.metas.map((m) => m.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => `tmdb:${i + 21}`),
    );
    expect(urls.slice(1).map((u) => u.searchParams.get("page"))).toEqual(["1", "2", "3"]);
  });

  it("drops hits whose title does not hold the query's words", async () => {
    // what TMDB answers for "dune" (it also matches alternative titles and word fragments)
    const { f } = tmdbFetch({
      "/search/tv": {
        total_pages: 1,
        results: [
          { id: 90228, name: "Dune: Prophecy", original_name: "Dune: Prophecy", vote_count: 5 },
          {
            id: 1,
            name: "Le temps d'une paix",
            original_name: "Le temps d'une paix",
            vote_count: 5,
          },
          { id: 2, name: "Fly Tales", original_name: "Fly Tales", vote_count: 5 },
          { id: 3, name: "H24", original_name: "H24", vote_count: 5 },
          { id: 4, name: "Les Dunes", original_name: "Dunes", vote_count: 5 },
        ],
      },
    });
    const res = await tmdbSearch.list(query("series", "fs.search", { search: "Dune" }), ctxWith(f));
    expect(res.metas.map((m) => m.id)).toEqual(["tmdb:90228", "tmdb:4"]);
  });

  it("matches titles across punctuation, accents, original titles and unspaced scripts", () => {
    const m = (q: string, item: object) => titleMatches(words(q), { id: 1, ...item });
    expect(m("spiderman", { title: "Spider-Man: No Way Home" })).toBe(true);
    expect(m("spider man home", { title: "Spider-Man: No Way Home" })).toBe(true);
    expect(m("amelie", { title: "Le Fabuleux Destin d'Amélie Poulain" })).toBe(true);
    expect(m("money heist", { name: "La casa de papel", original_name: "Money Heist" })).toBe(true);
    expect(m("進撃", { name: "Attack on Titan", original_name: "進撃の巨人" })).toBe(true);
    expect(m("lord rings", { title: "The Lord of the Rings" })).toBe(true);
    expect(m("dune", { title: "Le temps d'une paix" })).toBe(false);
    expect(m("matrix", { title: "The Animatrix" })).toBe(false);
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

  it("keeps a person's roles and drops talk shows, self appearances and archive footage", () => {
    const ranked = rankCredits(KEANU_TV_CREDITS, "Keanu Reeves", resolveBrowse({}), NOW);
    expect(ranked.map((c) => c.name)).toEqual([
      "Severance",
      "Secret Level",
      "The Animatrix",
      "Swedish Dicks",
      "Bill & Ted's Excellent Adventures",
      "Gemini Home Entertainment",
      "Night Heat",
      "American Playhouse",
      "The Frame",
      "BRZRKR",
      "The Comedy Factory",
      "Hangin' In",
    ]);
  });

  it("ranks credits best known first, once each, crew included, adult titles left out", () => {
    const ranked = rankCredits(
      {
        cast: [
          { id: 2, name: "Drama", genre_ids: [18], vote_count: 100, character: "Lead" },
          { id: 3, name: "Unlabelled", vote_count: 50, character: "Cop" },
        ],
        crew: [
          { id: 2, name: "Drama", genre_ids: [18], vote_count: 100, job: "Director" },
          { id: 4, name: "Hit", genre_ids: [18], vote_count: 5000, job: "Producer" },
          { id: 5, name: "Adult", vote_count: 6000, adult: true, job: "Writer" },
          { id: 6, name: "Late Night", genre_ids: [10767, 35], vote_count: 900, job: "Writer" },
        ],
      },
      "Someone",
      resolveBrowse({}),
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
