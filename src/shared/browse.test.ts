import { describe, expect, it } from "vite-plus/test";
import {
  BROWSE_DEFAULTS,
  browseSettingsSchema,
  CATALOGS,
  catalogEnabled,
  findCatalog,
  resolveBrowse,
  yearOptions,
  type CatalogDef,
  upgradeStoredBrowse,
} from "./browse.ts";
import { DEFAULT_FILTERS, filterProfileSchema } from "./filters.ts";

const def = (type: string, id: string) => findCatalog(type, id) as CatalogDef;

describe("catalog registry", () => {
  it("has a provider folder, a description and sane extras for every row", () => {
    for (const c of CATALOGS) {
      expect(c.description).not.toBe("");
      if (c.placement === "discover") expect(c.genres).toBeDefined();
      if (c.placement === "search") expect(c.genres).toBeUndefined();
    }
  });

  it("is default-on everywhere except the list slots", () => {
    const off = CATALOGS.filter((c) => !c.defaultOn).map((c) => c.id);
    expect(new Set(off)).toEqual(new Set(["fs.list.1", "fs.list.2", "fs.list.3"]));
  });

  it("offers the years newest first", () => {
    const y = yearOptions(Date.parse("2026-06-01T00:00:00Z"));
    expect(y.slice(0, 2)).toEqual(["2026", "2025"]);
    expect(y.at(-1)).toBe("1920");
  });
});

describe("browse settings", () => {
  it("fills defaults", () => {
    expect(resolveBrowse(undefined)).toEqual(BROWSE_DEFAULTS);
    const r = resolveBrowse({ language: "de-DE", art: { logo: "tmdb" }, meta: false });
    expect(r.language).toBe("de-DE");
    expect(r.region).toBe("US");
    expect(r.meta).toBe(false);
    expect(r.art).toEqual({ logo: "tmdb", background: "fanart", poster: "tmdb" });
  });

  it("keeps the picked rating sources in order, once each", () => {
    expect(resolveBrowse({}).ratingSources).toEqual([
      "imdb",
      "tomatoes",
      "metacritic",
      "letterboxd",
    ]);
    expect(resolveBrowse({ ratingSources: ["mal", "imdb", "mal"] }).ratingSources).toEqual([
      "mal",
      "imdb",
    ]);
  });

  it("switches rows by catalog key, else the registry default", () => {
    const r = resolveBrowse({ catalogs: { "movie/fs.tmdb.trending": false } });
    expect(catalogEnabled(r, def("movie", "fs.tmdb.trending"))).toBe(false);
    expect(catalogEnabled(r, def("series", "fs.tmdb.trending"))).toBe(true);
  });

  it("keeps a list slot off until it is bound, and lets a bound slot be switched off", () => {
    const slot = def("series", "fs.list.2");
    expect(catalogEnabled(resolveBrowse({}), slot)).toBe(false);
    const bound = resolveBrowse({
      slots: [{ slot: 2, type: "series", source: "mdblist", ref: "user/list" }],
    });
    expect(catalogEnabled(bound, slot)).toBe(true);
    expect(catalogEnabled(bound, def("movie", "fs.list.2"))).toBe(false);
    const off = resolveBrowse({
      slots: [{ slot: 2, type: "series", source: "mdblist", ref: "user/list" }],
      catalogs: { "series/fs.list.2": false },
    });
    expect(catalogEnabled(off, slot)).toBe(false);
  });

  it("validates values", () => {
    expect(browseSettingsSchema.safeParse({ language: "en-US", region: "GB" }).success).toBe(true);
    expect(browseSettingsSchema.safeParse({ language: "english" }).success).toBe(false);
    expect(browseSettingsSchema.safeParse({ region: "gb" }).success).toBe(false);
    expect(
      browseSettingsSchema.safeParse({
        slots: [{ slot: 4, type: "movie", source: "mdblist", ref: "x" }],
      }).success,
    ).toBe(false);
    expect(browseSettingsSchema.safeParse({ maxCertification: "PG-13" }).success).toBe(true);
  });

  it("searches anime with MyAnimeList by default, also for a saved AniList choice", () => {
    expect(BROWSE_DEFAULTS.animeSearch).toBe("mal");
    expect(browseSettingsSchema.safeParse({ animeSearch: "anilist" }).success).toBe(false);
    expect(upgradeStoredBrowse({ region: "DE", animeSearch: "anilist" })).toEqual({
      region: "DE",
      animeSearch: "mal",
    });
    expect(upgradeStoredBrowse({ animeSearch: "kitsu" })).toEqual({ animeSearch: "kitsu" });
    expect(upgradeStoredBrowse(null)).toBeNull();
    expect(resolveBrowse({}).animeSearch).toBe("mal");
  });

  it("is an optional part of the filter profile (templates carry it, no migration)", () => {
    expect(filterProfileSchema.safeParse(DEFAULT_FILTERS).success).toBe(true);
    const withBrowse = { ...DEFAULT_FILTERS, browse: { region: "DE", meta: false } };
    expect(filterProfileSchema.parse(withBrowse).browse).toEqual({ region: "DE", meta: false });
    expect(
      filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, browse: { region: "nope" } }).success,
    ).toBe(false);
  });
});
