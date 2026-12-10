import { describe, expect, it } from "vite-plus/test";
import type { AnimeIdResolver } from "../anime/ids.ts";
import type { SourceCache } from "../core/types.ts";
import { parseRelease } from "../engine/title.ts";
import type { TitleMatch, TmdbSearch } from "../meta/tmdb-search.ts";
import { findAnime } from "./anime-match.ts";
import { groupLibrary, type LibraryGroup } from "./groups.ts";
import {
  budgetFetch,
  clearMappingMemo,
  knownMapping,
  lookupDue,
  MAPPING_RETRY_S,
  mapGroups,
  matchGroup,
  MAX_FETCHES_PER_LOOKUP,
  mappingStore,
  pruneTable,
  type Mapping,
  type MappingTable,
} from "./mapping.ts";

const h = (n: number) => n.toString(16).padStart(40, "0");
const NOW = Date.parse("2026-12-10T12:00:00Z");
const DAY = 86_400_000;

function groups(n: number): LibraryGroup[] {
  return groupLibrary(
    Array.from({ length: n }, (_, i) => ({
      hash: h(i + 1),
      name: `Title${i + 1}.${2000 + i}.1080p`,
      size: 1,
    })),
    parseRelease,
  );
}

const hit = (imdbId: string | null, at = NOW): Mapping => ({
  imdbId,
  name: imdbId ? "Known" : null,
  poster: null,
  year: null,
  at,
});

describe("knownMapping", () => {
  it("uses any torrent's mapping; a fresh miss waits, an old miss is looked up again", () => {
    const [g] = groupLibrary(
      [
        { hash: h(1), name: "Same.Film.2001.1080p", size: 1 },
        { hash: h(2), name: "Same.Film.2001.720p", size: 1 },
      ],
      parseRelease,
    );
    const group = g as LibraryGroup;
    expect(knownMapping(group, {}, NOW)).toBeNull();
    expect(knownMapping(group, { [h(2)]: hit("tt1") }, NOW)).toMatchObject({ imdbId: "tt1" });
    expect(knownMapping(group, { [h(1)]: hit(null, NOW - DAY) }, NOW)).toBe("miss");
    const old = NOW - MAPPING_RETRY_S * 1000 - 1;
    expect(knownMapping(group, { [h(1)]: hit(null, old) }, NOW)).toBeNull();
  });
});

describe("mapGroups", () => {
  it("stops before a lookup could exceed the subrequest budget, newest groups first", async () => {
    const list = groups(20);
    const budget = budgetFetch(async () => new Response("{}"), 3 * MAX_FETCHES_PER_LOOKUP);
    const looked: string[] = [];
    const table: MappingTable = {};
    const ran = await mapGroups(list, table, {
      budget,
      now: NOW,
      concurrency: 1,
      match: async (g) => {
        looked.push(g.key);
        // every lookup spends the worst case
        for (let i = 0; i < MAX_FETCHES_PER_LOOKUP; i++) await budget.fetch("https://x/");
        return null;
      },
    });
    expect(ran).toBe(3);
    expect(looked).toEqual(list.slice(0, 3).map((g) => g.key));
    expect(budget.used()).toBe(3 * MAX_FETCHES_PER_LOOKUP);
    expect(Object.keys(table)).toHaveLength(3);
  });

  it("records an outcome for every torrent of the group; a failure is no answer", async () => {
    const list = groupLibrary(
      [
        { hash: h(1), name: "Found.Film.2001.1080p", size: 1 },
        { hash: h(2), name: "Found.Film.2001.720p", size: 1 },
        { hash: h(3), name: "Broken.Film.2002.720p", size: 1 },
      ],
      parseRelease,
    );
    const table: MappingTable = {};
    await mapGroups(list, table, {
      budget: budgetFetch(fetch, 100),
      now: NOW,
      match: async (g): Promise<TitleMatch | null> => {
        if (g.title === "Broken Film") throw new Error("429");
        return { tmdbId: 1, imdbId: "tt7", name: "Found Film", year: 2001, poster: null };
      },
    });
    expect(table[h(1)]).toEqual({
      imdbId: "tt7",
      name: "Found Film",
      poster: null,
      year: 2001,
      at: NOW,
    });
    expect(table[h(2)]).toEqual(table[h(1)]);
    // a failure is marked, not taken for an answer: the group stays due
    expect(table[h(3)]).toMatchObject({ failed: true, imdbId: null, name: null });
    expect(lookupDue(list.find((g) => g.title === "Broken Film") as LibraryGroup, table, NOW)).toBe(
      true,
    );
  });

  it("skips groups the table already answers", async () => {
    const list = groups(2);
    let calls = 0;
    const table: MappingTable = { [h(1)]: hit("tt1"), [h(2)]: hit(null) };
    const ran = await mapGroups(list, table, {
      budget: budgetFetch(fetch, 100),
      now: NOW,
      match: async () => {
        calls++;
        return null;
      },
    });
    expect([ran, calls]).toEqual([0, 0]);
  });
});

