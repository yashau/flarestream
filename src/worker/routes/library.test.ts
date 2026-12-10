import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { ATTRIBUTION_LINKS } from "../browse/attribution.ts";
import type { EngineApi } from "../core/types.ts";
import { engine } from "../engine/index.ts";
import { MAP_SUBREQUESTS_PER_PAGE } from "../library/mapping.ts";
import { memoParse, PARSE_MEMO_MAX } from "./library.ts";
import { deployScoped } from "../lib/deploy-cache.ts";
import { loadLibrary } from "../sources/debrid-library.ts";
import { createConnectionPool, pooledCache } from "../sources/pool.ts";
import { json, mockFetch, type RecordedRequest } from "../sources/fetch-mock.ts";
import { API_KEY, harness, seedAccount, seedAddon, TEST_ORIGIN } from "./test-fakes.ts";

const O = TEST_ORIGIN;
const H1 = "1".repeat(40);
const H2 = "2".repeat(40);
const H3 = "3".repeat(40);

afterEach(() => {
  vi.unstubAllGlobals();
});

const MYLIST = [
  {
    hash: H1,
    name: "The.Matrix.1999.2160p.UHD.BluRay",
    size: 9e9,
    created_at: "2026-11-01T00:00:00Z",
  },
  { hash: H2, name: "Obscure.Film.1971.1080p", size: 2e9, created_at: "2026-12-01T00:00:00Z" },
  {
    hash: H3,
    name: "[Grp] Some Anime - 02 (1080p)",
    size: 5e8,
    created_at: "2026-10-01T00:00:00Z",
  },
].map((t) => ({ ...t, download_finished: true, download_present: true }));

/** TorBox mylist + TMDB (The Matrix known, everything else unknown); Kitsu knows nothing */
function routes(): RecordedRequest[] {
  return mockFetch((req) => {
    const p = req.url.pathname;
    if (p.endsWith("/torrents/mylist")) return json({ success: true, data: MYLIST });
    if (p === "/3/search/movie" && req.url.searchParams.get("query") === "The Matrix") {
      return json({
        results: [
          { id: 603, title: "The Matrix", release_date: "1999-03-31", poster_path: "/m.jpg" },
        ],
      });
    }
    if (p.startsWith("/3/search/")) return json({ results: [] });
    if (p === "/3/movie/603/external_ids") return json({ imdb_id: "tt0133093" });
    if (p.endsWith("/anime")) return json({ data: [] });
    return new Response("unexpected", { status: 500 });
  });
}

const setup = async (filters = DEFAULT_FILTERS) => {
  const h = harness({ deps: { engine } });
  const addon = await seedAddon(h.repo, { filters });
  return { h, addon, base: `/u/${addon.token}` };
};

describe("memoParse", () => {
  it("parses each library name once per engine and isolate, and starts over at the cap", () => {
    let calls = 0;
    const counting: EngineApi = {
      ...engine,
      parseRelease: (name) => {
        calls++;
        return engine.parseRelease(name);
      },
    };
    const parse = memoParse(counting);
    expect(parse("Some.Film.2001.1080p")).toBe(memoParse(counting)("Some.Film.2001.1080p"));
    expect(calls).toBe(1);
    for (let i = 0; i < PARSE_MEMO_MAX; i++) parse(`Film${i}.2001`);
    parse("Some.Film.2001.1080p");
    expect(calls).toBe(PARSE_MEMO_MAX + 2);
  });
});

