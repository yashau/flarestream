/**
 * The owner's library names that stayed unmapped on the live Worker, run through the whole
 * path: parse (loaded with the clock at the epoch, as Workers load modules) → group → TMDB
 * search (a fake answering like TMDB: every query word in the title or an alternative title,
 * then the year) → match.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { ParsedRelease } from "../core/types.ts";
import { createTmdbSearch, type TmdbSearchTrace } from "../meta/tmdb-search.ts";
import { groupLibrary } from "./groups.ts";
import { foldTitle } from "./names.ts";

interface Film {
  id: number;
  title: string;
  release_date: string;
  imdb: string;
  alt?: string[];
}

const FILMS: Film[] = [
  { id: 16869, title: "Inglourious Basterds", release_date: "2009-08-02", imdb: "tt0361748" },
  { id: 197, title: "Braveheart", release_date: "1995-05-24", imdb: "tt0112573" },
  { id: 278, title: "The Shawshank Redemption", release_date: "1994-09-23", imdb: "tt0111161" },
  {
    id: 12106,
    title: "Dracula: Dead and Loving It",
    release_date: "1995-12-22",
    imdb: "tt0112896",
  },
  {
    id: 791373,
    title: "Zack Snyder's Justice League",
    release_date: "2021-03-18",
    imdb: "tt12361974",
    alt: ["Justice League: The Snyder Cut", "Justice League Snyders Cut"],
  },
  {
    id: 37603,
    title: "Dante's Inferno: An Animated Epic",
    release_date: "2010-02-09",
    imdb: "tt1531663",
  },
  { id: 1100001, title: "Tenzing", release_date: "2026-05-29", imdb: "tt30000001" },
  { id: 1100002, title: "Braveheart Kids", release_date: "2003-01-01", imdb: "tt30000002" },
];

function fakeTmdb() {
  const fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const ext = /^\/3\/movie\/(\d+)\/external_ids$/.exec(url.pathname);
    if (ext) {
      const film = FILMS.find((f) => f.id === Number(ext[1]));
      return Response.json({ imdb_id: film?.imdb ?? null });
    }
    const words = foldTitle(url.searchParams.get("query") ?? "").split(" ");
    const year = url.searchParams.get("year");
    const results = FILMS.filter((f) =>
      [f.title, ...(f.alt ?? [])].some((t) => {
        const have = ` ${foldTitle(t)} `;
        return words.every((w) => have.includes(` ${w} `));
      }),
    )
      .filter((f) => !year || f.release_date.startsWith(year))
      .map(({ id, title, release_date }) => ({ id, title, original_title: title, release_date }));
    return Response.json({ results });
  }) as typeof globalThis.fetch;
  return fetch;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the owner's unmapped titles", () => {
  it("send the clean title and year to TMDB and map to the film", async () => {
    vi.useFakeTimers({ now: 0 });
    vi.resetModules();
    const { parseRelease } = (await import("../engine/title.ts")) as {
      parseRelease: (n: string) => ParsedRelease;
    };
    vi.useRealTimers();
    const names = [
      "Inglourious Basterds 2009",
      "Braveheart 1995",
      "Shawshank Redemption 1994 BD Rip",
      "Dracula Dead and Loving It 1995",
      "Justice League Snyders Cut 2021",
      "Dante's Inferno An Animated Epic 2010",
      "Tenzing 2026",
    ];
    const groups = groupLibrary(
      names.map((name, i) => ({ hash: i.toString(16).padStart(40, "0"), name, size: 1 })),
      parseRelease,
    );
    const sent: TmdbSearchTrace[] = [];
    const tmdb = createTmdbSearch("v3key", { fetch: fakeTmdb(), onSearch: (s) => sent.push(s) });
    const rows = [];
    for (const g of groups) {
      sent.length = 0;
      const found = await tmdb.find(g.type, g.title, g.year);
      rows.push([g.type, sent[0]?.query, sent[0]?.year, found?.imdbId ?? null]);
    }
    expect(rows).toEqual([
      ["movie", "Inglourious Basterds", 2009, "tt0361748"],
      ["movie", "Braveheart", 1995, "tt0112573"],
      ["movie", "Shawshank Redemption", 1994, "tt0111161"],
      ["movie", "Dracula Dead and Loving It", 1995, "tt0112896"],
      ["movie", "Justice League Snyders Cut", 2021, "tt12361974"],
      ["movie", "Dante's Inferno An Animated Epic", 2010, "tt1531663"],
      ["movie", "Tenzing", 2026, "tt30000001"],
    ]);
  });
});
