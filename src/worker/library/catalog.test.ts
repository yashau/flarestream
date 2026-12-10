import { describe, expect, it } from "vite-plus/test";
import { parseRelease } from "../engine/title.ts";
import { pickHit, type TitleMatch } from "../meta/tmdb-search.ts";
import type { LibraryItem } from "../sources/debrid-library.ts";
import { catalogPage, CATALOG_PAGE_SIZE, parseExtra, type CatalogDeps } from "./catalog.ts";
import type { LibraryGroup } from "./groups.ts";
import { budgetFetch, type MappingTable } from "./mapping.ts";

const h = (n: number) => n.toString(16).padStart(40, "0");
const NOW = Date.parse("2026-12-10T12:00:00Z");
const day = (d: number) => new Date(Date.UTC(2026, 0, d)).toISOString();

function memoryStore() {
  let table: MappingTable = {};
  let saves = 0;
  return {
    store: {
      load: async () => structuredClone(table),
      save: async (t: MappingTable) => {
        saves++;
        table = structuredClone(t);
      },
    },
    saves: () => saves,
  };
}

const KNOWN: Record<string, TitleMatch> = {
  "The Matrix": {
    tmdbId: 603,
    imdbId: "tt0133093",
    name: "The Matrix",
    year: 1999,
    poster: "https://img/m.jpg",
  },
  Matrix: {
    tmdbId: 603,
    imdbId: "tt0133093",
    name: "The Matrix",
    year: 1999,
    poster: "https://img/m.jpg",
  },
  "Tmdb Only": { tmdbId: 5, imdbId: null, name: "TMDB Only!", year: 2005, poster: null },
};

function deps(store: CatalogDeps["store"], looked: string[] = []): CatalogDeps {
  return {
    parse: parseRelease,
    store,
    budget: budgetFetch(fetch, 1000),
    now: NOW,
    match: async (g: LibraryGroup) => {
      looked.push(g.title);
      return KNOWN[g.title] ?? null;
    },
  };
}

const LIB: LibraryItem[] = [
  { hash: h(1), name: "The.Matrix.1999.2160p.UHD.BluRay", size: 1, added: day(1) },
  { hash: h(2), name: "Obscure.Film.1971.1080p", size: 1, added: day(5) },
  { hash: h(3), name: "Matrix.1999.1080p.WEB-DL", size: 1, added: day(3) },
  { hash: h(4), name: "Tmdb.Only.2005.720p", size: 1, added: day(2) },
  { hash: h(5), name: "Some.Show.S01E01.1080p", size: 1, added: day(9) },
];

