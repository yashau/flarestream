import { describe, expect, it } from "vite-plus/test";
import { CATALOGS } from "@shared/browse.ts";
import { buildManifest, manifestCatalogs, type Manifest } from "./manifest.ts";

const T0 = Date.parse("2026-12-10T12:00:00.000Z");
const ADDON = {
  id: "0f8fad5b-d9cb-469f-a165-70867728950e",
  name: "FlareStream",
  recipient: "Alice",
};
const ORIGIN = "https://stream.example.com";

/** one line per catalog, so a change to any catalog is one visible snapshot line */
function compact(m: Manifest) {
  return { ...m, catalogs: m.catalogs.map((c) => JSON.stringify(c)) };
}

describe("manifest", () => {
  it("matches the frozen snapshot (any change here is a reinstall for Stremio users)", () => {
    expect(compact(buildManifest(ADDON, ORIGIN, T0))).toMatchSnapshot();
  });

  it("declares the signed-off catalogs in the signed-off order", () => {
    const rows = manifestCatalogs(T0).map((c) => `${c.type}/${c.id} ${c.name}`);
    expect(rows).toEqual([
      "movie/fs.tmdb.trending Trending Movies",
      "series/fs.tmdb.trending Trending Series",
      "movie/fs.tmdb.popular Popular Movies",
      "series/fs.tmdb.popular Popular Series",
      "movie/fs.tmdb.top_rated Top Rated Movies",
      "series/fs.tmdb.top_rated Top Rated Series",
      "movie/fs.tmdb.now_playing Now Playing",
      "movie/fs.tmdb.upcoming Upcoming",
      "series/fs.tmdb.airing_today Airing Today",
      "series/fs.tmdb.on_the_air On the Air",
      "series/fs.anime.trending Anime: Trending",
      "series/fs.anime.airing Anime: Airing Now",
      "series/fs.anime.season Anime: This Season",
      "series/fs.anime.top Anime: Top",
      "movie/fs.anime.top Anime: Top Movies",
      "series/fs.anime.upcoming Anime: Upcoming",
      "series/fs.tvmaze.schedule Airing Tonight",
      "movie/fs.list.1 My List 1",
      "series/fs.list.1 My List 1",
      "movie/fs.list.2 My List 2",
      "series/fs.list.2 My List 2",
      "movie/fs.list.3 My List 3",
      "series/fs.list.3 My List 3",
      "movie/fslib-library Debrid library",
      "series/fslib-library Debrid library",
      "movie/fs.tmdb.genre By Genre",
      "series/fs.tmdb.genre By Genre",
      "movie/fs.tmdb.year By Year",
      "series/fs.tmdb.year By Year",
      "movie/fs.tmdb.language By Language",
      "series/fs.tmdb.language By Language",
      "movie/fs.tmdb.services Streaming Services",
      "series/fs.tmdb.services Streaming Services",
      "movie/fs.imdb.top IMDb Top",
      "series/fs.imdb.top IMDb Top",
      "movie/fs.search Movies",
      "series/fs.search Series",
      "movie/fs.anime.search Anime Movies",
      "series/fs.anime.search Anime Series",
      "movie/fs.people.search Movies by Person",
      "series/fs.people.search Series by Person",
    ]);
  });

  it("opens with rows that always have items (Nuvio's hero banner reads the first two)", () => {
    const first = manifestCatalogs(T0).slice(0, 2);
    expect(first.map((c) => `${c.type}/${c.id}`)).toEqual([
      "movie/fs.tmdb.trending",
      "series/fs.tmdb.trending",
    ]);
    for (const c of first) {
      const def = CATALOGS.find((d) => d.type === c.type && d.id === c.id);
      expect(def?.placement).toBe("home");
      expect(def?.defaultOn).toBe(true);
      expect(def?.slot).toBeUndefined();
    }
  });

  it("puts every list slot after the TMDB, anime and schedule home rows", () => {
    const home = manifestCatalogs(T0).filter((c) => c.showInHome);
    const firstSlot = home.findIndex((c) => c.id.startsWith("fs.list."));
    const lastMain = home.findLastIndex(
      (c) => !c.id.startsWith("fs.list.") && c.id !== "fslib-library",
    );
    expect(firstSlot).toBeGreaterThan(lastMain);
  });

  it("puts the debrid library last among the home rows", () => {
    const home = manifestCatalogs(T0).filter((c) => c.showInHome);
    expect(home.slice(-2).map((c) => c.id)).toEqual(["fslib-library", "fslib-library"]);
  });

  it("declares meta and stream for every id the browse layer emits", () => {
    const m = buildManifest(ADDON, ORIGIN, T0);
    const prefixes = ["tt", "tmdb:", "tvdb:", "kitsu:", "mal:", "anilist:", "fslib:"];
    expect(m.resources).toEqual([
      "stream",
      "catalog",
      { name: "meta", types: ["movie", "series"], idPrefixes: prefixes },
    ]);
    expect(m.idPrefixes).toEqual(prefixes);
    expect(m.types).toEqual(["movie", "series", "anime"]);
  });

  it("depends only on the addon's identity, origin and year", () => {
    const other = buildManifest({ ...ADDON, name: "Bob's", recipient: "Bob" }, ORIGIN, T0);
    const base = buildManifest(ADDON, ORIGIN, T0);
    expect(other.catalogs).toEqual(base.catalogs);
    expect(other.resources).toEqual(base.resources);
    // the year list is the only thing time changes
    const next = buildManifest(ADDON, ORIGIN, Date.parse("2027-01-01T00:00:00Z"));
    const strip = (m: Manifest) =>
      m.catalogs.map((c) => (c.id === "fs.tmdb.year" ? { ...c, extra: [] } : c));
    expect(strip(next)).toEqual(strip(base));
    const years = base.catalogs.find((c) => c.id === "fs.tmdb.year")?.extra[0]?.options;
    expect(years?.[0]).toBe("2026");
    expect(years?.at(-1)).toBe("1920");
  });
});

