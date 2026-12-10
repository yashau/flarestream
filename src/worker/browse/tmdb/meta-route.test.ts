import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import type { BrowseSettings } from "@shared/browse.ts";
import { harness, seedAddon, TEST_ORIGIN } from "../../routes/test-fakes.ts";
import { fakeTmdbFetch, imdbMirror, MOVIE, series, type FakeTmdb } from "./test-fixtures.ts";

const SHOW = series(2, 3);
const DATA: FakeTmdb = {
  movies: { 603: MOVIE },
  tv: { 1396: SHOW },
  find: { tt0133093: { movie_results: [{ id: 603 }] }, tt0903747: { tv_results: [{ id: 1396 }] } },
  cinemeta: { tt0903747: imdbMirror(SHOW) },
};

async function setup(fetchImpl: typeof fetch, browse?: BrowseSettings) {
  vi.stubGlobal("fetch", fetchImpl);
  const h = harness({ env: { TMDB_API_KEY: "v3-test-key" } });
  const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS, browse } });
  const get = (path: string) => h.call(`/u/${addon.token}${path}`, {}, TEST_ORIGIN);
  return { h, addon, get };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TMDB meta through the meta route", () => {
  it("serves tt movie and series meta, finished for the addon", async () => {
    const { fetch, calls } = fakeTmdbFetch(DATA);
    const { addon, get } = await setup(fetch, { region: "DE", castCount: 1 });
    const res = await get("/meta/movie/tt0133093.json");
    expect(res.status).toBe(200);
    const { meta } = (await res.json()) as { meta: Record<string, unknown> };
    expect(meta).toMatchObject({ id: "tt0133093", name: "The Matrix", ageRating: "16" });
    expect(meta.cast).toEqual(["Keanu Reeves"]);
    const genre = (meta.links as { category: string; url: string }[]).find(
      (l) => l.category === "Genres",
    );
    expect(genre?.url).toContain(encodeURIComponent(`/u/${addon.token}/manifest.json`));
    const series = await get("/meta/series/tt0903747.json");
    expect(series.status).toBe(200);
    const body = (await series.json()) as { meta: { videos: { id: string }[] } };
    expect(body.meta.videos.map((v) => v.id)).toContain("tt0903747:2:3");
    // cached: a second request asks nobody
    const before = calls.length;
    expect((await get("/meta/series/tt0903747.json")).status).toBe(200);
    expect(calls.length).toBe(before);
  });

  it("404s (clients fall back to Cinemeta) when TMDB fails or is too slow", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = await setup(async () => new Response("down", { status: 500 }));
    expect((await failing.get("/meta/movie/tmdb:603.json")).status).toBe(404);
  });

  // slow builds: browse/meta-latency.test.ts
  it("404s ids TMDB does not know", async () => {
    const { fetch } = fakeTmdbFetch(DATA);
    const { get } = await setup(fetch);
    expect((await get("/meta/movie/tt9999999.json")).status).toBe(404);
    expect((await get("/meta/series/tmdb:424242.json")).status).toBe(404);
  });

  it("404s when the addon switches meta off, without asking TMDB", async () => {
    const { fetch, calls } = fakeTmdbFetch(DATA);
    const { get } = await setup(fetch, { meta: false });
    expect((await get("/meta/movie/tt0133093.json")).status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});
