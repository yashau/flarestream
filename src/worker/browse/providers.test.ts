import { describe, expect, it } from "vite-plus/test";
import { buildTables, metaBuilderFor, MODULES, type ModuleTable } from "./providers.ts";
import { EMPTY_MODULE, type BrowseModule, type MetaBuilder } from "./types.ts";

const none: ModuleTable = {
  library: undefined,
  lists: EMPTY_MODULE,
  tmdb: EMPTY_MODULE,
  anime: EMPTY_MODULE,
  misc: EMPTY_MODULE,
  art: EMPTY_MODULE,
  ratings: EMPTY_MODULE,
};

const claiming = (...ids: string[]): BrowseModule => ({
  ...EMPTY_MODULE,
  catalogs: [{ ids, list: async () => ({ metas: [] }) }],
});

describe("provider tables", () => {
  it("builds from the real modules", () => {
    expect(() => buildTables(MODULES)).not.toThrow();
  });

  it("runs the TMDB finish first, then artwork, then ratings", () => {
    const names = buildTables(MODULES).enrichers.map((e) => e.name);
    const order = ["tmdb-finalize", "art", "ratings"].map((n) => names.indexOf(n));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("maps claimed ids to their provider", () => {
    const t = buildTables({ ...none, tmdb: claiming("fs.tmdb.trending", "fs.search") });
    expect([...t.catalogs.keys()]).toEqual(["fs.tmdb.trending", "fs.search"]);
  });

  it("rejects unknown, foreign and doubly claimed ids", () => {
    expect(() => buildTables({ ...none, tmdb: claiming("fs.tmdb.nope") })).toThrow(/unknown/);
    expect(() => buildTables({ ...none, tmdb: claiming("fs.anime.top") })).toThrow(
      /another folder/,
    );
    expect(() => buildTables({ ...none, tmdb: claiming("fs.search", "fs.search") })).toThrow(
      /twice/,
    );
  });

  it("picks the first meta builder whose prefix matches", () => {
    const b = (name: string, prefixes: string[]): MetaBuilder => ({
      prefixes,
      build: async (q) => ({ meta: { id: q.id, type: q.type, name } }),
    });
    const list = [b("tmdb", ["tt", "tmdb:"]), b("anime", ["kitsu:", "tt"])];
    expect(metaBuilderFor(list, "tt123")).toBe(list[0]);
    expect(metaBuilderFor(list, "kitsu:1")).toBe(list[1]);
    expect(metaBuilderFor(list, "fslib:x")).toBeUndefined();
  });
});
