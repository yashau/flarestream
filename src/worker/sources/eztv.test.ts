import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { SourceCache } from "../core/types.ts";
import {
  EZTV_HEAD_TTL_S,
  EZTV_MAX_PAGES,
  EZTV_PAGE_SIZE,
  EZTV_PAGES_AT_ONCE,
  EZTV_TAIL_TTL_S,
  filterEztvEpisode,
  mapEztvTorrent,
  type EztvTorrent,
} from "./eztv.ts";
import { json, type RecordedRequest } from "./fetch-mock.ts";
import { createSource } from "./registry.ts";
import {
  movieMeta,
  movieReq,
  seriesMeta,
  seriesReq,
  signal,
  spec,
  testContext,
} from "./source-testing.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const hash = (n: number) => n.toString(16).padStart(40, "0");
const row = (n: number, season: number, episode: number, title?: string): EztvTorrent => ({
  hash: hash(n),
  filename: `Breaking.Bad.S0${season}E0${episode}.720p.WEB.x264-GRP[eztv].mkv`,
  magnet_url: `magnet:?xt=urn:btih:${hash(n)}&dn=x`,
  title: title ?? `Breaking Bad S0${season}E0${episode} 720p WEB x264-GRP EZTV`,
  season: String(season),
  episode: String(episode),
  seeds: 12,
  size_bytes: "1000000",
});
const page = (torrents: EztvTorrent[] | undefined, total: number, n = 1) =>
  json({ imdb_id: "0903747", torrents_count: total, limit: EZTV_PAGE_SIZE, page: n, torrents });
const pageNo = (req: RecordedRequest) => Number(req.url.searchParams.get("page"));

/** `count` filler rows of other episodes (season 9) */
const filler = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => row(from + i, 9, 9));

describe("eztv mapping", () => {
  it("maps a torrent without the site's trailing tag", () => {
    expect(mapEztvTorrent(row(1, 2, 3))).toEqual({
      infoHash: hash(1),
      title: "Breaking Bad S02E03 720p WEB x264-GRP",
      sizeBytes: 1_000_000,
      seeders: 12,
      origin: "EZTV",
      magnet: null,
      downloadUrl: null,
      season: 2,
      episode: 3,
    });
    // hash from the magnet; title from the file name when the title is missing
    const fallback = mapEztvTorrent({ ...row(2, 2, 3), hash: "", title: null });
    expect(fallback).toMatchObject({
      infoHash: hash(2),
      title: "Breaking.Bad.S02E03.720p.WEB.x264-GRP.mkv",
    });
    expect(mapEztvTorrent({ ...row(3, 1, 1), hash: "bad", magnet_url: null })).toBeNull();
  });

  it("keeps the requested episode, its season's packs and complete packs", () => {
    const all = [
      row(1, 2, 3),
      row(2, 2, 4),
      row(3, 2, 0, "Breaking Bad S02 1080p BluRay x264-GRP EZTV"),
      row(4, 3, 3),
      row(5, 0, 0, "Breaking Bad Complete Series 1080p EZTV"),
    ].map((t) => mapEztvTorrent(t));
    const kept = filterEztvEpisode(
      all.filter((r) => r !== null),
      2,
      3,
    );
    expect(kept.map((r) => r.infoHash)).toEqual([hash(1), hash(3), hash(5)]);
    expect(kept[0]).not.toHaveProperty("season");
  });
});

