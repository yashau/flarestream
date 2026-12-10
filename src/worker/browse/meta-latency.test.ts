/**
 * Cold meta builds through the real route with every remote service and KV answering after a
 * realistic delay (virtual time: fake timers). Right after a deploy every cache is empty, so a
 * tt id costs the id lookup, the TMDB calls, Cinemeta, fanart.tv and MDBList at once; the
 * answer must still come inside META_TIMEOUT_MS, and a slow title must never become a 404
 * once it is built.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { harness, makeExecCtx, seedAddon, TEST_ORIGIN } from "../routes/test-fakes.ts";
import { META_TIMEOUT_MS, PARTIAL_CACHE_S } from "./dispatch.ts";
import { freshIsolate, json } from "./enrich-fakes.ts";
import { fakeTmdbFetch, imdbMirror, MOVIE, series } from "./tmdb/test-fixtures.ts";

/** delay per remote host (ms): what a Worker sees from these services on a cold call */
const LATENCY: Record<string, number> = {
  "api.themoviedb.org": 400,
  "v3-cinemeta.strem.io": 500,
  "webservice.fanart.tv": 900,
  "api.mdblist.com": 900,
};
/** a KV miss (every key after a deploy) and a KV write */
const KV_GET_MS = 100;
const KV_PUT_MS = 150;

const SHOW = series(5, 13);
const tmdb = fakeTmdbFetch({
  movies: { 603: MOVIE },
  tv: { 1396: SHOW },
  find: { tt0133093: { movie_results: [{ id: 603 }] }, tt0903747: { tv_results: [{ id: 1396 }] } },
});

const FANART_LOGO = "https://assets.fanart.tv/fanart/logo.png";
const FANART_BG = "https://assets.fanart.tv/fanart/background.jpg";
const LONG_CACHE = "private, max-age=86400, stale-while-revalidate=21600";
const SHORT_CACHE = `private, max-age=${PARTIAL_CACHE_S}`;

function remote(url: URL): Response | Promise<Response> {
  switch (url.hostname) {
    case "v3-cinemeta.strem.io": {
      if (url.pathname === "/meta/series/tt0903747.json") {
        const videos = imdbMirror(SHOW);
        return json({ meta: { videos, imdbRating: "9.5", tvdb_id: 81189, moviedb_id: 1396 } });
      }
      if (url.pathname === "/meta/movie/tt0133093.json") {
        return json({ meta: { imdbRating: "8.7", moviedb_id: 603 } });
      }
      return json({}, { status: 404 });
    }
    case "webservice.fanart.tv":
      return json({
        hdmovielogo: [{ url: FANART_LOGO, lang: "en", likes: "3" }],
        moviebackground: [{ url: FANART_BG, lang: "", likes: "2" }],
        hdtvlogo: [{ url: FANART_LOGO, lang: "en", likes: "3" }],
        showbackground: [{ url: FANART_BG, lang: "", likes: "2" }],
      });
    case "api.mdblist.com": {
      const imdb = url.pathname.includes("/movie/") ? 8.7 : 9.5;
      return json({
        ratings: [
          { source: "imdb", value: imdb },
          { source: "tomatoes", value: 87 },
        ],
        ids: {},
      });
    }
    default:
      return tmdb.fetch(url.href);
  }
}

interface Call {
  what: string;
  start: number;
  end: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** virtual time moves in small steps, so every chain of awaits keeps up with it */
async function advance(ms: number, until: () => boolean = () => false) {
  for (let t = 0; t < ms && !until(); t += 5) await vi.advanceTimersByTimeAsync(5);
}

async function setup(latency: Record<string, number> = {}) {
  const delays = { ...LATENCY, ...latency };
  let t0 = Date.now();
  const log: Call[] = [];
  const timed = async <T>(what: string, ms: number, work: () => T | Promise<T>): Promise<T> => {
    const start = Date.now() - t0;
    await sleep(ms);
    const out = await work();
    log.push({ what, start, end: Date.now() - t0 });
    return out;
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return timed(`${url.hostname}${url.pathname}`, delays[url.hostname] ?? 0, () => remote(url));
  });
  const h = harness({
    env: { TMDB_API_KEY: "tmdb-test", FANART_API_KEY: "fanart-test", MDBLIST_API_KEY: "mdb-test" },
  });
  const kv = h.env.kv;
  const get = kv.get.bind(kv);
  const put = kv.put.bind(kv);
  const short = (key: string) => key.split(":").slice(-3).join(":");
  kv.get = (key, type) => timed(`kv.get ${short(key)}`, KV_GET_MS, () => get(key, type));
  kv.put = (key, value, opts) =>
    timed(`kv.put ${short(key)}`, KV_PUT_MS, () => put(key, value, opts));
  const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS } });
  const exec = makeExecCtx();
  /** the response and when it arrived (virtual ms); background work runs to its end after */
  const request = async (path: string) => {
    log.length = 0;
    t0 = Date.now();
    let ms = -1;
    const pending = Promise.resolve(
      h.app.request(`${TEST_ORIGIN}/u/${addon.token}${path}`, {}, h.env, exec.ctx),
    ).then((res) => {
      ms = Date.now() - t0;
      return res;
    });
    await advance(10_000, () => ms >= 0);
    const res = await pending;
    const body = (res.ok ? await res.json() : { meta: {}, cacheMaxAge: 0 }) as {
      meta: Record<string, unknown>;
      cacheMaxAge: number;
    };
    await advance(10_000);
    await exec.flush();
    return { res, body, ms, calls: [...log].sort((a, b) => a.start - b.start) };
  };
  return { request };
}