describe("budgetFetch", () => {
  it("counts calls and refuses past the maximum", async () => {
    const b = budgetFetch(async () => new Response("ok"), 1);
    await b.fetch("https://x/");
    await expect(b.fetch("https://x/")).rejects.toThrow(/budget/);
    expect(b.used()).toBe(1);
  });
});

describe("pruneTable", () => {
  it("drops torrents that left the library", () => {
    expect(
      Object.keys(pruneTable({ [h(1)]: hit("tt1"), [h(2)]: hit("tt2") }, new Set([h(2)]))),
    ).toEqual([h(2)]);
  });
});

const fakeIds = (imdbId: string | null): AnimeIdResolver => ({
  byKitsu: async (kitsuId) => ({
    kitsuId,
    anidbId: 1,
    malId: null,
    anilistId: null,
    tvdbId: 9,
    tvdbSeason: 1,
    episodeOffset: 0,
    imdbId,
    tmdbMovieId: null,
    tmdbShowId: 77,
  }),
  byTvdb: async () => [],
});

const kitsuFetch = (data: unknown[]) => {
  const urls: URL[] = [];
  const f = (async (input: RequestInfo | URL) => {
    urls.push(new URL(input instanceof Request ? input.url : input));
    return new Response(JSON.stringify({ data }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { f, urls };
};

const FRIEREN = {
  id: "46474",
  attributes: {
    canonicalTitle: "Sousou no Frieren",
    titles: { en: "Frieren: Beyond Journey's End", en_jp: "Sousou no Frieren" },
    startDate: "2023-09-29",
    subtype: "TV",
    posterImage: { small: "https://media.kitsu.example/p.jpg" },
  },
};

describe("anime names", () => {
  const [anime] = groupLibrary(
    [{ hash: h(1), name: "[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCD1234].mkv", size: 1 }],
    parseRelease,
  );
  const tmdbMiss: TmdbSearch = { find: async () => null };

  it("finds the Kitsu entry by title and maps it to an IMDb id", async () => {
    const { f, urls } = kitsuFetch([FRIEREN]);
    const found = await matchGroup(anime as LibraryGroup, {
      tmdb: tmdbMiss,
      ids: fakeIds("tt22248376"),
      fetch: f,
    });
    expect(found).toEqual({
      tmdbId: 77,
      imdbId: "tt22248376",
      name: "Frieren: Beyond Journey's End",
      year: 2023,
      poster: "https://media.kitsu.example/p.jpg",
    });
    expect(urls[0]?.searchParams.get("filter[text]")).toBe("Sousou no Frieren");
  });

  it("ignores Kitsu entries of another title or kind, and non-anime names", async () => {
    const { f } = kitsuFetch([
      { ...FRIEREN, attributes: { ...FRIEREN.attributes, subtype: "movie" } },
    ]);
    expect(
      await findAnime("series", "Sousou no Frieren", null, { ids: fakeIds("tt1"), fetch: f }),
    ).toBeNull();
    const other = kitsuFetch([FRIEREN]);
    expect(
      await findAnime("series", "Frieren Two", null, { ids: fakeIds("tt1"), fetch: other.f }),
    ).toBeNull();
    const [film] = groups(1);
    const never = kitsuFetch([FRIEREN]);
    expect(
      await matchGroup(film as LibraryGroup, {
        tmdb: tmdbMiss,
        ids: fakeIds("tt1"),
        fetch: never.f,
      }),
    ).toBeNull();
    expect(never.urls).toHaveLength(0);
  });
});

describe("misses are answers only", () => {
  const LIB = [
    "Inglourious Basterds 2009",
    "Braveheart 1995",
    "The Exorcist 1973",
    "Jack Reacher 2012",
    "Shawshank Redemption 1994 BD Rip",
    "Dracula Dead and Loving It 1995",
    "Justice League Snyders Cut 2021",
  ];
  const library = (names: string[]) =>
    groupLibrary(
      names.map((name, i) => ({ hash: h(i + 1), name, size: 1 })),
      parseRelease,
    );

  it("records no miss when there is no title search to ask (no TMDB key)", async () => {
    const list = library(LIB);
    const table: MappingTable = {};
    await mapGroups(list, table, {
      budget: budgetFetch(fetch, 1000),
      now: NOW,
      match: (g) => matchGroup(g, { tmdb: null, ids: null }),
    });
    expect(list.map((g) => knownMapping(g, table, NOW))).toEqual(LIB.map(() => null));
    expect(list.every((g) => lookupDue(g, table, NOW))).toBe(true);
  });

  it("a failing lookup doesn't hold up the titles behind it", async () => {
    // the newest titles fail every time (rate limit, timeout); the older ones must still map
    const list = library([...["A", "B", "C", "D"].map((t) => `Failing ${t} 2001`), ...LIB]);
    const table: MappingTable = {};
    const looked: string[] = [];
    const view = async () => {
      let spent = 0;
      await mapGroups(list, table, {
        budget: { used: () => spent, max: 6 * MAX_FETCHES_PER_LOOKUP },
        now: NOW,
        concurrency: 1,
        match: async (g): Promise<TitleMatch | null> => {
          spent += MAX_FETCHES_PER_LOOKUP;
          looked.push(g.title);
          if (g.title.startsWith("Failing")) throw new Error("TMDB: 429");
          return {
            tmdbId: 1,
            imdbId: `tt${looked.length}`,
            name: g.title,
            year: g.year,
            poster: null,
          };
        },
      });
    };
    await view();
    await view();
    const mapped = list.filter((g) => {
      const m = knownMapping(g, table, NOW);
      return m !== null && m !== "miss" && m.imdbId !== null;
    });
    expect(mapped.map((g) => g.title)).toEqual(LIB.map((n) => parseRelease(n).title));
  });

  it("a name without an IMDb id is asked again after the retry time", () => {
    const [g] = library(["Justice League Snyders Cut 2021"]);
    const named: Mapping = {
      imdbId: null,
      name: "Zack Snyder's Justice League",
      poster: null,
      year: 2021,
      at: NOW,
    };
    const table: MappingTable = { [h(1)]: named };
    expect(lookupDue(g as LibraryGroup, table, NOW + DAY)).toBe(false);
    expect(lookupDue(g as LibraryGroup, table, NOW + MAPPING_RETRY_S * 1000 + 1)).toBe(true);
  });
});

describe("mappingStore", () => {
  const kv = () => {
    const data = new Map<string, unknown>();
    const cache: SourceCache = {
      get: async <T>(key: string) => (data.get(key) as T | undefined) ?? null,
      put: async (key, value) => {
        data.set(key, structuredClone(value));
      },
    };
    return { data, cache };
  };

  it("leaves misses written by older versions behind (v1 → v2)", async () => {
    clearMappingMemo();
    const { data, cache } = kv();
    data.set("libmap:v1:movie:acct", { [h(1)]: hit(null) });
    expect(await mappingStore(cache, "acct", "movie").load()).toEqual({});
  });

  it("sees its own last write even when the KV read still returns the older table", async () => {
    clearMappingMemo();
    const { cache } = kv();
    const stale: SourceCache = {
      get: async () => null,
      put: (key, value, ttl) => cache.put(key, value, ttl),
    };
    await mappingStore(cache, "acct", "movie").save({ [h(1)]: hit("tt1") });
    expect(await mappingStore(stale, "acct", "movie").load()).toEqual({ [h(1)]: hit("tt1") });
    expect(await mappingStore(stale, "other", "movie").load()).toEqual({});
  });
});