describe("library catalog route", () => {
  it("lists the library newest first, mapped titles by IMDb id, and caches lookups", async () => {
    const calls = routes();
    const { h, base } = await setup();
    const res = await h.call(`${base}/catalog/movie/fslib-library.json`, {}, O);
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const body = (await res.json()) as { metas: { id: string; name: string; poster?: string }[] };
    expect(body.metas.map((m) => [m.id, m.name, m.poster ?? null])).toEqual([
      ["fslib:obscure-film.1971", "Obscure Film", `${O}/library-poster.png`],
      ["tt0133093", "The Matrix", "https://image.tmdb.org/t/p/w342/m.jpg"],
    ]);
    expect(calls.filter((c) => c.url.pathname.endsWith("/torrents/mylist"))).toHaveLength(1);
    // no key in any KV key or value
    for (const [k, v] of h.env.kv.store) expect(`${k}${v.value}`).not.toContain(API_KEY);

    const before = calls.length;
    const again = await h.call(`${base}/catalog/movie/fslib-library.json`, {}, O);
    expect(((await again.json()) as { metas: unknown[] }).metas).toEqual(body.metas);
    expect(calls.length).toBe(before);
  });

  it("reads the listing the stream source cached (time-stamped entry), without a provider call", async () => {
    const calls = routes();
    const { h, base } = await setup();
    const listing = pooledCache(deployScoped(h.env).CACHE, createConnectionPool(1));
    await loadLibrary({ provider: "torbox", apiKey: API_KEY }, listing, {});
    expect(calls.filter((c) => c.url.pathname.endsWith("/torrents/mylist"))).toHaveLength(1);
    const res = await h.call(`${base}/catalog/movie/fslib-library.json`, {}, O);
    const body = (await res.json()) as { metas: { name: string }[] };
    expect(body.metas.map((m) => m.name)).toEqual(["Obscure Film", "The Matrix"]);
    expect(calls.filter((c) => c.url.pathname.endsWith("/torrents/mylist"))).toHaveLength(1);
  });

  it("filters by search and pages with skip", async () => {
    routes();
    const { h, base } = await setup();
    const found = await h.call(`${base}/catalog/movie/fslib-library/search=matrix.json`, {}, O);
    expect(((await found.json()) as { metas: { id: string }[] }).metas.map((m) => m.id)).toEqual([
      "tt0133093",
    ]);
    const past = await h.call(`${base}/catalog/movie/fslib-library/skip=100.json`, {}, O);
    expect(await past.json()).toEqual({ metas: [], cacheMaxAge: 120 });
  });

  it("is empty when the addon switches the catalog off, without touching the debrid account", async () => {
    const calls = routes();
    const { h, base } = await setup({ ...DEFAULT_FILTERS, libraryCatalog: false });
    const res = await h.call(`${base}/catalog/series/fslib-library.json`, {}, O);
    expect(((await res.json()) as { metas: unknown[] }).metas).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("answers an unknown catalog with an empty list and an unknown token with 404", async () => {
    routes();
    const { h, base } = await setup();
    const other = await h.call(`${base}/catalog/movie/other.json`, {}, O);
    expect(((await other.json()) as { metas: unknown[] }).metas).toEqual([]);
    const unknown = await h.call(`/u/${"x".repeat(43)}/catalog/movie/fslib-library.json`, {}, O);
    expect(unknown.status).toBe(404);
  });

  it("serves meta and streams for an unmapped series item from the torrent's files", async () => {
    routes();
    const { h, base } = await setup();
    h.integ.availability.mockImplementation(
      async (hashes: string[]) =>
        new Map(
          hashes.map((hash) => [
            hash,
            {
              cached: true,
              files: [{ id: "4", name: "[Grp] Some Anime - 02 (1080p).mkv", sizeBytes: 5e8 }],
            },
          ]),
        ),
    );
    const cat = await h.call(`${base}/catalog/series/fslib-library.json`, {}, O);
    expect(((await cat.json()) as { metas: { id: string }[] }).metas.map((m) => m.id)).toEqual([
      "fslib:some-anime",
    ]);
    const meta = await h.call(`${base}/meta/series/fslib:some-anime.json`, {}, O);
    expect(meta.status).toBe(200);
    const m = (await meta.json()) as { meta: { name: string; videos: { id: string }[] } };
    expect(m.meta.name).toBe("Some Anime");
    expect(m.meta.videos.map((v) => v.id)).toEqual(["fslib:some-anime:s1e2"]);

    const streams = await h.call(`${base}/stream/series/fslib:some-anime:s1e2.json`, {}, O);
    const s = (await streams.json()) as { streams: { url: string; name: string }[] };
    expect(s.streams.map((x) => x.url)).toEqual([
      `${O}${base}/play/${H3}/${encodeURIComponent("[Grp] Some Anime - 02 (1080p).mkv")}?s=1&e=2&f=4`,
    ]);
    // the normal pipeline never ran for an fslib id
    expect(h.integ.search).not.toHaveBeenCalled();
  });

  it("streams every file of an unmapped movie and 404s unknown items", async () => {
    routes();
    const { h, base } = await setup();
    const movie = await h.call(`${base}/stream/movie/fslib:obscure-film.1971.json`, {}, O);
    const s = (await movie.json()) as { streams: { url: string }[] };
    expect(s.streams).toHaveLength(1);
    expect(s.streams[0]?.url).toContain(`/play/${H2}/`);
    const meta = await h.call(`${base}/meta/movie/fslib:obscure-film.1971.json`, {}, O);
    const metaBody = (await meta.json()) as {
      meta: { behaviorHints: unknown; poster?: string; links?: unknown };
    };
    expect(metaBody.meta.behaviorHints).toEqual({ defaultVideoId: "fslib:obscure-film.1971" });
    expect(metaBody.meta.links).toEqual(ATTRIBUTION_LINKS);
    expect(metaBody.meta.poster).toBe(`${O}/library-poster.png`);
    const gone = await h.call(`${base}/meta/movie/fslib:not-here.2000.json`, {}, O);
    expect(gone.status).toBe(404);
    const none = await h.call(`${base}/stream/movie/fslib:not-here.2000.json`, {}, O);
    expect(((await none.json()) as { streams: unknown[] }).streams).toEqual([]);
  });

  it("keeps a 300-torrent page inside the subrequest budget, then serves it from KV alone", async () => {
    let n = 0;
    const big = Array.from({ length: 300 }, (_, i) => ({
      hash: (i + 1).toString(16).padStart(40, "0"),
      name: `Film Number ${i}.${1950 + (i % 70)}.1080p`,
      size: 1,
      created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
      download_finished: true,
      download_present: true,
    }));
    const calls = mockFetch((req) => {
      const p = req.url.pathname;
      if (p.endsWith("/torrents/mylist")) return json({ success: true, data: big });
      if (p.startsWith("/3/search/")) {
        const q = req.url.searchParams.get("query") ?? "";
        return json({ results: [{ id: ++n, title: q, release_date: "2001-01-01" }] });
      }
      return json({ imdb_id: `tt${1000 + ++n}` });
    });
    const { h, base } = await setup();
    const page = async () => {
      const before = calls.length;
      const res = await h.call(`${base}/catalog/movie/fslib-library.json`, {}, O);
      const metas = ((await res.json()) as { metas: { id: string }[] }).metas;
      return { metas, fetches: calls.length - before };
    };
    const first = await page();
    expect(first.metas).toHaveLength(100);
    expect(first.fetches).toBeLessThanOrEqual(1 + MAP_SUBREQUESTS_PER_PAGE);
    // newest first: the first lookups went to the top of the page
    expect(first.metas.slice(0, 10).every((m) => m.id.startsWith("tt"))).toBe(true);
    let last = first;
    for (let i = 0; i < 10 && last.fetches > 0; i++) last = await page();
    expect(last.metas.every((m) => m.id.startsWith("tt"))).toBe(true);
    expect((await page()).fetches).toBe(0);
  });

  it("lists a Real-Debrid series pack's selected files as episodes (torrents/info, cached)", async () => {
    const calls = mockFetch((req) => {
      const p = req.url.pathname;
      if (p === "/rest/1.0/torrents") {
        return json([
          {
            id: "RDPACK",
            hash: H1,
            filename: "Rare.Show.S01.1080p",
            bytes: 9,
            status: "downloaded",
          },
        ]);
      }
      if (p === "/rest/1.0/torrents/info/RDPACK") {
        return json({
          files: [
            { id: 1, path: "/Rare.Show.S01/Rare.Show.S01E01.1080p.mkv", bytes: 5e8, selected: 1 },
            { id: 2, path: "/Rare.Show.S01/Rare.Show.S01E02.1080p.mkv", bytes: 5e8, selected: 1 },
            { id: 3, path: "/Rare.Show.S01/sample.mkv", bytes: 1, selected: 0 },
          ],
        });
      }
      return new Response("unexpected", { status: 500 });
    });
    const h = harness({ deps: { engine } });
    await seedAccount(h.repo, { provider: "realdebrid", name: "RD", maxAddons: 1 });
    const addon = await seedAddon(h.repo);
    const base = `/u/${addon.token}`;
    const meta = await h.call(`${base}/meta/series/fslib:rare-show.json`, {}, O);
    const m = (await meta.json()) as { meta: { videos: { id: string }[] } };
    expect(m.meta.videos.map((v) => v.id)).toEqual([
      "fslib:rare-show:s1e1",
      "fslib:rare-show:s1e2",
    ]);
    const res = await h.call(`${base}/stream/series/fslib:rare-show:s1e2.json`, {}, O);
    const s = (await res.json()) as { streams: { url: string }[] };
    expect(s.streams.map((x) => x.url)).toEqual([
      `${O}${base}/play/${H1}/Rare.Show.S01E02.1080p.mkv?s=1&e=2&f=2`,
    ]);
    expect(calls.filter((c) => c.url.pathname.includes("/torrents/info/"))).toHaveLength(1);
    expect(h.integ.availability).not.toHaveBeenCalled();
  });

  it("records a library read failure and answers an empty catalog", async () => {
    mockFetch(() => new Response("down", { status: 503 }));
    const { h, base } = await setup();
    const res = await h.call(`${base}/catalog/movie/fslib-library.json`, {}, O);
    expect(((await res.json()) as { metas: unknown[] }).metas).toEqual([]);
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=60");
    const err = h.repo.events.find((e) => e.kind === "error");
    expect(err?.detail).toMatch(/^library: /);
    expect(err?.detail).not.toContain(API_KEY);
  });
});

describe("admin library mapping diagnostics", () => {
  it("shows how each item was read, what TMDB was asked and answered, and the decision", async () => {
    routes();
    const { h, addon } = await setup();
    const res = await h.call(`/api/addons/${addon.id}/library-mapping?type=movie`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(API_KEY);
    expect(text).not.toContain("tmdb-secret");
    const body = JSON.parse(text) as {
      tmdb: string;
      total: number;
      items: {
        title: string;
        year: number | null;
        known: unknown;
        lookup: {
          decision: string;
          searches: { query: string; year: number | null; results: number }[];
        } | null;
      }[];
    };
    expect([body.tmdb, body.total]).toEqual(["configured", 2]);
    expect(
      body.items.map((i) => [
        i.title,
        i.year,
        i.lookup?.decision,
        i.lookup?.searches.map((s) => [s.query, s.year, s.results]),
      ]),
    ).toEqual([
      [
        "Obscure Film",
        1971,
        "no match",
        [
          ["Obscure Film", 1971, 0],
          ["Obscure Film", null, 0],
        ],
      ],
      ["The Matrix", 1999, "match", [["The Matrix", 1999, 1]]],
    ]);
    // nothing is saved: the catalog still looks the titles up itself
    const after = await h.call(`/api/addons/${addon.id}/library-mapping?type=movie`);
    const again = (await after.json()) as { items: { known: unknown }[] };
    expect(again.items.map((i) => i.known)).toEqual([null, null]);
    expect((await h.call("/api/addons/nope/library-mapping")).status).toBe(404);
  });
});