beforeEach(() => {
  freshIsolate();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** the call graph, for a failing assertion's message */
const graph = (calls: Call[]) => calls.map((c) => `${c.start}–${c.end} ms ${c.what}`).join("\n");

describe("a cold tt meta (empty caches, slow remote services)", () => {
  it("answers a movie with art and ratings, the KV writes left to the background", async () => {
    const { request } = await setup();
    const { res, body, ms, calls } = await request("/meta/movie/tt0133093.json");
    expect(res.status, graph(calls)).toBe(200);
    expect(body.meta).toMatchObject({ name: "The Matrix", logo: FANART_LOGO, imdbRating: "8.7" });
    expect(res.headers.get("Cache-Control")).toBe(LONG_CACHE);
    // id lookup 1000 (2 KV reads + /find), /movie 400, then art and ratings side by side
    expect(ms, graph(calls)).toBeLessThanOrEqual(2600);
  });

  it("answers a series with its episodes, art and ratings, asking Cinemeta once", async () => {
    const { request } = await setup();
    const { res, body, ms, calls } = await request("/meta/series/tt0903747.json");
    expect(res.status, graph(calls)).toBe(200);
    expect(body.meta.videos).toHaveLength(5 * 13 + 2);
    expect(body.meta).toMatchObject({ logo: FANART_LOGO, imdbRating: "9.5" });
    expect(res.headers.get("Cache-Control")).toBe(LONG_CACHE);
    // the builder's Cinemeta answer (episodes) also gives art its TVDB id
    expect(
      calls.filter((c) => c.what.startsWith("v3-cinemeta")),
      graph(calls),
    ).toHaveLength(1);
    expect(ms, graph(calls)).toBeLessThanOrEqual(2900);
  });

  it("answers at once without late art, cached briefly, and in full next time", async () => {
    const { request } = await setup({ "webservice.fanart.tv": 5000 });
    const cold = await request("/meta/movie/tt0133093.json");
    expect(cold.res.status, graph(cold.calls)).toBe(200);
    expect(cold.body.meta).toMatchObject({ name: "The Matrix", imdbRating: "8.7" });
    expect(cold.body.meta.logo).not.toBe(FANART_LOGO);
    expect(cold.res.headers.get("Cache-Control")).toBe(SHORT_CACHE);
    expect(cold.body.cacheMaxAge).toBe(PARTIAL_CACHE_S);
    expect(cold.ms).toBeLessThan(META_TIMEOUT_MS);
    const warm = await request("/meta/movie/tt0133093.json");
    expect(warm.body.meta.logo).toBe(FANART_LOGO);
    expect(warm.res.headers.get("Cache-Control")).toBe(LONG_CACHE);
  });

  it("answers a build slower than 3 s before the deadline, without what did not fit", async () => {
    // /find and /movie take 1.6 s each: built at 3.4 s, the enrichers get what is left
    const { request } = await setup({ "api.themoviedb.org": 1600 });
    const cold = await request("/meta/movie/tt0133093.json");
    expect(cold.res.status, graph(cold.calls)).toBe(200);
    expect(cold.body.meta).toMatchObject({ id: "tt0133093", name: "The Matrix" });
    expect(cold.res.headers.get("Cache-Control")).toBe(SHORT_CACHE);
    expect(cold.ms).toBeLessThan(META_TIMEOUT_MS);
    const warm = await request("/meta/movie/tt0133093.json");
    expect(warm.body.meta).toMatchObject({ logo: FANART_LOGO, imdbRating: "8.7" });
    expect(warm.res.headers.get("Cache-Control")).toBe(LONG_CACHE);
  });

  it("404s only when nothing is built by the deadline, and finishes it for the next request", async () => {
    const { request } = await setup({ "api.themoviedb.org": 2100 });
    const cold = await request("/meta/movie/tt0133093.json");
    expect(cold.res.status, graph(cold.calls)).toBe(404);
    expect(cold.ms).toBe(META_TIMEOUT_MS);
    const warm = await request("/meta/movie/tt0133093.json");
    expect(warm.res.status).toBe(200);
    expect(warm.calls.some((c) => c.what.includes("themoviedb"))).toBe(false);
  });

  it("404s an id TMDB does not know as soon as /find says so", async () => {
    const { request } = await setup();
    const { res, ms, calls } = await request("/meta/movie/tt9999999.json");
    expect(res.status, graph(calls)).toBe(404);
    expect(ms).toBeLessThan(1000);
  });
});
