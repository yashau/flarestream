import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { PUBLIC_SOURCE_USER_AGENT } from "./cooldown.ts";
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
import {
  buildTorrentsCsvQueries,
  mapTorrentsCsvRows,
  TORRENTS_CSV_MAX_PAGES,
  TORRENTS_CSV_PAGE_SIZE,
  type TorrentsCsvRow,
} from "./torrents-csv.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

// trimmed from a live answer
const LIVE_ROWS: TorrentsCsvRow[] = [
  {
    infohash: "d7a46713eaee18c746b3254b7d1492a50fd9d6ce",
    name: "The Matrix (1999) 1080p BrRip x264 - 1.85GB - YIFY",
    size_bytes: 1992277407,
    seeders: 1023,
  },
  {
    infohash: "de45655f107904526620d21c3856ac29a5fd7e49",
    name: "www.UIndex.org    -    The Matrix 1999 REPACK 1080p BluRay x265-YAWNTiC",
    size_bytes: 8536118742,
    seeders: 126,
  },
  { infohash: "not-a-hash", name: "broken", size_bytes: 1, seeders: 1 },
  { infohash: "C".repeat(40), name: "", size_bytes: 1, seeders: 1 },
  { infohash: "D".repeat(40), name: "No size", size_bytes: 0, seeders: -1 },
];

const H = (c: string) => c.repeat(40);
const rows = (prefix: string, n: number): TorrentsCsvRow[] =>
  Array.from({ length: n }, (_, i) => ({
    infohash: (prefix + i.toString(16).padStart(2, "0")).padEnd(40, "0"),
    name: `${prefix} ${i}`,
    size_bytes: 1_000,
    seeders: 10,
  }));
const errorOf = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
  );

describe("torrents-csv mapping", () => {
  it("maps rows and drops bad hashes and empty names", () => {
    expect(mapTorrentsCsvRows(LIVE_ROWS)).toEqual([
      {
        infoHash: "d7a46713eaee18c746b3254b7d1492a50fd9d6ce",
        title: "The Matrix (1999) 1080p BrRip x264 - 1.85GB - YIFY",
        sizeBytes: 1_992_277_407,
        seeders: 1023,
        origin: "Torrents-CSV",
        magnet: null,
        downloadUrl: null,
      },
      expect.objectContaining({
        title: "www.UIndex.org - The Matrix 1999 REPACK 1080p BluRay x265-YAWNTiC",
      }),
      expect.objectContaining({ infoHash: H("d"), sizeBytes: null, seeders: null }),
    ]);
  });

  it("builds queries: title + year; SxxEyy and the season for episodes", () => {
    expect(
      buildTorrentsCsvQueries({ ...movieMeta, title: "Mission: Impossible" }, movieReq),
    ).toEqual(["Mission Impossible 1999"]);
    expect(buildTorrentsCsvQueries({ ...movieMeta, year: null }, movieReq)).toEqual(["The Matrix"]);
    expect(buildTorrentsCsvQueries(seriesMeta, seriesReq)).toEqual([
      "Breaking Bad S02E03",
      "Breaking Bad S02",
    ]);
    expect(buildTorrentsCsvQueries(seriesMeta, { ...seriesReq, episode: null })).toEqual([
      "Breaking Bad S02",
    ]);
    expect(
      buildTorrentsCsvQueries(seriesMeta, { ...seriesReq, season: null, episode: null }),
    ).toEqual(["Breaking Bad"]);
    expect(buildTorrentsCsvQueries({ ...movieMeta, title: "!?" }, movieReq)).toEqual([]);
  });
});