describe("eztv source", () => {
  it("asks by IMDb digits, stops after a short first page and caches the show", async () => {
    const { ctx, calls } = testContext(() => page([row(1, 2, 3), row(2, 2, 4)], 2));
    const source = createSource(spec("eztv", { url: "https://eztv.example/" }), ctx);
    const res = await source.search(seriesMeta, seriesReq, signal());
    expect(res.map((r) => r.infoHash)).toEqual([hash(1)]);
    expect(calls).toHaveLength(1);
    const url = calls[0]?.url;
    expect(`${url?.origin}${url?.pathname}`).toBe("https://eztv.example/api/get-torrents");
    expect(Object.fromEntries(url?.searchParams ?? [])).toEqual({
      imdb_id: "0903747",
      limit: "100",
      page: "1",
    });
    // another episode of the same show: from the cache
    const other = await source.search(seriesMeta, { ...seriesReq, episode: 4 }, signal());
    expect(other.map((r) => r.infoHash)).toEqual([hash(2)]);
    expect(calls).toHaveLength(1);
  });

  it("reads further pages up to the total, and no more than the page cap", async () => {
    const pages = [
      [row(1, 2, 3), ...filler(100, EZTV_PAGE_SIZE - 1)],
      [...filler(300, EZTV_PAGE_SIZE - 1), row(2, 2, 3)],
      filler(500, 10),
    ];
    const { ctx, calls } = testContext((req) => page(pages[pageNo(req) - 1], 210, pageNo(req)));
    const res = await createSource(spec("eztv"), ctx).search(seriesMeta, seriesReq, signal());
    expect(calls.map(pageNo).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(calls[0]?.url.origin).toBe("https://eztvx.to");
    expect(res.map((r) => r.infoHash)).toEqual([hash(1), hash(2)]);

    // a short page is the last one, whatever the total says
    const short = testContext(() => page(filler(0, 40), 900));
    await createSource(spec("eztv"), short.ctx).search(seriesMeta, seriesReq, signal());
    expect(short.calls).toHaveLength(1);

    // a huge show: at most EZTV_MAX_PAGES per search; the next search reads on from there
    const big = testContext((req) => page(filler(pageNo(req) * 1000, EZTV_PAGE_SIZE), 5000));
    const bigSource = createSource(spec("eztv"), big.ctx);
    await bigSource.search(seriesMeta, seriesReq, signal());
    expect(big.calls).toHaveLength(EZTV_MAX_PAGES);
    await bigSource.search(seriesMeta, seriesReq, signal());
    // pages are read EZTV_PAGES_AT_ONCE at a time, in parallel: the groups come in order,
    // the pages within a group in any order
    const next = big.calls.slice(EZTV_MAX_PAGES).map(pageNo);
    expect(next).toHaveLength(EZTV_MAX_PAGES);
    for (let i = 0; i < EZTV_MAX_PAGES; i += EZTV_PAGES_AT_ONCE) {
      const group = Array.from(
        { length: Math.min(EZTV_PAGES_AT_ONCE, EZTV_MAX_PAGES - i) },
        (_, j) => EZTV_MAX_PAGES + i + j + 1,
      );
      expect(new Set(next.slice(i, i + EZTV_PAGES_AT_ONCE))).toEqual(new Set(group));
    }
  });

  it("reads past older seasons: upload order is not season order (found on page 5)", async () => {
    // newest upload first: seasons 9, 8, then a bulk upload of season 1, then 7, then 2
    const seasonOf = [0, 9, 8, 1, 7, 2];
    const show = (n: number): EztvTorrent[] => {
      const rows = Array.from({ length: EZTV_PAGE_SIZE }, (_, i) =>
        row(n * 1000 + i, seasonOf[n] ?? 0, 1),
      );
      if (n === 5) rows[50] = row(2, 2, 3);
      return rows;
    };
    const ttls = new Map<string, { value: unknown; ttl: number }>();
    const cache: SourceCache = {
      get: async <T>(k: string) => (ttls.get(k)?.value as T | undefined) ?? null,
      put: async (k, value, ttl) => void ttls.set(k, { value: structuredClone(value), ttl }),
    };
    const { ctx, calls } = testContext((req) => page(show(pageNo(req)), 500, pageNo(req)), {
      cache,
    });
    const source = createSource(spec("eztv"), ctx);
    const s2 = await source.search(seriesMeta, seriesReq, signal());
    expect(s2.map((r) => r.infoHash)).toEqual([hash(2)]);
    expect(calls.map(pageNo).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);

    // page 1 is cached briefly, the deeper pages for hours
    const entries = [...ttls.entries()].sort((a, b) => a[1].ttl - b[1].ttl);
    expect(entries.map(([, e]) => e.ttl)).toEqual([EZTV_HEAD_TTL_S, EZTV_TAIL_TTL_S]);
    // when page 1 expires only page 1 is read again; the deep season is still there
    ttls.delete(entries[0]?.[0] ?? "");
    const again = await source.search(seriesMeta, seriesReq, signal());
    expect(again.map((r) => r.infoHash)).toEqual([hash(2)]);
    expect(calls.map(pageNo).slice(5)).toEqual([1]);
  });

  it("returns nothing for unknown shows, films and requests without an IMDb id", async () => {
    const { ctx, calls } = testContext(() => page(undefined, 0));
    const source = createSource(spec("eztv"), ctx);
    expect(await source.search(seriesMeta, seriesReq, signal())).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(await source.search(movieMeta, movieReq, signal())).toEqual([]);
    const noId = { ...seriesReq, imdbId: null };
    expect(await source.search({ ...seriesMeta, imdbId: null }, noId, signal())).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("throws readable errors without the URL", async () => {
    const { ctx } = testContext(() => new Response("<html>challenge</html>", { status: 200 }));
    const err = await createSource(spec("eztv"), ctx)
      .search(seriesMeta, seriesReq, signal())
      .then(
        () => "no error",
        (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
      );
    expect(err).toContain("invalid JSON");
    expect(err).not.toContain("imdb_id");
    expect(err).not.toContain("/api/");
  });
});
