import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { json, mockFetch } from "./fetch-mock.ts";
import { SOURCE_FACTORIES } from "./registry.ts";
import {
  addonBase,
  addonStreamId,
  mapAddonStream,
  parseSeeders,
  parseSize,
  parseTracker,
  releaseName,
} from "./stremio-addon.ts";
import { MOVIE_META, MOVIE_REQ, SERIES_META, SERIES_REQ, spec, testSourceCtx } from "./test-ctx.ts";

const ADDON = "https://addon.example/c0nf1g-s3cret/manifest.json";
const H1 = "0123456789abcdef0123456789abcdef01234567";
const H2 = "89abcdef0123456789abcdef0123456789abcdef";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("stremio addon parsing", () => {
  it("normalises manifest and base URLs, and maps request ids", () => {
    expect(addonBase(ADDON)).toBe("https://addon.example/c0nf1g-s3cret");
    expect(addonBase("https://addon.example/x/?a=1")).toBe("https://addon.example/x");
    expect(() => addonBase("stremio://addon.example/manifest.json")).toThrow();
    expect(addonStreamId(SERIES_REQ, SERIES_META)).toBe("tt0903747:1:2");
    expect(addonStreamId(MOVIE_REQ, MOVIE_META)).toBe("tt0111161");
    expect(
      addonStreamId(
        { ...SERIES_REQ, rawId: "kitsu:1:2", imdbId: null },
        { ...SERIES_META, imdbId: null },
      ),
    ).toBe("kitsu:1:2");
  });

  it("reads sizes, seeders and trackers in several formats", () => {
    expect(parseSize("👤 25 💾 4.37 GB ⚙️ ThePirateBay")).toBe(4_370_000_000);
    expect(parseSize("Size: 700 MiB")).toBe(700 * 1024 ** 2);
    expect(parseSize("1,5 GB")).toBe(1_500_000_000);
    expect(parseSize("no size")).toBeNull();
    expect(parseSeeders("👤 25 💾 4.37 GB")).toBe(25);
    expect(parseSeeders("Seeders: 31 | Size: 2 GB")).toBe(31);
    expect(parseSeeders("12 seeds")).toBe(12);
    expect(parseSeeders("nothing")).toBeNull();
    expect(parseTracker("👤 25 💾 4.37 GB ⚙️ ThePirateBay")).toBe("ThePirateBay");
    expect(parseTracker("🔗 1337x")).toBe("1337x");
    expect(parseTracker("Source: YTS | 1080p")).toBe("YTS");
    expect(parseTracker("plain")).toBeNull();
  });

  it("picks the line that looks like a release name", () => {
    expect(
      releaseName({
        title:
          "The Shawshank Redemption\nThe.Shawshank.Redemption.1994.1080p.BluRay.x264-GRP\n👤 25",
      }),
    ).toBe("The.Shawshank.Redemption.1994.1080p.BluRay.x264-GRP");
    expect(
      releaseName({
        description: "Movie 1080p",
        behaviorHints: { filename: "Movie.2020.2160p.WEB-DL.HEVC.mkv" },
      }),
    ).toBe("Movie.2020.2160p.WEB-DL.HEVC.mkv");
  });

  it("maps torrent streams with fileIdx and videoSize; drops url-only streams", () => {
    expect(
      mapAddonStream(
        {
          name: "Addon\n4k",
          title: "Breaking.Bad.S01.2160p.WEB-DL\n👤 9 💾 40 GB ⚙️ RARBG",
          infoHash: H1.toUpperCase(),
          fileIdx: 3,
          behaviorHints: { videoSize: 1234 },
        },
        "Addon",
      ),
    ).toEqual({
      infoHash: H1,
      title: "Breaking.Bad.S01.2160p.WEB-DL",
      sizeBytes: 1234,
      seeders: 9,
      origin: "RARBG",
      magnet: null,
      downloadUrl: null,
      fileIdx: 3,
    });
    expect(mapAddonStream({ title: "x 1080p", url: "https://cdn/x.mkv" }, "Addon")).toBeNull();
    // a size read from the text is rounded: its margin travels with it
    expect(
      mapAddonStream({ title: "Breaking.Bad.S01E02.1080p\n💾 1.4 GB", infoHash: H1 }, "Addon"),
    ).toMatchObject({ sizeBytes: 1_400_000_000, sizeTolerance: 156_925_645 });
  });
});

describe("stremio addon source", () => {
  const make = (secret: string | null, ctx = testSourceCtx().ctx) =>
    SOURCE_FACTORIES["stremio-addon"](spec({ kind: "stremio-addon", name: "Public", secret }), ctx);

  it("fetches /stream/{type}/{id}.json, caches for cacheMaxAge, ignores non-torrents", async () => {
    const calls = mockFetch(() =>
      json({
        cacheMaxAge: 600,
        streams: [
          { title: "Breaking.Bad.S01E02.1080p.WEB-DL\n👤 5 💾 1.2 GB", infoHash: H1, fileIdx: 0 },
          { title: "Breaking.Bad.S01E02.720p.HDTV\nseeders: 2", infoHash: H2 },
          { title: "direct", url: "https://cdn.example/x.mkv" },
          null,
        ],
      }),
    );
    const { ctx, kv } = testSourceCtx();
    const out = await make(ADDON, ctx).search(SERIES_META, SERIES_REQ, AbortSignal.timeout(5000));
    expect(out.map((r) => [r.infoHash, r.seeders, r.sizeBytes])).toEqual([
      [H1, 5, 1_200_000_000],
      [H2, 2, null],
    ]);
    expect(calls[0]?.url.href).toBe(
      "https://addon.example/c0nf1g-s3cret/stream/series/tt0903747%3A1%3A2.json",
    );
    const cached = [...kv.store.entries()].find(([k]) => k.startsWith("src:addon:"));
    expect(cached).toBeDefined();
    await make(ADDON, ctx).search(SERIES_META, SERIES_REQ, AbortSignal.timeout(5000));
    expect(calls).toHaveLength(1);
  });

  it("does not cache when the addon says cacheMaxAge 0; 404 means no streams", async () => {
    const calls = mockFetch(() => json({ cacheMaxAge: 0, streams: [] }));
    const { ctx, kv } = testSourceCtx();
    await make(ADDON, ctx).search(MOVIE_META, MOVIE_REQ, AbortSignal.timeout(5000));
    expect(kv.store.size).toBe(0);
    expect(calls).toHaveLength(1);
    mockFetch(() => new Response("missing", { status: 404 }));
    expect(await make(ADDON).search(MOVIE_META, MOVIE_REQ, AbortSignal.timeout(5000))).toEqual([]);
  });

  it("never puts the addon URL (its secret) in errors", async () => {
    mockFetch(() => new Response("boom", { status: 500 }));
    const err = await make(ADDON)
      .search(MOVIE_META, MOVIE_REQ, AbortSignal.timeout(5000))
      .catch((e: unknown) => String(e));
    expect(err).toContain("Public");
    expect(err).not.toContain("c0nf1g-s3cret");
    await expect(
      make("nope").search(MOVIE_META, MOVIE_REQ, AbortSignal.timeout(50)),
    ).rejects.toThrow("Public: the addon URL is not valid");
  });
});
