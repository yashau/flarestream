import { describe, expect, it } from "vite-plus/test";
import { findCatalog, type CatalogDef } from "@shared/browse.ts";
import { testCtx } from "../lists/test-ctx.ts";
import { buildTables, MODULES } from "../providers.ts";
import { cinemetaPreview, cinemetaTopUrl } from "./cinemeta.ts";
import { imdbTopProvider, scheduleProvider } from "./index.ts";

const def = (type: string, id: string) => findCatalog(type, id) as CatalogDef;
const extra = (genre: string | null, skip = 0) => ({ genre, search: null, skip });

describe("misc providers", () => {
  it("claim the schedule and IMDb Top catalogs", () => {
    const tables = buildTables(MODULES);
    expect(tables.catalogs.get("fs.tvmaze.schedule")).toBe(scheduleProvider);
    expect(tables.catalogs.get("fs.imdb.top")).toBe(imdbTopProvider);
  });

  it("builds Cinemeta top URLs; All means no genre", () => {
    expect(cinemetaTopUrl("movie", "All", 0)).toBe(
      "https://v3-cinemeta.strem.io/catalog/movie/top.json",
    );
    expect(cinemetaTopUrl("series", "Sci-Fi", 50)).toBe(
      "https://v3-cinemeta.strem.io/catalog/series/top/genre=Sci-Fi&skip=50.json",
    );
    expect(cinemetaTopUrl("movie", "Science Fiction", 0)).toBe(
      "https://v3-cinemeta.strem.io/catalog/movie/top/genre=Science%20Fiction.json",
    );
  });

  it("maps Cinemeta items to tt previews", () => {
    expect(
      cinemetaPreview(
        {
          imdb_id: "tt9376612",
          name: "Shang-Chi",
          poster: "https://images.metahub.space/poster/small/tt9376612/img",
          imdbRating: "7.3",
          year: "2021",
          genre: ["Action"],
          description: "",
        },
        "movie",
      ),
    ).toEqual({
      id: "tt9376612",
      type: "movie",
      name: "Shang-Chi",
      poster: "https://images.metahub.space/poster/small/tt9376612/img",
      imdbRating: "7.3",
      releaseInfo: "2021",
      genres: ["Action"],
    });
    expect(cinemetaPreview({ id: "kitsu:1", name: "x" }, "series")).toBeNull();
    // kept (not dropped) when only TMDB knows it, so paging stays aligned
    expect(cinemetaPreview({ moviedb_id: 42 }, "movie")).toEqual({
      id: "tmdb:42",
      type: "movie",
      name: "tmdb:42",
    });
  });

  it("serves IMDb Top in one subrequest per page", async () => {
    const t = testCtx(() => ({ metas: [{ id: "tt1", name: "One" }, { name: "no id" }] }));
    const res = await imdbTopProvider.list(
      { def: def("series", "fs.imdb.top"), extra: extra("Drama", 50) },
      t.ctx,
    );
    expect(res.metas).toEqual([{ id: "tt1", type: "series", name: "One" }]);
    expect(res.ttlSeconds).toBe(6 * 3600);
    expect(t.urls.map((u) => u.pathname)).toEqual(["/catalog/series/top/genre=Drama&skip=50.json"]);
  });

  it("serves the schedule for the settings region, and nothing past the first page", async () => {
    const t = testCtx(
      () => [
        {
          airstamp: "2026-12-10T23:00:00Z",
          show: { id: 1, name: "S", externals: { imdb: "tt7" } },
        },
      ],
      { settings: { region: "GB" } },
    );
    const q = { def: def("series", "fs.tvmaze.schedule"), extra: extra(null) };
    const res = await scheduleProvider.list(q, t.ctx);
    expect(res).toEqual({ metas: [{ id: "tt7", type: "series", name: "S" }], ttlSeconds: 3600 });
    expect(t.urls[0]?.searchParams.get("country")).toBe("GB");
    expect((await scheduleProvider.list({ ...q, extra: extra(null, 10) }, t.ctx)).metas).toEqual(
      [],
    );
  });
});
