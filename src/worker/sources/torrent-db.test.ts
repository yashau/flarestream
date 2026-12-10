import { SOURCE_CONFIG_SCHEMAS } from "@shared/sources.ts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { json } from "./fetch-mock.ts";
import { sourceTimeoutMs } from "./load.ts";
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
import { mapTorrentDbItems, selectTorrentDbEpisode, type TorrentDbItem } from "./torrent-db.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const URL_CONFIG = { url: "https://hashdb.example.com/" };
const H = (c: string) => c.repeat(40);

// trimmed from real answers (media info and source tags removed)
const FILM: TorrentDbItem[] = [
  {
    hash: H("a"),
    name: "The.Matrix.1999.2160p.UHD.BluRay.Remux.HDR.HEVC.DTS-HD.MA.5.1-GROUP.mkv",
    size: 57_728_023_559,
    seeders: 0,
    files: [
      {
        p: "/The.Matrix.1999.2160p.UHD.BluRay.Remux.HDR.HEVC.DTS-HD.MA.5.1-GROUP.mkv",
        i: 0,
        s: 57_728_023_559,
        n: "The.Matrix.1999.2160p.UHD.BluRay.Remux.HDR.HEVC.DTS-HD.MA.5.1-GROUP.mkv",
        sid: "*",
      },
    ],
  },
  {
    hash: H("B"),
    name: "noname",
    size: -1,
    seeders: 0,
    files: [
      {
        p: "The.Matrix.1999.BDRip.x264.AC3.1080p..mkv",
        i: 0,
        s: 3_650_722_304,
        n: "The.Matrix.1999.BDRip.x264.AC3.1080p..mkv",
        sid: "tt0133093",
      },
    ],
  },
  {
    hash: H("c"),
    name: "The.Matrix.1999.Remastered.2160p.BluRay.x265.10bit.DTS-GROUP.mkv",
    size: 27_889_912_088,
    seeders: 12,
    files: [
      { p: "/x.md5", i: -1, s: 112, n: "x.md5", sid: "*" },
      { p: "/x.mkv", i: 1, s: 27_889_905_291, n: "x.mkv", sid: "tt0133093" },
    ],
  },
  { hash: H("d"), name: "The Matrix - SweSubed", size: -1, seeders: 0, files: [] },
  { hash: "https://debrid.example/job?id=1", name: "The Matrix 1999 1080p", size: 1, files: [] },
  { hash: H("e"), name: "Magnet", size: -1, seeders: 0, files: [] },
];

const SHOW: TorrentDbItem[] = [
  {
    hash: H("1"),
    name: "Breaking.Bad.S01.1080p.NF.WEB-DL.DDP5.1.H.264-GROUP",
    size: 20_000_000_000,
    seeders: 4,
    files: [
      { n: "Breaking.Bad.S01E01.mkv", i: 0, s: 3e9, sid: "tt0903747:1:1" },
      { n: "Breaking.Bad.S01E02.mkv", i: 1, s: 3e9, sid: "tt0903747:1:2" },
      { n: "sample.mkv", i: 2, s: 1e6, sid: "*" },
    ],
  },
  {
    hash: H("2"),
    name: "Breaking.Bad.S01E01.720p.HDTV.x264-GROUP",
    size: 1_000_000_000,
    seeders: 0,
    files: [{ n: "Breaking.Bad.S01E01.720p.HDTV.x264-GROUP.mkv", i: -1, sid: "tt0903747:1:1" }],
  },
  {
    hash: H("3"),
    name: "Breaking.Bad.S05E12.HDTV.x264-GROUP",
    size: 400_000_000,
    seeders: 3,
    files: [{ n: "Breaking.Bad.S05E12.HDTV.x264-GROUP.mkv", i: 0, sid: "tt0903747:5:12" }],
  },
  { hash: H("4"), name: "Breaking Bad Season 1 S01 720p BluRay", size: 9e9, files: [] },
  {
    hash: H("5"),
    name: "Breaking.Bad.S01-S05.1080p.BluRay",
    size: 2e11,
    files: [{ n: "Breaking.Bad.S03E08.mkv", i: 0, sid: "*" }],
  },
  {
    hash: H("6"),
    name: "Breaking.Bad.Doubled",
    size: 2e9,
    files: [
      { n: "a/S01E01.mkv", i: 0, sid: "tt0903747:1:1" },
      { n: "b/S01E01.mkv", i: 4, sid: "tt0903747:1:1" },
    ],
  },
  // no file names an episode: judged by title
  { hash: H("7"), name: "Breaking.Bad.S05E12.Rabid.Dog.1080p.WEB-DL", size: 2e9, files: [] },
  { hash: H("8"), name: "Breaking Bad [2008-2013]", size: 9e10, files: [] },
];

const answer = (items: TorrentDbItem[]) => json({ data: { items, total_items: items.length } });

