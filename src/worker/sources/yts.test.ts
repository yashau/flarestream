import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { parseRelease } from "../engine/title.ts";
import { json } from "./fetch-mock.ts";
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
import { mapYtsMovies, ytsReleaseTitle, type YtsMovie } from "./yts.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const H1 = "A".repeat(40);
const H2 = "B".repeat(40);

const matrix = (torrents: YtsMovie["torrents"], imdb = "tt0133093"): YtsMovie => ({
  imdb_code: imdb,
  title: "The Matrix",
  title_english: "The Matrix",
  year: 1999,
  torrents,
});
const torrent = (hash: string, over: Record<string, unknown> = {}) => ({
  hash,
  quality: "1080p",
  type: "bluray",
  is_repack: "0",
  video_codec: "x264",
  bit_depth: "8",
  audio_channels: "5.1",
  seeds: 100,
  peers: 20,
  size: "2.06 GB",
  size_bytes: 2_211_908_157,
  ...over,
});
const ok = (movies: YtsMovie[] | undefined) =>
  json({
    status: "ok",
    status_message: "Query was successful",
    data: { movie_count: movies?.length ?? 0, limit: 5, page_number: 1, movies },
  });

describe("yts mapping", () => {
  it("builds release names the engine parser reads", () => {
    const title = ytsReleaseTitle(matrix([]), torrent(H1));
    expect(title).toBe("The Matrix 1999 1080p BluRay x264 5.1-YTS");
    expect(parseRelease(title)).toMatchObject({
      title: "The Matrix",
      year: 1999,
      resolution: "1080p",
      source: "bluray",
      codec: "avc",
      group: "YTS",
    });
    const web = ytsReleaseTitle(
      matrix([]),
      torrent(H1, {
        quality: "2160p",
        type: "web",
        video_codec: "x265",
        bit_depth: "10",
        is_repack: "1",
      }),
    );
    expect(web).toBe("The Matrix 1999 2160p REPACK WEBRip x265 10bit 5.1-YTS");
    expect(parseRelease(web)).toMatchObject({
      resolution: "2160p",
      source: "webrip",
      codec: "hevc",
      visual: ["10bit"],
      group: "YTS",
    });
  });

  it("maps torrents, skipping bad hashes and other films", () => {
    const out = mapYtsMovies(
      [
        matrix([
          torrent(H1),
          torrent("nope"),
          torrent(H2, { quality: "720p", seeds: "7", size_bytes: 0 }),
        ]),
        matrix([torrent("C".repeat(40))], "tt0234215"),
      ],
      "tt0133093",
    );
    expect(out).toEqual([
      {
        infoHash: "a".repeat(40),
        title: "The Matrix 1999 1080p BluRay x264 5.1-YTS",
        sizeBytes: 2_211_908_157,
        seeders: 100,
        origin: "YTS",
        magnet: null,
        downloadUrl: null,
      },
      expect.objectContaining({ infoHash: "b".repeat(40), seeders: 7, sizeBytes: null }),
    ]);
  });
});

describe("yts source", () => {
  it("asks by IMDb id through ctx.fetch and caches the answer", async () => {
    const { ctx, calls } = testContext(() => ok([matrix([torrent(H1), torrent(H2)])]));
    const source = createSource(spec("yts", { url: "https://yts.example/" }), ctx);
    const res = await source.search(movieMeta, movieReq, signal());
    expect(res.map((r) => r.infoHash)).toEqual(["a".repeat(40), "b".repeat(40)]);
    expect(calls).toHaveLength(1);
    const url = calls[0]?.url;
    expect(`${url?.origin}${url?.pathname}`).toBe("https://yts.example/api/v2/list_movies.json");
    expect(url?.searchParams.get("query_term")).toBe("tt0133093");
    await source.search(movieMeta, movieReq, signal());
    expect(calls).toHaveLength(1);
  });

  it("uses the documented API host by default", async () => {
    const { ctx, calls } = testContext(() => ok(undefined));
    const res = await createSource(spec("yts"), ctx).search(movieMeta, movieReq, signal());
    expect(res).toEqual([]);
    expect(calls[0]?.url.origin).toBe("https://movies-api.accel.li");
  });

  it("skips series and films without an IMDb id", async () => {
    const { ctx, calls } = testContext(() => ok([]));
    const source = createSource(spec("yts"), ctx);
    expect(await source.search(seriesMeta, seriesReq, signal())).toEqual([]);
    const noId = { ...movieReq, imdbId: null };
    expect(await source.search({ ...movieMeta, imdbId: null }, noId, signal())).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("throws readable errors without the URL", async () => {
    const { ctx } = testContext((req) =>
      req.url.hostname === "down.example"
        ? new Response("busy", { status: 503 })
        : json({ status: "error", status_message: "Bad query see https://yts.example/x" }),
    );
    const bad = await createSource(spec("yts", { url: "https://yts.example" }), ctx)
      .search(movieMeta, movieReq, signal())
      .then(
        () => "no error",
        (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
      );
    expect(bad).toContain("YTS error: Bad query see");
    expect(bad).not.toContain("https://");
    const down = await createSource(spec("yts", { url: "https://down.example" }), ctx)
      .search(movieMeta, movieReq, signal())
      .then(
        () => "no error",
        (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
      );
    expect(down).toContain("HTTP 503");
    expect(down).not.toContain("query_term");
  });

  it("rejects invalid settings", () => {
    const { ctx } = testContext(() => ok([]));
    expect(() => createSource(spec("yts", { url: "ftp://x" }), ctx)).toThrow(/invalid yts/);
  });
});
