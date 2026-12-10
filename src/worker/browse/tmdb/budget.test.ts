/**
 * Subrequest budget of the TMDB rows through the real routes: a first page costs one TMDB
 * request plus one Cache API read and one write; a repeat costs one Cache API read.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { harness, seedAddon, TEST_ORIGIN } from "../../routes/test-fakes.ts";
import { tmdbFetch } from "./test-helpers.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

async function setup(routes: Record<string, unknown>) {
  const { f } = tmdbFetch(routes);
  vi.stubGlobal("fetch", f);
  const h = harness();
  const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS } });
  const match = vi.spyOn(h.edge, "match");
  const put = vi.spyOn(h.edge, "put");
  const get = async (path: string) => {
    const res = await h.call(`/u/${addon.token}${path}`, {}, TEST_ORIGIN);
    return (await res.json()) as { metas: { id: string }[] };
  };
  const ops = () => ({
    tmdb: f.mock.calls.length,
    edgeReads: match.mock.calls.length,
    edgeWrites: put.mock.calls.length,
  });
  return { get, ops };
}

describe("TMDB rows through the routes", () => {
  it("costs 3 subrequests for a first page and 1 when cached", async () => {
    const { get, ops } = await setup({
      "/discover/movie": { results: [{ id: 603, title: "The Matrix" }], total_pages: 1 },
    });
    const first = await get("/catalog/movie/fs.tmdb.genre/genre=Action.json");
    expect(first.metas.map((m) => m.id)).toEqual(["tmdb:603"]);
    expect(ops()).toEqual({ tmdb: 1, edgeReads: 1, edgeWrites: 1 });
    await get("/catalog/movie/fs.tmdb.genre/genre=Action.json");
    expect(ops()).toEqual({ tmdb: 1, edgeReads: 2, edgeWrites: 1 });
  });

  it("costs 4 for a first people-search page", async () => {
    const { get, ops } = await setup({
      "/search/person": { results: [{ id: 525, name: "Christopher Nolan", popularity: 9 }] },
      "/person/525/tv_credits": { cast: [], crew: [{ id: 1, name: "Westworld" }] },
    });
    const res = await get("/catalog/series/fs.people.search/search=christopher%20nolan.json");
    expect(res.metas.map((m) => m.id)).toEqual(["tmdb:1"]);
    expect(ops()).toEqual({ tmdb: 2, edgeReads: 1, edgeWrites: 1 });
  });

  it("answers an empty list when TMDB fails", async () => {
    const { get, ops } = await setup({});
    expect((await get("/catalog/series/fs.tmdb.popular.json")).metas).toEqual([]);
    expect(ops().edgeWrites).toBe(0);
  });
});
