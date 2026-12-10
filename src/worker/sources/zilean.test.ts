import { afterEach, describe, expect, it, vi } from "vite-plus/test";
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
import { createZileanSource, mapZilean } from "./zilean.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const H1 = "a".repeat(40);
const H2 = "b".repeat(40);
const KEY = "zilean-secret-key";

/** TorrentInfo items as Zilean serialises them (size is a string of bytes). */
const info = (hash: string, title: string, size = "1500000000") => ({
  raw_title: title,
  parsed_title: title,
  info_hash: hash.toUpperCase(),
  size,
  imdb_id: "tt0133093",
  seasons: [],
  episodes: [],
});

describe("zilean source", () => {
  it("movie: IMDb id lookup and title + year lookup, merged by hash, through ctx.fetch", async () => {
    const { ctx, calls } = testContext((req) =>
      req.url.searchParams.has("ImdbId")
        ? json([info(H1, "The.Matrix.1999.1080p.BluRay.x264")])
        : json([
            info(H1, "The.Matrix.1999.1080p.BluRay.x264"),
            info(H2, "The Matrix 1999 2160p", ""),
          ]),
    );
    const source = createSource(spec("zilean", { url: "https://zilean.example.com/" }, KEY), ctx);
    const res = await source.search(movieMeta, movieReq, signal());

    expect(source.id).toBe("test:zilean");
    expect(res).toEqual([
      {
        infoHash: H1,
        title: "The.Matrix.1999.1080p.BluRay.x264",
        sizeBytes: 1_500_000_000,
        seeders: null,
        origin: "Zilean",
        magnet: null,
        downloadUrl: null,
      },
      expect.objectContaining({ infoHash: H2, sizeBytes: null }),
    ]);
    // both lookups run in parallel, so the requests may go out in either order
    const urls = calls.map((c) => `${c.url.pathname}?${c.url.searchParams.toString()}`);
    expect(urls).toHaveLength(2);
    expect(new Set(urls)).toEqual(
      new Set(["/dmm/filtered?ImdbId=tt0133093", "/dmm/filtered?Query=The+Matrix&Year=1999"]),
    );
    expect(calls.every((c) => c.headers.get("x-api-key") === KEY)).toBe(true);
  });

  it("series: season scope without the episode (packs come back too), no year", async () => {
    const { ctx, calls } = testContext(() => json([]));
    await createZileanSource({ url: "https://z.example" }, null, ctx, spec("zilean")).search(
      seriesMeta,
      seriesReq,
      signal(),
    );
    const searches = calls.map((c) => c.url.search);
    expect(searches).toHaveLength(2);
    expect(new Set(searches)).toEqual(
      new Set(["?ImdbId=tt0903747&Season=2", "?Query=Breaking+Bad&Season=2"]),
    );
    expect(calls.every((c) => !c.headers.has("x-api-key"))).toBe(true);
  });

  it("one failing lookup is tolerated; all failing throws without the key or URL", async () => {
    let { ctx } = testContext((req) =>
      req.url.searchParams.has("ImdbId")
        ? new Response("boom", { status: 500 })
        : json([info(H1, "X 1999")]),
    );
    const src = createZileanSource(
      { url: "https://z.example", timeoutMs: 1000 },
      KEY,
      ctx,
      spec("zilean"),
    );
    expect((await src.search(movieMeta, movieReq, signal())).map((r) => r.infoHash)).toEqual([H1]);

    ({ ctx } = testContext(() => new Response("no", { status: 401 })));
    const err = (await createZileanSource(
      { url: "https://z.example/sub?x=1" },
      KEY,
      ctx,
      spec("zilean"),
    )
      .search(movieMeta, movieReq, signal())
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toBe("Zilean rejected the request (HTTP 401): check the API key");
    expect(err.message).not.toContain(KEY);
  });

  it("drops items without a valid hash or title", () => {
    expect(mapZilean({ info_hash: "nope", raw_title: "X" })).toBeNull();
    expect(mapZilean({ info_hash: H1, raw_title: "  " })).toBeNull();
    expect(mapZilean({ info_hash: H1, raw_title: "X", size: 1234 })?.sizeBytes).toBe(1234);
  });
});
