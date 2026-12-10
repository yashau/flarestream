import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { SourceResult } from "../core/types.ts";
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
import { coversRequest, isTpbSentinel, mapTpbRows, tpbTitleQuery, type TpbRow } from "./tpb.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const H1 = "C".repeat(40);
const H2 = "D".repeat(40);
const row = (hash: string, name: string, over: Partial<TpbRow> = {}): TpbRow => ({
  id: "7058082",
  name,
  info_hash: hash,
  seeders: "634",
  size: "1722274049",
  category: "207",
  ...over,
});
const SENTINEL: TpbRow = {
  id: "0",
  name: "No results returned",
  info_hash: "0".repeat(40),
  seeders: "0",
  size: "0",
  category: "0",
};
const result = (title: string): SourceResult => ({
  infoHash: "e".repeat(40),
  title,
  sizeBytes: null,
  seeders: null,
  origin: "TPB",
  magnet: null,
  downloadUrl: null,
});

describe("tpb mapping", () => {
  it("maps rows and drops the sentinel, other categories and bad hashes", () => {
    expect(isTpbSentinel(SENTINEL)).toBe(true);
    const out = mapTpbRows([
      SENTINEL,
      row(H1, "The.Matrix.1999.1080p.BluRay.x264-GRP"),
      row(H2, "The Matrix OST", { category: "101" }),
      row("zz", "broken"),
      row(H2, "The Matrix 1999 720p", { seeders: "x", size: "0", category: "201" }),
    ]);
    expect(out).toEqual([
      {
        infoHash: "c".repeat(40),
        title: "The.Matrix.1999.1080p.BluRay.x264-GRP",
        sizeBytes: 1_722_274_049,
        seeders: 634,
        origin: "TPB",
        magnet: null,
        downloadUrl: null,
      },
      expect.objectContaining({ infoHash: "d".repeat(40), seeders: null, sizeBytes: null }),
    ]);
  });

  it("builds title queries with the year or SxxEyy", () => {
    expect(tpbTitleQuery({ ...movieMeta, title: "Mission: Impossible" }, movieReq)).toBe(
      "Mission Impossible 1999",
    );
    expect(tpbTitleQuery(seriesMeta, seriesReq)).toBe("Breaking Bad S02E03");
    expect(tpbTitleQuery({ ...movieMeta, title: " :: " }, movieReq)).toBeNull();
  });

  it("checks whether IMDb-id results cover an episode", () => {
    expect(coversRequest([], movieReq)).toBe(false);
    expect(coversRequest([result("Anything")], movieReq)).toBe(true);
    expect(coversRequest([result("Breaking Bad S01E01 720p")], seriesReq)).toBe(false);
    expect(coversRequest([result("Breaking Bad S02E03 720p")], seriesReq)).toBe(true);
    expect(coversRequest([result("Breaking.Bad.S02.1080p.BluRay")], seriesReq)).toBe(true);
    expect(coversRequest([result("Breaking Bad Season 2 Complete")], seriesReq)).toBe(true);
  });
});

describe("tpb source", () => {
  it("films: the IMDb id is enough when it finds something; answers are cached", async () => {
    const { ctx, calls } = testContext(() => json([row(H1, "The.Matrix.1999.1080p")]));
    const source = createSource(spec("tpb", { url: "https://tpb.example/" }), ctx);
    const res = await source.search(movieMeta, movieReq, signal());
    expect(res.map((r) => r.infoHash)).toEqual(["c".repeat(40)]);
    expect(calls).toHaveLength(1);
    const url = calls[0]?.url;
    expect(`${url?.origin}${url?.pathname}`).toBe("https://tpb.example/q.php");
    expect(Object.fromEntries(url?.searchParams ?? [])).toEqual({ q: "tt0133093", cat: "200" });
    await source.search(movieMeta, movieReq, signal());
    expect(calls).toHaveLength(1);
  });

  it("falls back to title + year when the IMDb id finds nothing", async () => {
    const { ctx, calls } = testContext((req) =>
      req.url.searchParams.get("q") === "tt0133093"
        ? json([SENTINEL])
        : json([row(H2, "The Matrix 1999 2160p")]),
    );
    const res = await createSource(spec("tpb"), ctx).search(movieMeta, movieReq, signal());
    expect(calls.map((c) => c.url.searchParams.get("q"))).toEqual(["tt0133093", "The Matrix 1999"]);
    expect(calls[0]?.url.origin).toBe("https://apibay.org");
    expect(res.map((r) => r.infoHash)).toEqual(["d".repeat(40)]);
  });

  it("episodes: searches SxxEyy when the show's IMDb results miss the episode", async () => {
    const { ctx, calls } = testContext((req) =>
      req.url.searchParams.get("q") === "tt0903747"
        ? json([row(H1, "Breaking Bad S05E16 1080p", { category: "208" })])
        : json([row(H2, "Breaking Bad S02E03 720p", { category: "205" })]),
    );
    const res = await createSource(spec("tpb"), ctx).search(seriesMeta, seriesReq, signal());
    expect(calls.map((c) => c.url.searchParams.get("q"))).toEqual([
      "tt0903747",
      "Breaking Bad S02E03",
    ]);
    // the engine filters; both are passed on
    expect(res.map((r) => r.infoHash)).toEqual(["c".repeat(40), "d".repeat(40)]);
  });

  it("searches by title alone without an IMDb id", async () => {
    const { ctx, calls } = testContext(() => json([SENTINEL]));
    const noId = { ...movieReq, imdbId: null };
    const res = await createSource(spec("tpb"), ctx).search(
      { ...movieMeta, imdbId: null },
      noId,
      signal(),
    );
    expect(res).toEqual([]);
    expect(calls.map((c) => c.url.searchParams.get("q"))).toEqual(["The Matrix 1999"]);
  });

  it("throws readable errors without the URL", async () => {
    const { ctx } = testContext(() => new Response("forbidden", { status: 403 }));
    const err = await createSource(spec("tpb"), ctx)
      .search(movieMeta, movieReq, signal())
      .then(
        () => "no error",
        (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
      );
    expect(err).toContain("HTTP 403");
    expect(err).not.toContain("tt0133093");
    expect(err).not.toContain("q.php");
    const odd = testContext(() => json({ error: "nope" }));
    const err2 = await createSource(spec("tpb"), odd.ctx)
      .search(movieMeta, movieReq, signal())
      .then(
        () => "no error",
        (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
      );
    expect(err2).toContain("odd answer");
  });
});
