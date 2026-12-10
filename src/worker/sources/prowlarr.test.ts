import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { MediaMeta, ProwlarrConfig } from "../core/types.ts";
import { parseMediaRequest } from "../meta/request.ts";
import { json, mockFetch, must } from "./fetch-mock.ts";
import {
  buildProwlarrQueries,
  createProwlarrSource,
  dedupeResults,
  mapRelease,
  searchTitle,
} from "./prowlarr.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const cfg: ProwlarrConfig = {
  url: "https://prowlarr.example.com/base/",
  apiKey: "prowlarr-secret-key",
  accessClientId: "cid.access",
  accessClientSecret: "access-secret",
};

const movieMeta: MediaMeta = {
  type: "movie",
  imdbId: "tt0133093",
  tmdbId: 603,
  title: "The Matrix: Reloaded",
  aliases: [],
  year: 2003,
};
const seriesMeta: MediaMeta = {
  type: "series",
  imdbId: "tt0903747",
  tmdbId: 1396,
  tvdbId: 81189,
  title: "Breaking Bad",
  aliases: [],
  year: 2008,
};

const HASH = "c9e15763f722f23e98a29decdfae341b98d53056";

/** Prowlarr ReleaseResource items (fields per Prowlarr.Api.V1/Search/ReleaseResource.cs). */
const releases = [
  {
    guid: "https://idx.example/details/1",
    title: "Breaking.Bad.S01E02.1080p.BluRay.x264-GRP",
    size: 1_500_000_000,
    indexer: "IndexerA",
    indexerId: 4,
    seeders: 10,
    infoHash: HASH.toUpperCase(),
    downloadUrl: "https://prowlarr.example.com/base/1/download?apikey=prowlarr-secret-key&link=abc",
    protocol: "torrent",
  },
  {
    guid: `magnet:?xt=urn:btih:${HASH}&dn=dup`,
    title: "Breaking.Bad.S01E02.1080p.BluRay.x264-GRP",
    size: 1_500_000_000,
    indexer: "IndexerB",
    seeders: 50,
    protocol: "torrent",
  },
  {
    guid: "g3",
    title: "Breaking.Bad.S01.720p.WEB",
    size: 9_000_000_000,
    indexer: "IndexerC",
    seeders: null,
    magnetUrl: null,
    downloadUrl: "https://prowlarr.example.com/base/3/download?apikey=k",
    protocol: "torrent",
  },
  { guid: "nzb", title: "Breaking.Bad.S01E02.nzb", size: 1, indexer: "Usenet", protocol: "usenet" },
  { guid: "empty", title: "No.Link", size: 1, indexer: "X", protocol: "torrent" },
];

describe("query building", () => {
  it("movie: id search then title + year text search", () => {
    expect(buildProwlarrQueries(movieMeta, must(parseMediaRequest("movie", "tt0133093")))).toEqual([
      { type: "movie", query: "{ImdbId:tt0133093}{TmdbId:603}" },
      { type: "search", query: "The Matrix Reloaded 2003" },
    ]);
  });

  it("series: episode + season id searches and three text fallbacks", () => {
    expect(
      buildProwlarrQueries(seriesMeta, must(parseMediaRequest("series", "tt0903747:1:2"))),
    ).toEqual([
      {
        type: "tvsearch",
        query: "{ImdbId:tt0903747}{TmdbId:1396}{TvdbId:81189}{Season:1}{Episode:2}",
      },
      { type: "tvsearch", query: "{ImdbId:tt0903747}{TmdbId:1396}{TvdbId:81189}{Season:1}" },
      { type: "search", query: "Breaking Bad S01E02" },
      { type: "search", query: "Breaking Bad S01" },
      { type: "search", query: "Breaking Bad Complete" },
    ]);
  });

  it("cleans titles for text search", () => {
    expect(searchTitle("Marvel's Agents of S.H.I.E.L.D.")).toBe("Marvel s Agents of S H I E L D");
    expect(searchTitle("Law & Order: SVU")).toBe("Law and Order SVU");
  });
});