describe("torrents-csv source", () => {
  it("films: one page when it is short; answers are cached", async () => {
    const { ctx, calls } = testContext(() => json({ torrents: LIVE_ROWS.slice(0, 1), next: 1228 }));
    const source = createSource(spec("torrents-csv", { url: "https://tcsv.example/" }), ctx);
    const res = await source.search(movieMeta, movieReq, signal());
    expect(res.map((r) => r.infoHash)).toEqual(["d7a46713eaee18c746b3254b7d1492a50fd9d6ce"]);
    expect(calls).toHaveLength(1);
    const url = calls[0]?.url;
    expect(`${url?.origin}${url?.pathname}`).toBe("https://tcsv.example/service/search");
    expect(Object.fromEntries(url?.searchParams ?? [])).toEqual({
      q: "The Matrix 1999",
      size: String(TORRENTS_CSV_PAGE_SIZE),
    });
    expect(calls[0]?.headers.get("user-agent")).toBe(PUBLIC_SOURCE_USER_AGENT);
    await source.search(movieMeta, movieReq, signal());
    expect(calls).toHaveLength(1);
  });

  it("HTTP 429: no retry, a readable error, and no requests during the pause", async () => {
    const { ctx, calls } = testContext(() => new Response("slow", { status: 429 }));
    const source = createSource(spec("torrents-csv"), ctx);
    expect(await errorOf(source.search(movieMeta, movieReq, signal()))).toBe(
      "Test torrents-csv: torrents-csv.com refused the request (HTTP 429); paused for 60 s",
    );
    expect(calls).toHaveLength(1);
    expect(await errorOf(source.search(seriesMeta, seriesReq, signal()))).toContain("HTTP 429");
    expect(calls).toHaveLength(1);
  });

  it("follows the next cursor for a bounded number of pages", async () => {
    const { ctx, calls } = testContext((req) => {
      const after = req.url.searchParams.get("after");
      return json({
        torrents: rows(after ?? "a", TORRENTS_CSV_PAGE_SIZE),
        next: Number(after ?? 0) + 7,
      });
    });
    const res = await createSource(spec("torrents-csv"), ctx).search(movieMeta, movieReq, signal());
    expect(calls.map((c) => c.url.searchParams.get("after"))).toEqual([null, "7"]);
    expect(calls).toHaveLength(TORRENTS_CSV_MAX_PAGES);
    expect(calls[0]?.url.origin).toBe("https://torrents-csv.com");
    expect(res).toHaveLength(TORRENTS_CSV_PAGE_SIZE * TORRENTS_CSV_MAX_PAGES);
  });

  it("episodes: searches SxxEyy and the season, merged without duplicates", async () => {
    const { ctx, calls } = testContext((req) =>
      req.url.searchParams.get("q") === "Breaking Bad S02E03"
        ? json({
            torrents: [{ infohash: H("e"), name: "Breaking Bad S02E03 720p", seeders: 3 }],
            next: 5,
          })
        : json({
            torrents: [
              { infohash: H("f"), name: "Breaking Bad S02 1080p", seeders: 9 },
              { infohash: H("e"), name: "dupe", seeders: 1 },
            ],
            next: 6,
          }),
    );
    const res = await createSource(spec("torrents-csv"), ctx).search(
      seriesMeta,
      seriesReq,
      signal(),
    );
    expect(new Set(calls.map((c) => c.url.searchParams.get("q")))).toEqual(
      new Set(["Breaking Bad S02", "Breaking Bad S02E03"]),
    );
    expect(calls).toHaveLength(2);
    expect(res.map((r) => r.infoHash)).toEqual([H("e"), H("f")]);
  });

  it("no results: the live empty answer maps to nothing", async () => {
    const { ctx } = testContext(() => json({ torrents: [], next: null }));
    expect(
      await createSource(spec("torrents-csv"), ctx).search(movieMeta, movieReq, signal()),
    ).toEqual([]);
  });

  it("keeps one query's results when the other fails; throws when all fail", async () => {
    const { ctx } = testContext((req) =>
      req.url.searchParams.get("q") === "Breaking Bad S02"
        ? json({ torrents: [{ infohash: H("f"), name: "Breaking Bad S02", seeders: 1 }], next: 1 })
        : new Response("nope", { status: 404 }),
    );
    const res = await createSource(spec("torrents-csv"), ctx).search(
      seriesMeta,
      seriesReq,
      signal(),
    );
    expect(res.map((r) => r.infoHash)).toEqual([H("f")]);

    const down = testContext(() => new Response("forbidden", { status: 403 }));
    const err = await errorOf(
      createSource(spec("torrents-csv"), down.ctx).search(movieMeta, movieReq, signal()),
    );
    expect(err).toContain("torrents-csv.com");
    expect(err).toContain("HTTP 403");
    expect(err).not.toContain("Matrix");
    expect(err).not.toContain("service/search");
    const odd = testContext(() => json({ error: "nope" }));
    expect(
      await errorOf(
        createSource(spec("torrents-csv"), odd.ctx).search(movieMeta, movieReq, signal()),
      ),
    ).toBe("Test torrents-csv: torrents-csv.com sent an odd answer");
  });
});