describe("client parse rules", () => {
  const catalogs = manifestCatalogs(T0);

  it("Nuvio mobile: every extra is an object with a string name and string options", () => {
    for (const c of catalogs) {
      expect(Array.isArray(c.extra)).toBe(true);
      for (const e of c.extra) {
        expect(typeof e).toBe("object");
        expect(typeof e.name).toBe("string");
        if (e.options !== undefined) {
          expect(e.options.every((o) => typeof o === "string" && o.length > 0)).toBe(true);
        }
        if (e.isRequired !== undefined) expect(typeof e.isRequired).toBe("boolean");
      }
    }
  });

  it("Stremio: unique (type, id), known types, non-empty names, unique extra names", () => {
    const keys = catalogs.map((c) => `${c.type}/${c.id}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const c of catalogs) {
      expect(["movie", "series"]).toContain(c.type);
      expect(c.name.trim()).not.toBe("");
      const names = c.extra.map((e) => e.name);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it("Stremio: a required genre has options, search has none, skip is never required", () => {
    for (const c of catalogs) {
      const required = c.extra.filter((e) => e.isRequired);
      expect(required.length).toBeLessThanOrEqual(1);
      for (const e of c.extra) {
        if (e.name === "genre" && e.isRequired) expect(e.options?.length).toBeGreaterThan(0);
        if (e.name === "search") expect(e.options).toBeUndefined();
        if (e.name === "skip") expect(e.isRequired).toBeUndefined();
      }
    }
  });

  it("home rows have no required extra; showInHome says the same thing", () => {
    for (const c of catalogs) {
      const hasRequired = c.extra.some((e) => e.isRequired);
      expect(c.showInHome).toBe(!hasRequired);
    }
    const byPlacement = (p: string) =>
      CATALOGS.filter((d) => d.placement === p).map((d) => `${d.type}/${d.id}`);
    const home = catalogs.filter((c) => c.showInHome).map((c) => `${c.type}/${c.id}`);
    expect(home).toEqual(byPlacement("home"));
  });

  it("Discover-only rows require a genre; search rows require search", () => {
    for (const def of CATALOGS) {
      const c = catalogs.find((x) => x.type === def.type && x.id === def.id);
      const required = c?.extra.find((e) => e.isRequired)?.name;
      if (def.placement === "discover") expect(required).toBe("genre");
      if (def.placement === "search") expect(required).toBe("search");
      if (def.placement === "home") expect(required).toBeUndefined();
    }
  });
});
