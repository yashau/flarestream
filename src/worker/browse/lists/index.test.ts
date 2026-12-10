import { describe, expect, it } from "vite-plus/test";
import { findCatalog, type CatalogDef, type ListSlot } from "@shared/browse.ts";
import { buildTables, MODULES } from "../providers.ts";
import type { CatalogQuery } from "../types.ts";
import { listSlotsProvider } from "./index.ts";
import { testCtx } from "./test-ctx.ts";

const def = (type: string, id: string) => findCatalog(type, id) as CatalogDef;

function query(slot: ListSlot | undefined, type: "movie" | "series" = "movie"): CatalogQuery {
  return {
    def: def(type, `fs.list.${slot?.slot ?? 1}`),
    extra: { genre: null, search: null, skip: 0 },
    ...(slot ? { slot } : {}),
  };
}

describe("list slot provider", () => {
  it("claims the three slot catalogs in the provider tables", () => {
    const tables = buildTables(MODULES);
    for (const id of ["fs.list.1", "fs.list.2", "fs.list.3"]) {
      expect(tables.catalogs.get(id)).toBe(listSlotsProvider);
    }
  });

  it("is empty without a binding, without the source's key, or for a bad reference", async () => {
    const t = testCtx(() => ({ results: [{ id: 1, title: "x" }] }));
    const tmdbSlot: ListSlot = {
      slot: 1,
      type: "movie",
      source: "tmdb-discover",
      ref: "with_genres=1",
    };
    expect((await listSlotsProvider.list(query(undefined), t.ctx)).metas).toEqual([]);
    expect((await listSlotsProvider.list(query(tmdbSlot), t.ctx)).metas).toEqual([]);
    const mdb: ListSlot = { slot: 2, type: "movie", source: "mdblist", ref: "1" };
    expect((await listSlotsProvider.list(query(mdb), t.ctx)).metas).toEqual([]);
    const bad: ListSlot = { slot: 1, type: "movie", source: "tmdb-list", ref: "nope" };
    const keyed = testCtx(() => ({}), { keys: { tmdb: "k", mdblist: "m" } });
    expect((await listSlotsProvider.list(query(bad), keyed.ctx)).metas).toEqual([]);
    expect(t.urls).toHaveLength(0);
    expect(keyed.urls).toHaveLength(0);
  });

  it("serves an MDBList binding with a 6 h page lifetime", async () => {
    const t = testCtx(() => [{ title: "M", imdb_id: "tt5", mediatype: "movie" }], {
      keys: { mdblist: "m" },
    });
    const slot: ListSlot = { slot: 3, type: "movie", source: "mdblist", ref: "u/l" };
    const res = await listSlotsProvider.list(query(slot), t.ctx);
    expect(res.metas.map((m) => m.id)).toEqual(["tt5"]);
    expect(res.ttlSeconds).toBe(6 * 3600);
  });
});
