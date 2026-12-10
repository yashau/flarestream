import { beforeEach, describe, expect, it } from "vite-plus/test";
import { fakeCtx, freshIsolate, json, type Route } from "../enrich-fakes.ts";
import type { MetaDetail } from "../types.ts";
import { ratingsEnricher } from "./enricher.ts";
import { ratingsLine, ratingsRecord, withLine } from "./line.ts";
import { MDBLIST_BASE, mdblistPath, mdblistRatings, PAUSE_KEY, scoresOf } from "./mdblist.ts";

const KEY = "mdb-secret-key-0001";
const CINEMETA = "https://v3-cinemeta.strem.io/meta/";
const META: MetaDetail = {
  id: "tt0903747",
  type: "series",
  name: "Breaking Bad",
  description: "A chemistry teacher turns to crime.",
};
const q = { type: "series" as const, id: "tt0903747" };

const mdbBody = {
  ratings: [
    { source: "imdb", value: 9.5, score: 95 },
    { source: "tomatoes", value: 96, score: 96 },
    { source: "metacritic", value: 87, score: 87 },
    { source: "letterboxd", value: 4.5, score: 90 },
    { source: "popcorn", value: 97, score: 97 },
    { source: "tmdb", value: 89, score: 89 },
    { source: "trakt", value: null, score: null },
  ],
  ids: { tvdb: 81189, tmdb: 1396 },
};

const cinemeta: Route = () => json({ meta: { imdbRating: "9.5", tvdb_id: 81189 } });

beforeEach(freshIsolate);

describe("ratings line", () => {
  it("formats each source on its own scale, in the chosen order", () => {
    const scores = scoresOf(mdbBody);
    expect(scores).toEqual({
      imdb: 9.5,
      tomatoes: 96,
      metacritic: 87,
      letterboxd: 4.5,
      audience: 97,
      tmdb: 89,
    });
    expect(ratingsLine(scores, ["imdb", "tomatoes", "metacritic", "letterboxd"])).toBe(
      "IMDb 9.5 · RT 96% · MC 87 · LB 4.5",
    );
    expect(ratingsLine(scores, ["letterboxd", "trakt", "audience"])).toBe(
      "LB 4.5 · RT Audience 97%",
    );
    expect(ratingsRecord({ tmdb: 7.9, rogerebert: 3.5 })).toEqual({
      tmdb: "7.9",
      rogerebert: "3.5/4",
    });
  });

  it("puts the line in front of the description once", () => {
    expect(withLine("Plot.", "IMDb 8.1")).toBe("IMDb 8.1\nPlot.");
    expect(withLine("IMDb 8.1\nPlot.", "IMDb 8.1")).toBe("IMDb 8.1\nPlot.");
    expect(withLine(undefined, "IMDb 8.1")).toBe("IMDb 8.1");
  });
});

describe("MDBList", () => {
  it("asks by IMDb id, then TMDB, then TVDB (series only)", () => {
    expect(mdblistPath("series", { imdb: "tt1", tmdb: 2 })).toBe("imdb/show/tt1");
    expect(mdblistPath("movie", { tmdb: 2 })).toBe("tmdb/movie/2");
    expect(mdblistPath("series", { tvdb: 3 })).toBe("tvdb/show/3");
    expect(mdblistPath("movie", { tvdb: 3 })).toBeNull();
  });

  it("stops calling after a quota error until the reset, across isolates", async () => {
    const reset = Math.floor(Date.parse("2026-12-11T00:00:00Z") / 1000);
    const f = fakeCtx({
      keys: { mdblist: KEY },
      routes: {
        [MDBLIST_BASE]: () =>
          json(
            { error: "API Limit Reached!" },
            { status: 429, headers: { "x-ratelimit-reset": String(reset) } },
          ),
      },
    });
    await expect(mdblistRatings("movie", { imdb: "tt1" }, KEY, f.ctx)).rejects.toThrow();
    await expect(mdblistRatings("movie", { imdb: "tt2" }, KEY, f.ctx)).rejects.toThrow(/paused/);
    expect(f.calls).toHaveLength(1);
    await f.flush();
    expect(JSON.parse(f.kv.store.get(PAUSE_KEY)?.value ?? "{}")).toEqual({ until: reset * 1000 });

    freshIsolate(); // another isolate reads the shared flag
    const g = fakeCtx({
      keys: { mdblist: KEY },
      kv: f.kv,
      routes: { [MDBLIST_BASE]: () => json(mdbBody) },
    });
    await expect(mdblistRatings("movie", { imdb: "tt3" }, KEY, g.ctx)).rejects.toThrow(/paused/);
    expect(g.calls).toHaveLength(0);
  });

  it("pauses when the remaining count reaches 0 but keeps that answer", async () => {
    const f = fakeCtx({
      keys: { mdblist: KEY },
      routes: {
        [MDBLIST_BASE]: () => json(mdbBody, { headers: { "x-ratelimit-remaining": "0" } }),
      },
    });
    expect((await mdblistRatings("series", { imdb: "tt1" }, KEY, f.ctx))?.scores.imdb).toBe(9.5);
    await expect(mdblistRatings("series", { imdb: "tt2" }, KEY, f.ctx)).rejects.toThrow(/paused/);
    expect(f.calls).toHaveLength(1);
  });

  it("caches a title, found or not, and never puts the key in KV", async () => {
    const f = fakeCtx({
      keys: { mdblist: KEY },
      routes: {
        [`${MDBLIST_BASE}/imdb/show/tt404`]: () => json({ error: "not found" }, { status: 404 }),
        [MDBLIST_BASE]: () => json(mdbBody),
      },
    });
    expect(await mdblistRatings("series", { imdb: "tt404" }, KEY, f.ctx)).toBeNull();
    expect(await mdblistRatings("series", { imdb: "tt404" }, KEY, f.ctx)).toBeNull();
    await mdblistRatings("series", { imdb: "tt1" }, KEY, f.ctx);
    await f.flush();
    freshIsolate();
    const g = fakeCtx({ keys: { mdblist: KEY }, kv: f.kv });
    expect((await mdblistRatings("series", { imdb: "tt1" }, KEY, g.ctx))?.scores.tomatoes).toBe(96);
    expect(f.calls).toHaveLength(2);
    expect(g.calls).toHaveLength(0);
    const ttls = [...f.kv.store].map(([k, v]) => [k, v.ttl]);
    expect(ttls).toEqual([
      ["browse:mdblist:v1:imdb:show:tt404", 86_400],
      ["browse:mdblist:v1:imdb:show:tt1", 7 * 86_400],
    ]);
    expect(JSON.stringify([...f.kv.store])).not.toContain(KEY);
  });
});