describe("catalogPage", () => {
  it("maps titles to IMDb ids, merges torrents of one title, newest first; the rest get fslib ids", async () => {
    const m = memoryStore();
    const page = await catalogPage(LIB, "movie", { search: null, skip: 0 }, deps(m.store));
    expect(page.metas).toEqual([
      {
        id: "fslib:obscure-film.1971",
        type: "movie",
        name: "Obscure Film",
        posterShape: "poster",
        releaseInfo: "1971",
        description: "In your debrid library (1 torrent)",
      },
      {
        id: "tt0133093",
        type: "movie",
        name: "The Matrix",
        poster: "https://img/m.jpg",
        posterShape: "poster",
        releaseInfo: "1999",
        description: "In your debrid library (2 torrents)",
      },
      {
        id: "fslib:tmdb-only.2005",
        type: "movie",
        name: "TMDB Only!",
        posterShape: "poster",
        releaseInfo: "2005",
        description: "In your debrid library (1 torrent)",
      },
    ]);
    expect(page.lookups).toBe(4);
    expect(m.saves()).toBe(1);
  });

  it("serves a repeat page from the mapping table without lookups or writes", async () => {
    const m = memoryStore();
    const first = await catalogPage(LIB, "movie", { search: null, skip: 0 }, deps(m.store));
    const looked: string[] = [];
    const again = await catalogPage(LIB, "movie", { search: null, skip: 0 }, deps(m.store, looked));
    expect(again.metas).toEqual(first.metas);
    expect([again.lookups, looked.length, m.saves()]).toEqual([0, 0, 1]);
  });

  it("lists series in the series catalog only", async () => {
    const page = await catalogPage(
      LIB,
      "series",
      { search: null, skip: 0 },
      deps(memoryStore().store),
    );
    expect(page.metas.map((x) => x.id)).toEqual(["fslib:some-show"]);
  });

  it("searches parsed and mapped titles", async () => {
    const m = memoryStore();
    await catalogPage(LIB, "movie", { search: null, skip: 0 }, deps(m.store));
    const byMapped = await catalogPage(
      LIB,
      "movie",
      { search: "tmdb only", skip: 0 },
      deps(m.store),
    );
    expect(byMapped.metas.map((x) => x.id)).toEqual(["fslib:tmdb-only.2005"]);
    const looked: string[] = [];
    const obscure = await catalogPage(
      LIB,
      "movie",
      { search: "obscure", skip: 0 },
      deps(memoryStore().store, looked),
    );
    expect(obscure.metas.map((x) => x.id)).toEqual(["fslib:obscure-film.1971"]);
    // only the matching group was looked up
    expect(looked).toEqual(["Obscure Film"]);
  });

  it("pages with skip and only looks up the requested page", async () => {
    const many: LibraryItem[] = Array.from({ length: 150 }, (_, i) => ({
      hash: h(100 + i),
      name: `Film${i}.${1950 + (i % 50)}.1080p`,
      size: 1,
      added: new Date(NOW - i * 60_000).toISOString(),
    }));
    const looked: string[] = [];
    const first = await catalogPage(
      many,
      "movie",
      { search: null, skip: 0 },
      deps(memoryStore().store, looked),
    );
    expect(first.metas).toHaveLength(CATALOG_PAGE_SIZE);
    expect(first.metas[0]?.name).toBe("Film0");
    expect(looked).toHaveLength(CATALOG_PAGE_SIZE);
    const second = await catalogPage(
      many,
      "movie",
      { search: null, skip: 100 },
      deps(memoryStore().store),
    );
    expect(second.metas.map((x) => x.name)).toEqual(
      Array.from({ length: 50 }, (_, i) => `Film${100 + i}`),
    );
  });
});

describe("catalogPage: one item per title", () => {
  const RINGS_ID = "tt7631058";
  const lib: LibraryItem[] = [
    {
      hash: h(1),
      name: "Властелин колец Кольца власти The Lord of the Rings The Rings of Power Сезон 1 Серии 1-8 из 8",
      size: 1,
      added: day(2),
    },
    { hash: h(2), name: "Rings.of.Power.S02.1080p", size: 1, added: day(1) },
  ];

  it("gives an unmapped group the id of a mapped group with the same title", async () => {
    const m = memoryStore();
    const looked: string[] = [];
    const page = await catalogPage(
      lib,
      "series",
      { search: null, skip: 0 },
      {
        ...deps(m.store, looked),
        match: async (g) => {
          looked.push(g.title);
          // TMDB finds the short name only; the long one is a miss
          return g.title === "Rings of Power"
            ? {
                tmdbId: 84773,
                imdbId: RINGS_ID,
                name: "The Lord of the Rings: The Rings of Power",
                year: 2022,
                poster: "https://img/r.jpg",
              }
            : null;
        },
      },
    );
    expect(page.metas.map((x) => [x.id, x.description])).toEqual([
      [RINGS_ID, "In your debrid library (2 torrents)"],
    ]);
    // the adopted mapping is remembered: no lookups next time
    const again = await catalogPage(lib, "series", { search: null, skip: 0 }, deps(m.store));
    expect([again.lookups, again.metas.map((x) => x.id)]).toEqual([0, [RINGS_ID]]);
  });

  it("never joins two films of one title from different years", async () => {
    const films: LibraryItem[] = [
      { hash: h(1), name: "Dune.1984.1080p", size: 1, added: day(1) },
      { hash: h(2), name: "Dune.2021.2160p", size: 1, added: day(2) },
    ];
    const page = await catalogPage(
      films,
      "movie",
      { search: null, skip: 0 },
      {
        ...deps(memoryStore().store),
        match: async (g) =>
          g.year === 2021
            ? { tmdbId: 438631, imdbId: "tt1160419", name: "Dune", year: 2021, poster: null }
            : null,
      },
    );
    expect(page.metas.map((x) => x.id)).toEqual(["tt1160419", "fslib:dune.1984"]);
  });

  it("shows the placeholder poster where TMDB/Kitsu has none", async () => {
    const page = await catalogPage(
      LIB,
      "movie",
      { search: null, skip: 0 },
      {
        ...deps(memoryStore().store),
        placeholderPoster: "https://stream.example.com/library-poster.png",
      },
    );
    expect(page.metas.map((x) => x.poster)).toEqual([
      "https://stream.example.com/library-poster.png",
      "https://img/m.jpg",
      "https://stream.example.com/library-poster.png",
    ]);
  });
});