describe("mapping and dedupe", () => {
  it("maps torrent releases, skips usenet and link-less items", () => {
    const mapped = releases.map(mapRelease);
    expect(mapped[0]).toEqual({
      infoHash: HASH,
      title: "Breaking.Bad.S01E02.1080p.BluRay.x264-GRP",
      sizeBytes: 1_500_000_000,
      seeders: 10,
      origin: "IndexerA",
      indexerId: 4,
      magnet: null,
      downloadUrl:
        "https://prowlarr.example.com/base/1/download?apikey=prowlarr-secret-key&link=abc",
    });
    expect(mapped[1]).toMatchObject({
      infoHash: HASH,
      magnet: `magnet:?xt=urn:btih:${HASH}&dn=dup`,
    });
    expect(mapped[2]).toMatchObject({
      infoHash: null,
      seeders: null,
      downloadUrl: expect.any(String),
    });
    expect(mapped[3]).toBeNull();
    expect(mapped[4]).toBeNull();
  });

  it("uses an http magnetUrl (Prowlarr's magnet proxy) when there is no downloadUrl", () => {
    const proxy = "https://prowlarr.example.com/base/7/download?apikey=k&link=m";
    expect(
      mapRelease({
        guid: "g7",
        title: "X.S01E01",
        size: 5,
        indexer: "I",
        magnetUrl: proxy,
        protocol: "torrent",
      }),
    ).toMatchObject({ infoHash: null, magnet: null, downloadUrl: proxy });
    // a known hash never needs a download, whatever links exist
    expect(
      mapRelease({
        guid: "g8",
        title: "X.S01E02",
        size: 5,
        indexer: "I",
        infoHash: HASH,
        magnetUrl: proxy,
        protocol: "torrent",
      }),
    ).toMatchObject({ infoHash: HASH });
  });

  it("dedupes by hash (keeping the best seeders) and by title+size", () => {
    const mapped = releases.map(mapRelease).filter((r) => r !== null);
    const deduped = dedupeResults([...mapped, ...mapped]);
    expect(deduped).toHaveLength(2);
    expect(deduped[0]).toMatchObject({ infoHash: HASH, origin: "IndexerA", seeders: 50 });
    expect(deduped[1]).toMatchObject({ title: "Breaking.Bad.S01.720p.WEB" });
  });
});

describe("Prowlarr source", () => {
  it("runs all queries with auth headers and merges results", async () => {
    const calls = mockFetch((req) =>
      json(
        req.url.searchParams.get("type") === "tvsearch" ? releases.slice(0, 2) : releases.slice(2),
      ),
    );
    const source = createProwlarrSource(cfg);
    const out = await source.search(
      seriesMeta,
      must(parseMediaRequest("series", "tt0903747:1:2")),
      new AbortController().signal,
    );
    expect(calls).toHaveLength(5);
    for (const c of calls) {
      expect(c.url.origin + c.url.pathname).toBe("https://prowlarr.example.com/base/api/v1/search");
      expect(c.headers.get("x-api-key")).toBe("prowlarr-secret-key");
      expect(c.headers.get("cf-access-client-id")).toBe("cid.access");
      expect(c.headers.get("cf-access-client-secret")).toBe("access-secret");
      expect(c.url.searchParams.has("apikey")).toBe(false);
      expect(c.url.searchParams.get("limit")).toBe("100");
    }
    expect(calls[0]?.url.searchParams.get("query")).toBe(
      "{ImdbId:tt0903747}{TmdbId:1396}{TvdbId:81189}{Season:1}{Episode:2}",
    );
    expect(out.map((r) => r.title)).toEqual([
      "Breaking.Bad.S01E02.1080p.BluRay.x264-GRP",
      "Breaking.Bad.S01.720p.WEB",
    ]);
  });

  it("omits Access headers when not configured and tolerates failing queries", async () => {
    let n = 0;
    const calls = mockFetch(() =>
      n++ === 0 ? json({ message: "indexer error" }, 400) : json(releases.slice(0, 1)),
    );
    const out = await createProwlarrSource({ url: "https://p.example", apiKey: "k-123456" }).search(
      movieMeta,
      must(parseMediaRequest("movie", "tt0133093")),
      new AbortController().signal,
    );
    expect(out).toHaveLength(1);
    expect(calls[0]?.headers.get("cf-access-client-id")).toBeNull();
  });

  it("throws a clear error without secrets when every query fails", async () => {
    mockFetch(() => json({}, 401));
    const err = (await createProwlarrSource(cfg)
      .search(
        movieMeta,
        must(parseMediaRequest("movie", "tt0133093")),
        new AbortController().signal,
      )
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toBe("Prowlarr rejected the credentials (HTTP 401)");
    expect(err.message).not.toContain("prowlarr-secret-key");
  });
});
