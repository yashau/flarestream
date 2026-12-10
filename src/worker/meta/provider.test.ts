import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { MediaType } from "../core/types.ts";
import { json, memoryKv, mockFetch, must, notFound } from "../sources/fetch-mock.ts";
import type { MetaFragment } from "./fragment.ts";
import type { ImdbProvider } from "./cinemeta.ts";
import { createMetaProvider, createMetaProviderFrom, type MetaSources } from "./provider.ts";
import { parseMediaRequest } from "./request.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const frag = (over: Partial<MetaFragment> & Pick<MetaFragment, "source">): MetaFragment => ({
  type: "series",
  imdbId: null,
  tmdbId: null,
  tvdbId: null,
  title: "T",
  aliases: [],
  year: null,
  ...over,
});

function imdbStub(
  id: MetaFragment["source"],
  result: MetaFragment | null | Error,
): ImdbProvider & {
  lookup: ReturnType<typeof vi.fn>;
} {
  return {
    id,
    lookup: vi.fn(async (_imdbId: string, _type: MediaType) => {
      if (result instanceof Error) throw result;
      return result;
    }),
  };
}

describe("meta provider precedence", () => {
  it("series: TMDB primary, TVDB adds tvdb id, aliases and absolute numbers; Cinemeta not needed", async () => {
    const tmdb = frag({
      source: "tmdb",
      imdbId: "tt0388629",
      tmdbId: 37854,
      title: "One Piece",
      year: 1999,
      aliases: ["ワンピース"],
      seasonEpisodeCounts: { 1: 61 },
      localTitles: { "ru-RU": "Ван-Пис" },
      animation: true,
    });
    const tvdbLookup = vi.fn(async () =>
      frag({
        source: "tvdb",
        tvdbId: 81797,
        title: "One Piece",
        aliases: ["OP"],
        seasonEpisodeCounts: { 1: 8 },
        absoluteByEpisode: { "1:2": 2, "2:1": 62 },
        // TMDB left the original language out: TVDB's fills it in
        originalLanguage: "ja",
      }),
    );
    const cinemeta = imdbStub("cinemeta", null);
    const sources: MetaSources = {
      tmdb: { lookup: vi.fn(async () => tmdb) },
      tvdb: { lookup: tvdbLookup },
      imdb: [cinemeta],
    };
    const meta = await createMetaProviderFrom(sources).resolve(
      must(parseMediaRequest("series", "tt0388629:2:1")),
    );
    expect(tvdbLookup).toHaveBeenCalledWith(expect.anything(), {
      imdbId: "tt0388629",
      tvdbId: null,
    });
    expect(cinemeta.lookup).not.toHaveBeenCalled();
    expect(meta).toEqual({
      type: "series",
      imdbId: "tt0388629",
      tmdbId: 37854,
      tvdbId: 81797,
      title: "One Piece",
      aliases: ["ワンピース", "OP"],
      year: 1999,
      seasonEpisodeCounts: { 1: 61 },
      localTitles: { "ru-RU": "Ван-Пис" },
      absoluteEpisode: 62,
      originalLanguage: "ja",
      animation: true,
    });
  });

  it("falls back to Cinemeta when TMDB misses", async () => {
    const cinemeta = imdbStub(
      "cinemeta",
      frag({ source: "cinemeta", type: "movie", imdbId: "tt1", title: "Film", year: 2001 }),
    );
    const sources: MetaSources = {
      tmdb: { lookup: vi.fn(async () => null) },
      tvdb: null,
      imdb: [cinemeta],
    };
    const meta = await createMetaProviderFrom(sources).resolve(
      must(parseMediaRequest("movie", "tt1")),
    );
    expect(cinemeta.lookup).toHaveBeenCalledWith("tt1", "movie");
    expect(meta).toMatchObject({ title: "Film", year: 2001, imdbId: "tt1", tvdbId: null });
  });

  it("uses Cinemeta for series episode counts when TMDB has none", async () => {
    const cinemeta = imdbStub(
      "cinemeta",
      frag({ source: "cinemeta", title: "Show (US)", seasonEpisodeCounts: { 1: 10 } }),
    );
    const sources: MetaSources = {
      tmdb: { lookup: vi.fn(async () => frag({ source: "tmdb", imdbId: "tt5", title: "Show" })) },
      tvdb: null,
      imdb: [cinemeta],
    };
    const meta = await createMetaProviderFrom(sources).resolve(
      must(parseMediaRequest("series", "tt5:1:1")),
    );
    expect(meta).toMatchObject({
      title: "Show",
      aliases: ["Show (US)"],
      seasonEpisodeCounts: { 1: 10 },
    });
  });

  it("throws when every source failed, returns null when all simply miss", async () => {
    const boom = new Error("tmdb down");
    let sources: MetaSources = {
      tmdb: { lookup: vi.fn(async () => Promise.reject(boom)) },
      tvdb: null,
      imdb: [imdbStub("cinemeta", null)],
    };
    await expect(
      createMetaProviderFrom(sources).resolve(must(parseMediaRequest("movie", "tt1"))),
    ).rejects.toBe(boom);
    sources = {
      tmdb: { lookup: vi.fn(async () => null) },
      tvdb: null,
      imdb: [imdbStub("cinemeta", null)],
    };
    expect(
      await createMetaProviderFrom(sources).resolve(must(parseMediaRequest("movie", "tt1"))),
    ).toBeNull();
  });

  it("caches hits per title (absolute episode derived per request) and caches misses", async () => {
    const kv = memoryKv();
    const lookup = vi.fn(async () =>
      frag({
        source: "tmdb",
        imdbId: "tt7",
        title: "S",
        absoluteByEpisode: { "1:1": 1, "1:2": 2 },
      }),
    );
    const provider = createMetaProviderFrom({ tmdb: { lookup }, tvdb: null, imdb: [] }, kv);
    expect(
      (await provider.resolve(must(parseMediaRequest("series", "tt7:1:1"))))?.absoluteEpisode,
    ).toBe(1);
    expect(
      (await provider.resolve(must(parseMediaRequest("series", "tt7:1:2"))))?.absoluteEpisode,
    ).toBe(2);
    expect(lookup).toHaveBeenCalledTimes(1);

    const missLookup = vi.fn(async () => null);
    const missing = createMetaProviderFrom(
      { tmdb: { lookup: missLookup }, tvdb: null, imdb: [] },
      kv,
    );
    expect(await missing.resolve(must(parseMediaRequest("movie", "tt8")))).toBeNull();
    expect(await missing.resolve(must(parseMediaRequest("movie", "tt8")))).toBeNull();
    expect(missLookup).toHaveBeenCalledTimes(1);
  });

  it("resolves the requested episode's air date per request from the cached map", async () => {
    const lookup = vi.fn(async () =>
      frag({
        source: "tmdb",
        imdbId: "tt9",
        title: "S",
        episodeAirDates: { "1:1": "2026-01-05", "1:2": "2026-01-12" },
      }),
    );
    const provider = createMetaProviderFrom({ tmdb: { lookup }, tvdb: null, imdb: [] }, memoryKv());
    const meta = await provider.resolve(must(parseMediaRequest("series", "tt9:1:2")));
    expect(meta?.episodeAirDate).toBe("2026-01-12");
    const other = await provider.resolve(must(parseMediaRequest("series", "tt9:1:3")));
    expect(other?.episodeAirDate).toBeUndefined();
  });

  it("copies the anime ids and absolute number of a mapped kitsu request into the meta", async () => {
    const lookup = vi.fn(async () =>
      frag({ source: "tmdb", imdbId: "tt7", title: "S", absoluteByEpisode: { "2:5": 99 } }),
    );
    const provider = createMetaProviderFrom({ tmdb: { lookup }, tvdb: null, imdb: [] });
    const req = {
      ...must(parseMediaRequest("series", "tt7:2:5")),
      kitsuId: 42,
      anime: { anilistId: 1, malId: 2, anidbId: 3, absoluteEpisode: 17 },
    };
    expect(await provider.resolve(req)).toMatchObject({
      absoluteEpisode: 17,
      anilistId: 1,
      malId: 2,
      anidbId: 3,
      kitsuId: 42,
    });
    // without a known absolute number the metadata's own one stays
    const plain = await provider.resolve({
      ...req,
      anime: { ...req.anime, absoluteEpisode: null },
    });
    expect(plain?.absoluteEpisode).toBe(99);
  });
});

