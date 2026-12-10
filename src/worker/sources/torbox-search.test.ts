import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { json, must } from "./fetch-mock.ts";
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
import { createTorboxSearchSource } from "./torbox-search.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const H1 = "c".repeat(40);
const H2 = "d".repeat(40);
const ADDON_KEY = "addon-torbox-key-0001";
const OWN_KEY = "source-own-key-0002";

const ok = (torrents: unknown[]) =>
  json({
    success: true,
    error: null,
    detail: "ok",
    data: { torrents, total_torrents: torrents.length },
  });
const torrent = (hash: string, over: Record<string, unknown> = {}) => ({
  hash,
  raw_title: "The.Matrix.1999.1080p.BluRay.x264-GRP",
  title: "The Matrix",
  size: 8_000_000_000,
  magnet: `magnet:?xt=urn:btih:${hash}`,
  last_known_seeders: 42,
  tracker: "SomeTracker",
  cached: true,
  ...over,
});
const torboxDebrid = { debrid: { provider: "torbox" as const, apiKey: ADDON_KEY } };

describe("torbox-search source", () => {
  it("searches by IMDb id with the addon's TorBox key and keeps TorBox's cache flag", async () => {
    const { ctx, calls } = testContext(
      () => ok([torrent(H1), torrent(H2, { cached: false, tracker: null, size: "123" })]),
      torboxDebrid,
    );
    const source = createSource(spec("torbox-search"), ctx);
    const res = await source.search(movieMeta, movieReq, signal());

    expect(calls).toHaveLength(1);
    const call = must(calls[0]);
    expect(call.url.origin + call.url.pathname).toBe(
      "https://search-api.torbox.app/torrents/imdb:tt0133093",
    );
    expect(Object.fromEntries(call?.url.searchParams ?? [])).toEqual({
      metadata: "false",
      check_cache: "true",
      check_owned: "false",
    });
    expect(call?.headers.get("authorization")).toBe(`Bearer ${ADDON_KEY}`);
    expect(res).toEqual([
      {
        infoHash: H1,
        title: "The.Matrix.1999.1080p.BluRay.x264-GRP",
        sizeBytes: 8_000_000_000,
        seeders: 42,
        origin: "SomeTracker",
        magnet: `magnet:?xt=urn:btih:${H1}`,
        downloadUrl: null,
        cached: true,
      },
      expect.objectContaining({ infoHash: H2, origin: "TorBox", sizeBytes: 123, cached: false }),
    ]);
  });

  it("series: season + episode params", async () => {
    const { ctx, calls } = testContext(() => ok([]), torboxDebrid);
    await createTorboxSearchSource({}, null, ctx, spec("torbox-search")).search(
      seriesMeta,
      seriesReq,
      signal(),
    );
    expect(calls[0]?.url.pathname).toBe("/torrents/imdb:tt0903747");
    expect(calls[0]?.url.searchParams.get("season")).toBe("2");
    expect(calls[0]?.url.searchParams.get("episode")).toBe("3");
  });

  it("no IMDb id: free-text search", async () => {
    const { ctx, calls } = testContext(() => ok([]), torboxDebrid);
    const src = createTorboxSearchSource({}, null, ctx, spec("torbox-search"));
    await src.search({ ...seriesMeta, imdbId: null }, { ...seriesReq, imdbId: null }, signal());
    await src.search({ ...movieMeta, imdbId: null }, { ...movieReq, imdbId: null }, signal());
    expect(calls.map((c) => c.url.pathname)).toEqual([
      "/torrents/search/Breaking%20Bad%20S02E03",
      "/torrents/search/The%20Matrix%201999",
    ]);
  });

  it("falls back to its own key on other debrid services; cache flags are then dropped", async () => {
    const { ctx, calls } = testContext(() => ok([torrent(H1)]), {
      debrid: { provider: "realdebrid", apiKey: "rd-key" },
    });
    const res = await createTorboxSearchSource({}, OWN_KEY, ctx, spec("torbox-search")).search(
      movieMeta,
      movieReq,
      signal(),
    );
    expect(calls[0]?.headers.get("authorization")).toBe(`Bearer ${OWN_KEY}`);
    expect(calls[0]?.url.searchParams.get("check_cache")).toBe("false");
    expect(res[0]).not.toHaveProperty("cached");
  });

  it("checkCache=false is honoured", async () => {
    const { ctx, calls } = testContext(() => ok([torrent(H1)]), torboxDebrid);
    const res = await createTorboxSearchSource(
      { checkCache: false },
      null,
      ctx,
      spec("torbox-search"),
    ).search(movieMeta, movieReq, signal());
    expect(calls[0]?.url.searchParams.get("check_cache")).toBe("false");
    expect(res[0]).not.toHaveProperty("cached");
  });

  it("errors: no key, rejected key, TorBox error; 'no metadata' means no results", async () => {
    let { ctx } = testContext(() => ok([]));
    await expect(
      createTorboxSearchSource({}, null, ctx, spec("torbox-search")).search(
        movieMeta,
        movieReq,
        signal(),
      ),
    ).rejects.toThrow("TorBox search needs a TorBox API key");

    ({ ctx } = testContext(() => json({ success: false, error: "BAD_TOKEN" }, 403), torboxDebrid));
    const err = (await createTorboxSearchSource({}, null, ctx, spec("torbox-search"))
      .search(movieMeta, movieReq, signal())
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toBe("TorBox search rejected the API key (HTTP 403; needs a paid plan)");
    expect(err.message).not.toContain(ADDON_KEY);

    ({ ctx } = testContext(
      () =>
        json({
          success: false,
          error: null,
          detail: "Could not find metadata. Please try again later.",
        }),
      torboxDebrid,
    ));
    expect(
      await createTorboxSearchSource({}, null, ctx, spec("torbox-search")).search(
        movieMeta,
        movieReq,
        signal(),
      ),
    ).toEqual([]);

    ({ ctx } = testContext(() => json({ success: false, error: "DATABASE_ERROR" }), torboxDebrid));
    await expect(
      createTorboxSearchSource({}, null, ctx, spec("torbox-search")).search(
        movieMeta,
        movieReq,
        signal(),
      ),
    ).rejects.toThrow("TorBox search error: DATABASE_ERROR");
  });
});
