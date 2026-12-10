import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { CATALOGS, findCatalog, type CatalogDef } from "@shared/browse.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { harness, seedAddon, TEST_ORIGIN } from "../../routes/test-fakes.ts";
import { testCtx } from "../lists/test-ctx.ts";
import { hasGenre, IMDB_TOP_LISTS, imdbTopPage } from "./imdb-top.ts";

const KEY = "mdb-secret-key-1";

/** IMDb Top 250 as MDBList answers it: rank order, lowercase genres */
const TOP = [
  {
    id: 278,
    title: "The Shawshank Redemption",
    imdb_id: "tt0111161",
    mediatype: "movie",
    genres: ["drama", "crime"],
  },
  {
    id: 238,
    title: "The Godfather",
    imdb_id: "tt0068646",
    mediatype: "movie",
    genres: ["drama", "crime"],
  },
  {
    id: 157336,
    title: "Interstellar",
    imdb_id: "tt0816692",
    mediatype: "movie",
    genres: ["adventure", "drama", "science-fiction"],
  },
];
/** a real Cinemeta top item (trimmed) */
const CINEMETA = {
  metas: [
    { imdb_id: "tt9376612", id: "tt9376612", name: "Shang-Chi", type: "movie", year: "2021" },
  ],
};

const route = (u: URL) =>
  u.hostname === "api.mdblist.com"
    ? TOP
    : u.hostname === "v3-cinemeta.strem.io"
      ? CINEMETA
      : undefined;

describe("IMDb Top", () => {
  it("serves MDBList's IMDb Top 250 in rank order, tt ids, when the key is set", async () => {
    const t = testCtx(route, { keys: { mdblist: KEY } });
    const res = await imdbTopPage("movie", "All", 0, t.ctx);
    expect(res.metas.map((m) => m.id)).toEqual(["tt0111161", "tt0068646", "tt0816692"]);
    expect(res.ttlSeconds).toBe(6 * 3600);
    expect(t.urls.map((u) => u.pathname)).toEqual([`/lists/${IMDB_TOP_LISTS.movie}/items`]);
    expect(t.urls[0]?.searchParams.get("mediatype")).toBe("movie");
  });

  it("filters the list by the genre option, including IMDb's spelling of Sci-Fi", async () => {
    const t = testCtx(route, { keys: { mdblist: KEY } });
    expect((await imdbTopPage("movie", "Sci-Fi", 0, t.ctx)).metas.map((m) => m.id)).toEqual([
      "tt0816692",
    ]);
    expect((await imdbTopPage("movie", "Crime", 0, t.ctx)).metas).toHaveLength(2);
    expect(hasGenre({ genres: ["sports"] }, "Sport")).toBe(true);
    expect(hasGenre({ genres: null }, "All")).toBe(true);
    expect(hasGenre({ genres: null }, "Drama")).toBe(false);
  });

  it("falls back to Cinemeta's top catalog without a key", async () => {
    const t = testCtx(route);
    const res = await imdbTopPage("movie", "All", 0, t.ctx);
    expect(res.metas.map((m) => m.id)).toEqual(["tt9376612"]);
    expect(t.urls.map((u) => u.href)).toEqual([
      "https://v3-cinemeta.strem.io/catalog/movie/top.json",
    ]);
  });

  it("falls back to Cinemeta when MDBList fails on the first page, not on later ones", async () => {
    const failing = (u: URL) =>
      u.hostname === "api.mdblist.com" ? new Response("quota", { status: 429 }) : route(u);
    const t = testCtx(failing, { keys: { mdblist: KEY } });
    expect((await imdbTopPage("series", "All", 0, t.ctx)).metas.map((m) => m.id)).toEqual([
      "tt9376612",
    ]);
    await expect(imdbTopPage("series", "All", 100, t.ctx)).rejects.toThrow();
  });
});

describe("IMDb Top through the catalog route", () => {
  async function get(path: string, env: Record<string, string> = {}) {
    const h = harness({ env });
    const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS } });
    const res = await h.call(`/u/${addon.token}${path}`, {}, TEST_ORIGIN);
    return (await res.json()) as { metas: unknown[] };
  }

  it("is a Discover row: a request without a genre is empty by design (Stremio sends genre=All)", async () => {
    const def = findCatalog("movie", "fs.imdb.top") as CatalogDef;
    expect(def.placement).toBe("discover");
    expect(
      CATALOGS.filter((c) => c.id === "fs.imdb.top").every((c) => c.genres?.[0] === "All"),
    ).toBe(true);
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input) => {
        calls.push(input instanceof Request ? input.url : String(input));
        return new Response(JSON.stringify(CINEMETA), {
          headers: { "content-type": "application/json" },
        });
      }),
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    {
      expect((await get("/catalog/movie/fs.imdb.top.json")).metas).toEqual([]);
      expect(calls).toEqual([]);
      const all = await get("/catalog/movie/fs.imdb.top/genre=All.json");
      expect(all.metas).toHaveLength(1);
      expect(calls).toEqual(["https://v3-cinemeta.strem.io/catalog/movie/top.json"]);
    }
  });
});
