import {
  CATALOGS,
  findCatalog,
  type BrowseType,
  type CatalogDef,
  type ListSource,
} from "@shared/browse.ts";
import { parseListRef } from "@shared/list-refs.ts";
import { describe, expect, it } from "vite-plus/test";
import {
  ALL_KEYS,
  canonicalRef,
  catalogRows,
  isCatalogOn,
  keyNote,
  REGIONS,
  regionName,
  rowTitle,
  setCatalog,
  setSlot,
  slotSources,
  summarizeBrowse,
  withCurrent,
} from "./browse-settings.ts";

const def = (type: string, id: string) => findCatalog(type, id) as CatalogDef;

describe("catalogRows", () => {
  it("groups every catalog but the list slots once, keeping manifest order", () => {
    const rows = catalogRows();
    const defs = Object.values(rows).flatMap((g) => g.flatMap((r) => r.defs));
    expect(defs).toHaveLength(CATALOGS.filter((c) => c.slot === undefined).length);
    expect(rows.home.map((r) => r.id).slice(0, 3)).toEqual([
      "fs.tmdb.trending",
      "fs.tmdb.popular",
      "fs.tmdb.top_rated",
    ]);
    expect(rows.anime.map((r) => r.id)).toContain("fs.anime.top");
    expect(rows.home.map((r) => r.id)).toContain("fs.tvmaze.schedule");
    expect(rows.discover.map((r) => r.id)).toContain("fs.imdb.top");
    expect(rows.search.map((r) => r.id)).toEqual([
      "fs.search",
      "fs.anime.search",
      "fs.people.search",
    ]);
    expect(rows.library.map((r) => r.id)).toEqual(["fslib-library"]);
  });

  it("joins a pair's names and keeps a shared name once", () => {
    const rows = catalogRows();
    expect(rowTitle(rows.home[0]!)).toBe("Trending Movies / Trending Series");
    expect(rowTitle(rows.discover[0]!)).toBe("By Genre");
  });
});

describe("setCatalog", () => {
  it("stores only switches that differ from the default", () => {
    const trending = def("movie", "fs.tmdb.trending");
    const off = setCatalog(undefined, trending, false);
    expect(off.catalogs).toEqual({ "movie/fs.tmdb.trending": false });
    expect(isCatalogOn(off, trending)).toBe(false);
    expect(isCatalogOn(off, def("series", "fs.tmdb.trending"))).toBe(true);
    const back = setCatalog(off, trending, true);
    expect(back.catalogs).toBeUndefined();
    expect(isCatalogOn(back, trending)).toBe(true);
  });
});

describe("keyNote", () => {
  it("says a row needs a missing key, or is better with one", () => {
    const noKeys = { tmdb: false, mal: false, fanart: false, mdblist: false };
    expect(keyNote([def("movie", "fs.tmdb.trending")], noKeys)).toEqual({
      kind: "needs",
      text: "Needs TMDB key",
    });
    expect(keyNote([def("series", "fs.anime.airing")], noKeys)).toEqual({
      kind: "better",
      text: "Better with MAL key",
    });
    expect(keyNote([def("series", "fs.anime.trending")], noKeys)).toBeNull();
    expect(keyNote([def("movie", "fs.tmdb.trending")], ALL_KEYS)).toBeNull();
  });
});

describe("list slots", () => {
  it("binds, rebinds and unbinds a slot, keeping the others", () => {
    let b = setSlot(undefined, "series", 2, { source: "tmdb-list", ref: "8288" });
    b = setSlot(b, "movie", 1, { source: "mdblist", ref: "user/list" });
    expect(b.slots?.map((s) => `${s.type}/${s.slot}`)).toEqual(["movie/1", "series/2"]);
    b = setSlot(b, "series", 2, { source: "mdblist", ref: "a/b" });
    expect(b.slots?.[1]).toEqual({ slot: 2, type: "series", source: "mdblist", ref: "a/b" });
    b = setSlot(setSlot(b, "series", 2, null), "movie", 1, null);
    expect(b.slots).toBeUndefined();
  });

  it("stores a pasted link as its short form", () => {
    const canon = (source: ListSource, ref: string, type: BrowseType = "movie") => {
      const parsed = parseListRef(source, ref, type);
      return parsed.ok ? canonicalRef(parsed.ref) : null;
    };
    expect(canon("tmdb-list", "https://www.themoviedb.org/list/28-best-picture")).toBe("28");
    expect(canon("tmdb-collection", "https://www.themoviedb.org/collection/10-star-wars")).toBe(
      "10",
    );
    expect(canon("mdblist", "https://mdblist.com/lists/user/top-films/")).toBe("user/top-films");
    expect(canon("tmdb-discover", "?with_genres=28&sort_by=vote_average.desc", "series")).toBe(
      "with_genres=28&sort_by=vote_average.desc",
    );
  });

  it("offers collections to movie slots only", () => {
    expect(slotSources("movie")).toContain("tmdb-collection");
    expect(slotSources("series")).not.toContain("tmdb-collection");
    expect(slotSources("series")).toContain("mdblist");
  });
});

describe("summarizeBrowse", () => {
  it("says nothing for the defaults", () => {
    expect(summarizeBrowse(undefined)).toEqual([]);
    expect(summarizeBrowse({})).toEqual([]);
  });

  it("names every non-default choice", () => {
    const parts = summarizeBrowse({
      catalogs: { "movie/fs.tmdb.trending": false, "series/fs.anime.top": false },
      slots: [{ slot: 1, type: "movie", source: "tmdb-list", ref: "28" }],
      region: "GB",
      language: "de-DE",
      maxCertification: "PG-13",
      includeAdult: true,
      hideUnreleased: true,
      meta: false,
      ratingsLine: false,
    });
    expect(parts).toEqual([
      "2 catalogs off",
      "1 list",
      "Region: United Kingdom",
      "Titles in German",
      "Up to PG-13",
      "Adult titles",
      "Catalogs hide unreleased",
      "Cinemeta details",
      "No ratings line",
    ]);
  });

  it("names a changed ratings line only while it is on", () => {
    expect(summarizeBrowse({ ratingSources: ["imdb", "mal"] })).toEqual([
      "Ratings: IMDb, MyAnimeList",
    ]);
    expect(summarizeBrowse({ ratingSources: [] })).toEqual(["No ratings line"]);
    expect(summarizeBrowse({ ratingSources: ["imdb"], ratingsLine: false })).toEqual([
      "No ratings line",
    ]);
  });
});

describe("REGIONS", () => {
  it("names every country and sorts by name, with the default region in it", () => {
    expect(REGIONS.US).toBe("United States");
    expect(REGIONS.GB).toBe("United Kingdom");
    const names = Object.values(REGIONS);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(regionName("AA")).toBe("AA");
  });
});

describe("withCurrent", () => {
  it("keeps a saved value missing from the options", () => {
    expect(withCurrent({ US: "United States" }, "US")).toEqual([["US", "United States"]]);
    expect(withCurrent({ US: "United States" }, "IS")[0]).toEqual(["IS", "IS"]);
  });
});
