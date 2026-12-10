import { beforeEach, describe, expect, it } from "vite-plus/test";
import { artEnricher } from "./art/enricher.ts";
import { FANART_BASE } from "./art/fanart.ts";
import { cachedLookup, enrichPreviews, idsOf, withinBudget } from "./enrich.ts";
import { fakeCtx, freshIsolate, json } from "./enrich-fakes.ts";
import { ratingsEnricher } from "./ratings/enricher.ts";
import { MDBLIST_BASE } from "./ratings/mdblist.ts";
import type { Enricher, MetaDetail } from "./types.ts";

const CINEMETA = "https://v3-cinemeta.strem.io/meta/";

beforeEach(freshIsolate);

describe("ids of a meta", () => {
  it("reads the requested id, the default video, episode ids and the IMDb link", () => {
    const base: MetaDetail = { id: "tmdb:1396", type: "series", name: "x" };
    expect(idsOf(base, { type: "series", id: "tmdb:1396" })).toEqual({ tmdb: 1396 });
    expect(
      idsOf(
        { ...base, videos: [{ id: "tt0903747:1:1", title: "Pilot" }] },
        { type: "series", id: "tmdb:1396" },
      ),
    ).toEqual({ imdb: "tt0903747", tmdb: 1396 });
    expect(
      idsOf(
        {
          ...base,
          id: "tvdb:81189",
          links: [{ name: "9.5", category: "imdb", url: "https://imdb.com/title/tt0903747" }],
        },
        { type: "series", id: "tvdb:81189" },
      ),
    ).toEqual({ imdb: "tt0903747", tvdb: 81189 });
    expect(idsOf({ ...base, id: "kitsu:1" }, { type: "series", id: "kitsu:1" })).toEqual({});
  });
});

describe("cached lookups", () => {
  it("coalesce concurrent callers into one remote call", async () => {
    const f = fakeCtx();
    let loads = 0;
    const lookup = () =>
      cachedLookup(f.ctx, {
        key: "browse:test:v1:a",
        ttlSeconds: () => 60,
        load: async () => {
          loads++;
          await new Promise((r) => setTimeout(r, 10));
          return { n: 1 };
        },
      });
    const all = await Promise.all([lookup(), lookup(), lookup()]);
    expect(all).toEqual([{ n: 1 }, { n: 1 }, { n: 1 }]);
    expect(loads).toBe(1);
  });

  it("do not cache a failed call", async () => {
    const f = fakeCtx();
    let loads = 0;
    const lookup = () =>
      cachedLookup(f.ctx, {
        key: "browse:test:v1:b",
        ttlSeconds: () => 60,
        load: async () => {
          loads++;
          throw new Error("down");
        },
      });
    await expect(lookup()).rejects.toThrow("down");
    await expect(lookup()).rejects.toThrow("down");
    await f.flush();
    expect(loads).toBe(2);
    expect(f.kv.store.size).toBe(0);
  });

  it("give the meta unchanged when the work fails", async () => {
    const f = fakeCtx();
    const meta: MetaDetail = { id: "tt1", type: "movie", name: "x" };
    expect(await withinBudget(meta, f.ctx, Promise.reject(new Error("boom")))).toBe(meta);
  });

  it("stop at the request's shared deadline and say they were cut short", async () => {
    const f = fakeCtx();
    const meta: MetaDetail = { id: "tt1", type: "movie", name: "x" };
    const never = new Promise<MetaDetail>(() => {});
    const past = { until: Date.now() - 1, late: false };
    expect(await withinBudget(meta, { ...f.ctx, enrichBudget: past }, never, 60_000)).toBe(meta);
    expect(past.late).toBe(true);
    const ahead = { until: Date.now() + 60_000, late: false };
    const ready = Promise.resolve({ ...meta, logo: "https://img.example.com/l.png" });
    const out = await withinBudget(meta, { ...f.ctx, enrichBudget: ahead }, ready);
    expect(out.logo).toBe("https://img.example.com/l.png");
    expect(ahead.late).toBe(false);
  });
});

describe("catalog previews", () => {
  it("skip a failing hook and keep the page", () => {
    const f = fakeCtx();
    const page = [{ id: "tt1", type: "movie" as const, name: "x" }];
    const broken: Enricher = {
      name: "broken",
      enrich: async (m) => m,
      enrichPreviews: () => {
        throw new Error("boom");
      },
    };
    expect(enrichPreviews(page, [broken, ratingsEnricher], f.ctx)).toEqual(page);
  });
});

describe("subrequests per meta", () => {
  const show: MetaDetail = { id: "tt0903747", type: "series", name: "Breaking Bad" };
  const q = { type: "series" as const, id: "tt0903747" };
  const routes = {
    [CINEMETA]: () => json({ meta: { imdbRating: "9.5", tvdb_id: 81189, moviedb_id: 1396 } }),
    [`${FANART_BASE}/tv/81189`]: () =>
      json({
        hdtvlogo: [{ url: "https://assets.fanart.tv/l.png", lang: "en", likes: "1" }],
        showbackground: [{ url: "https://assets.fanart.tv/b.jpg", lang: "", likes: "1" }],
      }),
    [MDBLIST_BASE]: () =>
      json({
        ratings: [
          { source: "imdb", value: 9.5 },
          { source: "tomatoes", value: 96 },
        ],
      }),
  };
  const keys = { fanart: "f-key-0001", mdblist: "m-key-0001", tmdb: "t-key-0001" };

  async function run(f: ReturnType<typeof fakeCtx>) {
    let meta = show;
    for (const e of [artEnricher, ratingsEnricher]) meta = await e.enrich(meta, q, f.ctx);
    await f.flush();
    return { meta, fetches: f.calls.length, kvReads: f.kv.gets, kvWrites: f.kv.puts };
  }

  it("cold: 3 remote calls (Cinemeta, fanart.tv, MDBList); warm: none", async () => {
    const cold = fakeCtx({ keys, routes });
    const c = await run(cold);
    expect(c.meta.logo).toBe("https://assets.fanart.tv/l.png");
    expect(c.meta.description).toBe("IMDb 9.5 · RT 96%");
    // Cinemeta + fanart.tv + MDBList; KV: 3 lookups + the MDBList pause flag; 3 writes
    expect(c).toMatchObject({ fetches: 3, kvReads: 4, kvWrites: 3 });

    freshIsolate(); // another isolate, same KV
    const warm = fakeCtx({ keys, routes, kv: cold.kv });
    warm.kv.gets = 0;
    warm.kv.puts = 0;
    const w = await run(warm);
    expect(w.meta).toEqual(c.meta);
    expect(w).toMatchObject({ fetches: 0, kvReads: 3, kvWrites: 0 });

    // same isolate again: memory only
    const hot = fakeCtx({ keys, routes, kv: cold.kv });
    hot.kv.gets = 0;
    const h = await run(hot);
    expect(h).toMatchObject({ fetches: 0, kvReads: 0, kvWrites: 0 });
  });
});