describe("createMetaProvider wiring", () => {
  it("works keyless (no TMDB/TVDB key): Cinemeta only, no TMDB or TVDB calls", async () => {
    const calls = mockFetch((req) =>
      req.url.hostname === "v3-cinemeta.strem.io"
        ? json({ meta: { name: "Film", year: "1999" } })
        : notFound(req),
    );
    const meta = await createMetaProvider({ tmdbKey: "", imdbKey: "ignored" }).resolve(
      must(parseMediaRequest("movie", "tt0133093")),
    );
    expect(meta).toMatchObject({ title: "Film", year: 1999 });
    expect(calls.map((c) => c.url.hostname)).toEqual(["v3-cinemeta.strem.io"]);
  });

  it("stops at Cinemeta when it has no title: no other IMDb-id lookup", async () => {
    const calls = mockFetch((req) =>
      req.url.hostname === "v3-cinemeta.strem.io" ? json({ meta: null }) : notFound(req),
    );
    const meta = await createMetaProvider({ tmdbKey: "" }).resolve(
      must(parseMediaRequest("movie", "tt0133093")),
    );
    expect(meta).toBeNull();
    expect(calls.map((c) => c.url.hostname)).toEqual(["v3-cinemeta.strem.io"]);
  });

  it("does not call TVDB without a TVDB key", async () => {
    const calls = mockFetch((req) => {
      if (req.url.pathname === "/3/find/tt0903747") return json({ tv_results: [{ id: 1396 }] });
      if (req.url.pathname === "/3/tv/1396")
        return json({
          id: 1396,
          name: "Breaking Bad",
          first_air_date: "2008-01-20",
          seasons: [{ season_number: 1, episode_count: 7 }],
        });
      return notFound(req);
    });
    const meta = await createMetaProvider({ tmdbKey: "0123456789abcdef0123456789abcdef" }).resolve(
      must(parseMediaRequest("series", "tt0903747:1:1")),
    );
    expect(meta?.title).toBe("Breaking Bad");
    expect(calls.every((c) => c.url.hostname === "api.themoviedb.org")).toBe(true);
  });
});

describe("meta provider latency", () => {
  const slow = <T>(ms: number, value: T) =>
    vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return value;
    });

  it("asks TMDB and TVDB at once when the request names the IMDb id", async () => {
    vi.useFakeTimers();
    try {
      const tvdbLookup = slow(800, frag({ source: "tvdb", tvdbId: 81797, title: "One Piece" }));
      const sources: MetaSources = {
        tmdb: {
          lookup: slow(800, frag({ source: "tmdb", imdbId: "tt0388629", title: "One Piece" })),
        },
        tvdb: { lookup: tvdbLookup },
        imdb: [],
      };
      const start = Date.now();
      let doneAt = 0;
      const resolving = createMetaProviderFrom(sources)
        .resolve(must(parseMediaRequest("series", "tt0388629:1:1000")))
        .finally(() => {
          doneAt = Date.now();
        });
      await vi.advanceTimersByTimeAsync(2_000);
      const meta = await resolving;
      // one lookup's time, not two
      expect(doneAt - start).toBe(800);
      expect(meta?.title).toBe("One Piece");
      expect(meta?.tvdbId).toBe(81797);
      expect(tvdbLookup).toHaveBeenCalledWith(expect.anything(), {
        imdbId: "tt0388629",
        tvdbId: null,
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