describe("torrent-db mapping", () => {
  it("maps film items: placeholder names, unknown sizes and seeders, the film's file", () => {
    const out = mapTorrentDbItems(FILM, "tt0133093").map((e) => e.result);
    expect(out.map((r) => r.infoHash)).toEqual([H("a"), H("b"), H("c"), H("d")]);
    expect(out[0]).toEqual({
      infoHash: H("a"),
      title: "The.Matrix.1999.2160p.UHD.BluRay.Remux.HDR.HEVC.DTS-HD.MA.5.1-GROUP.mkv",
      sizeBytes: 57_728_023_559,
      seeders: null,
      origin: "TorrentDB",
      magnet: null,
      downloadUrl: null,
    });
    expect(out[1]).toMatchObject({
      title: "The.Matrix.1999.BDRip.x264.AC3.1080p..mkv",
      sizeBytes: 3_650_722_304,
      fileIdx: 0,
    });
    expect(out[2]).toMatchObject({ seeders: 12, fileIdx: 1, sizeBytes: 27_889_912_088 });
    expect(out[3]).toMatchObject({ title: "The Matrix - SweSubed", sizeBytes: null });
    expect(out[3]).not.toHaveProperty("fileIdx");
  });

  it("keeps the episode, packs naming it and untagged torrents whose titles may hold it", () => {
    const entries = mapTorrentDbItems(SHOW, "tt0903747");
    const ep = selectTorrentDbEpisode(entries, 1, 1);
    expect(ep.map((r) => [r.infoHash, r.fileIdx])).toEqual([
      [H("1"), 0],
      [H("2"), undefined],
      [H("4"), undefined],
      [H("5"), undefined],
      [H("6"), undefined],
      [H("8"), undefined],
    ]);
    expect(selectTorrentDbEpisode(entries, 1, 2).map((r) => [r.infoHash, r.fileIdx])).toEqual([
      [H("1"), 1],
      [H("4"), undefined],
      [H("5"), undefined],
      [H("8"), undefined],
    ]);
    // anime-style numbering: the request's absolute episode number reaches "Show - 58"
    const anime = mapTorrentDbItems(
      [{ hash: H("9"), name: "[Group] Breaking Bad - 58 [1080p]" }],
      "tt0903747",
    );
    expect(selectTorrentDbEpisode(anime, 5, 12)).toEqual([]);
    expect(selectTorrentDbEpisode(anime, 5, 12, { absoluteEpisode: 58 })).toHaveLength(1);
  });
});

describe("torrent-db source", () => {
  it("asks for a film by IMDb id through ctx.fetch and caches the answer", async () => {
    const { ctx, calls } = testContext(() => answer(FILM));
    const source = createSource(spec("torrent-db", URL_CONFIG), ctx);
    const res = await source.search(movieMeta, movieReq, signal());
    expect(res).toHaveLength(4);
    expect(calls).toHaveLength(1);
    const url = calls[0]?.url;
    expect(`${url?.origin}${url?.pathname}`).toBe("https://hashdb.example.com/v0/torrents");
    expect(url?.searchParams.get("sid")).toBe("tt0133093");
    expect(calls[0]?.headers.get("user-agent")).toContain("FlareStream");
    await source.search(movieMeta, movieReq, signal());
    expect(calls).toHaveLength(1);
  });

  it("asks once per show and serves every episode from that list", async () => {
    const { ctx, calls } = testContext(() => answer(SHOW));
    const source = createSource(spec("torrent-db", URL_CONFIG), ctx);
    const one = await source.search(seriesMeta, { ...seriesReq, season: 5, episode: 12 }, signal());
    expect(one.map((r) => r.infoHash)).toEqual([H("3"), H("5"), H("7"), H("8")]);
    expect(calls[0]?.url.searchParams.get("sid")).toBe(seriesMeta.imdbId);
    await source.search(seriesMeta, { ...seriesReq, season: 1, episode: 1 }, signal());
    expect(calls).toHaveLength(1);
  });

  it("skips requests without an IMDb id or an episode", async () => {
    const { ctx, calls } = testContext(() => answer([]));
    const source = createSource(spec("torrent-db", URL_CONFIG), ctx);
    const noId = { ...movieReq, imdbId: null };
    expect(await source.search({ ...movieMeta, imdbId: null }, noId, signal())).toEqual([]);
    const noEp = { ...seriesReq, season: null, episode: null };
    expect(await source.search(seriesMeta, noEp, signal())).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("fails readably without the URL, and pauses on a refusal", async () => {
    let status = 500;
    const { ctx, calls } = testContext(() =>
      json({ error: { code: "INTERNAL", message: "boom" } }, status),
    );
    const source = createSource(spec("torrent-db", URL_CONFIG), ctx);
    const message = () =>
      source.search(movieMeta, movieReq, signal()).then(
        () => "no error",
        (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
      );
    const down = await message();
    expect(down).toContain("hashdb.example.com");
    expect(down).toContain("HTTP 500");
    expect(down).not.toContain("sid=");
    expect(down).not.toContain("https://");
    status = 429;
    expect(await message()).toContain("paused");
    const before = calls.length;
    expect(await message()).toContain("paused");
    expect(calls).toHaveLength(before);
  });

  it("waits up to 15 s by default (a show's list is large), or the configured timeout", () => {
    expect(sourceTimeoutMs({ kind: "torrent-db", config: URL_CONFIG })).toBe(15_000);
    expect(sourceTimeoutMs({ kind: "torrent-db", config: { timeoutMs: 3_000 } })).toBe(3_000);
    expect(sourceTimeoutMs({ kind: "yts", config: {} })).toBe(8_000);
    const schema = SOURCE_CONFIG_SCHEMAS["torrent-db"];
    expect(schema.shape.timeoutMs.description).toContain("default 15000");
    expect(schema.safeParse({ url: URL_CONFIG.url, timeoutMs: 20_000 }).success).toBe(false);
  });

  it("rejects an odd answer and settings without a URL", async () => {
    const { ctx } = testContext(() => json({ items: [] }));
    await expect(
      createSource(spec("torrent-db", URL_CONFIG), ctx).search(movieMeta, movieReq, signal()),
    ).rejects.toThrow(/odd answer/);
    expect(() => createSource(spec("torrent-db"), ctx)).toThrow(/invalid torrent-db/);
    expect(() => createSource(spec("torrent-db", { url: "ftp://x" }), ctx)).toThrow(
      /invalid torrent-db/,
    );
  });
});