describe("ratings enricher", () => {
  it("without MDBList: imdbRating and the IMDb link from Cinemeta, no line", async () => {
    const f = fakeCtx({ routes: { [CINEMETA]: cinemeta } });
    const out = await ratingsEnricher.enrich(META, q, f.ctx);
    expect(out.imdbRating).toBe("9.5");
    expect(out.links).toEqual([
      { name: "9.5", category: "imdb", url: "https://imdb.com/title/tt0903747" },
    ]);
    expect(out.description).toBe(META.description);
    expect(f.calls).toEqual([`${CINEMETA}series/tt0903747.json`]);
  });

  it("with MDBList: the line for the chosen sources, every source in app_extras", async () => {
    const f = fakeCtx({
      keys: { mdblist: KEY },
      settings: { ratingSources: ["tomatoes", "imdb"] },
      routes: { [MDBLIST_BASE]: () => json(mdbBody), [CINEMETA]: cinemeta },
    });
    const out = await ratingsEnricher.enrich(META, q, f.ctx);
    expect(out.description).toBe("RT 96% · IMDb 9.5\nA chemistry teacher turns to crime.");
    expect(out.imdbRating).toBe("9.5");
    expect(out.app_extras?.ratings).toEqual({
      imdb: "9.5",
      tomatoes: "96%",
      audience: "97%",
      metacritic: "87",
      letterboxd: "4.5",
      tmdb: "89%",
    });
    expect(f.calls).toHaveLength(1); // MDBList had the IMDb rating: no Cinemeta call
  });

  it("leaves the description alone when the line is switched off", async () => {
    const f = fakeCtx({
      keys: { mdblist: KEY },
      settings: { ratingsLine: false },
      routes: { [MDBLIST_BASE]: () => json(mdbBody) },
    });
    const out = await ratingsEnricher.enrich(META, q, f.ctx);
    expect(out.description).toBe(META.description);
    expect(out.app_extras?.ratings?.tomatoes).toBe("96%");
  });

  it("keeps the meta when every ratings service fails", async () => {
    const down: Route = () => new Response("oops", { status: 500 });
    const f = fakeCtx({
      keys: { mdblist: KEY },
      routes: { [MDBLIST_BASE]: down, [CINEMETA]: down },
    });
    expect(await ratingsEnricher.enrich(META, q, f.ctx)).toEqual(META);
  });

  it("answers within its budget and fills the cache in the background", async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const f = fakeCtx({
      routes: {
        [CINEMETA]: async () => {
          await gate;
          return cinemeta(new URL(CINEMETA));
        },
      },
    });
    const started = Date.now();
    const out = await ratingsEnricher.enrich(META, q, f.ctx);
    expect(Date.now() - started).toBeLessThan(2500);
    expect(out).toEqual(META);
    release();
    await f.flush();
    expect(f.kv.store.has("browse:cinemeta:v1:series:tt0903747")).toBe(true);
  }, 5000);

  it("gives catalog previews a rating this isolate already knows, without a call", async () => {
    const f = fakeCtx({ routes: { [CINEMETA]: cinemeta } });
    const page = [
      { id: "tvdb:81189", type: "series" as const, name: "Breaking Bad" },
      { id: "tmdb:1", type: "series" as const, name: "Other" },
    ];
    expect(ratingsEnricher.enrichPreviews?.(page, f.ctx)).toEqual(page);
    // a meta request for the same title (requested by IMDb id, carrying its TVDB id in links)
    const viaTt: MetaDetail = {
      ...META,
      links: [{ name: "TVDB", category: "tvdb", url: "https://thetvdb.com/?id=81189" }],
    };
    await ratingsEnricher.enrich(viaTt, { type: "series", id: "tvdb:81189" }, f.ctx);
    const calls = f.calls.length;
    const kvOps = f.kv.gets + f.kv.puts;
    const after = ratingsEnricher.enrichPreviews?.(page, f.ctx);
    expect(after?.[0]?.imdbRating).toBe("9.5");
    expect(after?.[1]).toBe(page[1]);
    expect(f.calls.length).toBe(calls);
    expect(f.kv.gets + f.kv.puts).toBe(kvOps);
  });
});
