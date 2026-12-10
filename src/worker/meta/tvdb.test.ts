import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  json,
  memoryKv,
  mockFetch,
  must,
  notFound,
  type RecordedRequest,
} from "../sources/fetch-mock.ts";
import { parseMediaRequest } from "./request.ts";
import { clearTvdbTokenMemory, createTvdbProvider, episodeMaps } from "./tvdb.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const KEY = "tvdb-test-key-0000";

/** Fixtures in the v4 swagger shapes (SeriesExtendedRecord / EpisodeBaseRecord). */
const extended = {
  status: "success",
  data: {
    id: 81797,
    name: "ワンピース",
    year: "1999",
    aliases: [
      { language: "eng", name: "OP" },
      { language: "jpn", name: "ワンピ" },
    ],
    translations: {
      nameTranslations: [
        { language: "eng", name: "One Piece", isAlias: false },
        { language: "eng", name: "One Piece (1999)", isAlias: true },
        { language: "fra", name: "One Piece FR" },
      ],
    },
    remoteIds: [
      { id: "tt0388629", type: 2, sourceName: "IMDB" },
      { id: "37854", type: 12, sourceName: "TheMovieDB.com" },
    ],
    originalLanguage: "jpn",
  },
};

const page0 = {
  status: "success",
  data: {
    episodes: [
      { seasonNumber: 0, number: 1, absoluteNumber: null },
      { seasonNumber: 1, number: 1, absoluteNumber: 1 },
      { seasonNumber: 1, number: 2, absoluteNumber: 2 },
    ],
  },
  links: { next: "https://api4.thetvdb.com/v4/series/81797/episodes/official?page=1" },
};
const page1 = {
  status: "success",
  data: { episodes: [{ seasonNumber: 2, number: 1, absoluteNumber: 62 }] },
  links: { next: null },
};

function tvdbRoutes(opts: { expireToken?: string; prefix?: string } = {}) {
  let logins = 0;
  return (req: RecordedRequest): Response => {
    const p = req.url.pathname;
    if (p === "/v4/login") {
      logins++;
      return json({ status: "success", data: { token: `${opts.prefix ?? "token"}-${logins}` } });
    }
    if (opts.expireToken && req.headers.get("authorization") === `Bearer ${opts.expireToken}`) {
      return json({ status: "failure", message: "Unauthorized" }, 401);
    }
    if (p === "/v4/search/remoteid/tt0388629") {
      return json({
        status: "success",
        data: [{ episode: { id: 5 } }, { series: { id: 81797, name: "One Piece" } }],
      });
    }
    if (p === "/v4/series/81797/extended") return json(extended);
    if (p === "/v4/series/81797/episodes/official") {
      return json(req.url.searchParams.get("page") === "1" ? page1 : page0);
    }
    return notFound(req);
  };
}

describe("TVDB provider", () => {
  it("logs in, finds the series by IMDb id and maps titles, counts and absolute numbers", async () => {
    const calls = mockFetch(tvdbRoutes());
    const kv = memoryKv();
    const tvdb = createTvdbProvider({ apiKey: KEY, pin: "1234", cache: kv });
    const req = must(parseMediaRequest("series", "tt0388629:2:1"));
    const f = await tvdb.lookup(req, { imdbId: "tt0388629", tvdbId: null });

    expect(JSON.parse(must(calls[0]?.body))).toEqual({ apikey: KEY, pin: "1234" });
    expect(calls[1]?.headers.get("authorization")).toBe("Bearer token-1");
    const ext = calls.find((c) => c.url.pathname.endsWith("/extended"));
    expect(ext?.url.searchParams.get("meta")).toBe("translations");
    expect(f).toEqual({
      source: "tvdb",
      type: "series",
      imdbId: "tt0388629",
      tmdbId: null,
      tvdbId: 81797,
      title: "One Piece",
      aliases: ["ワンピース", "OP", "One Piece (1999)"],
      year: 1999,
      seasonEpisodeCounts: { 0: 1, 1: 2, 2: 1 },
      absoluteByEpisode: { "1:1": 1, "1:2": 2, "2:1": 62 },
      originalLanguage: "ja",
    });
    // token cached in KV under a hash of the key, never the key itself
    const keys = [...kv.store.keys()];
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toContain(KEY);
    expect([...kv.store.values()]).toEqual([JSON.stringify("token-1")]);
  });

  it("reuses a KV token across instances and refreshes it once on 401", async () => {
    const kv = memoryKv();
    mockFetch(tvdbRoutes());
    await createTvdbProvider({ apiKey: `${KEY}-b`, cache: kv }).lookup(
      must(parseMediaRequest("series", "tvdb:81797:1:1")),
      { imdbId: null, tvdbId: 81797 },
    );
    clearTvdbTokenMemory();
    const calls = mockFetch(tvdbRoutes({ expireToken: "token-1", prefix: "fresh" }));
    const f = await createTvdbProvider({ apiKey: `${KEY}-b`, cache: kv }).lookup(
      must(parseMediaRequest("series", "tvdb:81797:1:1")),
      { imdbId: null, tvdbId: 81797 },
    );
    expect(f?.title).toBe("One Piece");
    // first call used the KV token (401) → one login → retried with the new token
    expect(calls.map((c) => c.url.pathname).slice(0, 3)).toEqual([
      "/v4/series/81797/extended",
      "/v4/login",
      "/v4/series/81797/extended",
    ]);
    expect([...kv.store.values()]).toEqual([JSON.stringify("fresh-1")]);
  });

  it("skips movies and unknown ids", async () => {
    const calls = mockFetch((req) =>
      req.url.pathname === "/v4/login"
        ? json({ data: { token: "t" } })
        : json({ status: "success", data: [] }),
    );
    const tvdb = createTvdbProvider({ apiKey: KEY });
    expect(
      await tvdb.lookup(must(parseMediaRequest("movie", "tt1")), { imdbId: "tt1", tvdbId: null }),
    ).toBeNull();
    expect(calls).toHaveLength(0);
    expect(
      await tvdb.lookup(must(parseMediaRequest("series", "tt9:1:1")), {
        imdbId: "tt9",
        tvdbId: null,
      }),
    ).toBeNull();
  });

  it("a rejected key gives a clear error without the key", async () => {
    mockFetch(() => json({ status: "failure", message: "InvalidAPIKey" }, 401));
    const err = (await createTvdbProvider({ apiKey: KEY })
      .lookup(must(parseMediaRequest("series", "tvdb:1:1:1")), { imdbId: null, tvdbId: 1 })
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toBe("TVDB rejected the API key/PIN (401)");
  });
});

describe("episodeMaps", () => {
  it("falls back to aired position when absoluteNumber is missing, ignoring duplicates", () => {
    const { counts, absolute } = episodeMaps([
      { seasonNumber: 2, number: 1 },
      { seasonNumber: 1, number: 2 },
      { seasonNumber: 1, number: 1 },
      { seasonNumber: 1, number: 1 },
      { seasonNumber: 0, number: 1 },
    ]);
    expect(counts).toEqual({ 0: 1, 1: 2, 2: 1 });
    expect(absolute).toEqual({ "1:1": 1, "1:2": 2, "2:1": 3 });
  });
});