describe("catalogPage: the owner's duplicates", () => {
  // TMDB as it answers for these shows (best hit first)
  const TMDB: Record<string, { id: number; name: string; first_air_date: string }[]> = {
    Neagley: [{ id: 1, name: "Neagley", first_air_date: "2026-03-01" }],
    "X-Men": [{ id: 2, name: "X-Men", first_air_date: "1992-10-31" }],
    "X-Men The Animated Series": [{ id: 2, name: "X-Men", first_air_date: "1992-10-31" }],
  };
  const IMDB: Record<number, string> = { 1: "tt33539520", 2: "tt0103584" };
  const match = async (g: LibraryGroup): Promise<TitleMatch | null> => {
    const hit = pickHit(TMDB[g.title] ?? [], g.title, g.year);
    if (!hit || typeof hit.id !== "number") return null;
    return {
      tmdbId: hit.id,
      imdbId: IMDB[hit.id] ?? null,
      name: hit.name ?? "",
      year: null,
      poster: null,
    };
  };
  const lib: LibraryItem[] = [
    // a season folder whose files carry no SxxEyy: parsed as a film
    { hash: h(1), name: "Neagley 2026", size: 1, added: day(5), videos: 8, episodic: false },
    { hash: h(2), name: "Neagley.S01E01.1080p.WEB-DL", size: 1, added: day(4) },
    { hash: h(3), name: "X-Men The Animated Series S01-S05", size: 1, added: day(3) },
    { hash: h(4), name: "X-Men.1992.S01.1080p", size: 1, added: day(2) },
  ];

  it("shows each show once, under its IMDb id", async () => {
    const page = await catalogPage(
      lib,
      "series",
      { search: null, skip: 0 },
      {
        ...deps(memoryStore().store),
        match,
      },
    );
    expect(page.metas.map((m) => [m.id, m.description])).toEqual([
      ["tt33539520", "In your debrid library (2 torrents)"],
      ["tt0103584", "In your debrid library (2 torrents)"],
    ]);
  });

  it("says when titles on the page still wait for a lookup", async () => {
    const page = await catalogPage(
      lib,
      "series",
      { search: null, skip: 0 },
      {
        ...deps(memoryStore().store),
        budget: { used: () => 0, max: 0 },
      },
    );
    expect([page.lookups, page.pending]).toEqual([0, 3]);
  });
});

describe("parseExtra", () => {
  it("reads search and skip, ignoring junk", () => {
    expect(parseExtra("search=the%20matrix&skip=100")).toEqual({ search: "the matrix", skip: 100 });
    expect(parseExtra("skip=-5")).toEqual({ search: null, skip: 0 });
    expect(parseExtra("skip=abc&search=%20")).toEqual({ search: null, skip: 0 });
    expect(parseExtra(undefined)).toEqual({ search: null, skip: 0 });
  });
});
