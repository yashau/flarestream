import { describe, expect, it } from "vite-plus/test";
import type { Candidate, SourceResult } from "../core/types.ts";
import { MemoryLearnedStore } from "../db/learned-store.ts";
import { engine } from "../engine/index.ts";
import {
  createLearnedLookup,
  freshAfter,
  LEARN_MAX_PER_SEARCH,
  learnedEntries,
  mediaKeys,
} from "./learned.ts";
import { MOVIE_META, MOVIE_REQ, SERIES_META, SERIES_REQ } from "./test-ctx.ts";

const hash = (i: number) => i.toString(16).padStart(40, "0");
function cand(
  i: number,
  title: string,
  over: Partial<SourceResult> = {},
  cached: boolean | null = null,
): Candidate {
  return {
    infoHash: hash(i),
    result: {
      infoHash: hash(i),
      title,
      sizeBytes: 1000 + i,
      seeders: i,
      origin: "idx",
      magnet: null,
      downloadUrl: null,
      origins: ["Jackett"],
      ...over,
    },
    parsed: engine.parseRelease(title),
    cached,
  };
}
const NOW = Date.parse("2026-12-10T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

describe("learned entries", () => {
  it("keys every media id of the request", () => {
    expect(mediaKeys(SERIES_REQ, SERIES_META)).toEqual([
      "imdb:tt0903747",
      "tmdb:1396",
      "tvdb:81189",
    ]);
    expect(mediaKeys({ ...SERIES_REQ, rawId: "kitsu:7:1", imdbId: null }, null)).toEqual([
      "kitsu:7",
    ]);
  });

  it("writes episodes, multi-episode releases and season packs as the right rows", () => {
    const entries = learnedEntries(
      [
        cand(1, "Breaking.Bad.S01E02.1080p.WEB-DL"),
        cand(2, "Breaking.Bad.S01E01-E03.720p"),
        cand(3, "Breaking.Bad.S01.1080p.BluRay"),
        cand(4, "Breaking.Bad.S01-S02.2160p"),
      ],
      { ...SERIES_REQ, tmdbId: null },
      { ...SERIES_META, tmdbId: null, tvdbId: null },
    );
    const rows = (i: number) =>
      entries.find((e) => e.infoHash === hash(i))?.matches.map((m) => [m.season, m.episode]);
    expect(rows(1)).toEqual([[1, 2]]);
    expect(rows(2)).toEqual([
      [1, 1],
      [1, 2],
      [1, 3],
    ]);
    expect(rows(3)).toEqual([[1, -1]]);
    expect(rows(4)).toEqual([
      [1, -1],
      [2, -1],
    ]);
    expect(entries[0]?.matches[0]?.mediaKey).toBe("imdb:tt0903747");
  });

  it("bounds the batch, prefers cached / seeded, skips what only the learned source said", () => {
    const many = Array.from({ length: 80 }, (_, i) =>
      cand(i + 1, "Movie.1994.1080p", {}, i === 0 ? true : null),
    );
    many.push(cand(500, "Movie.1994.720p", { origins: ["learned"] }));
    const entries = learnedEntries(many, MOVIE_REQ, MOVIE_META);
    expect(entries).toHaveLength(LEARN_MAX_PER_SEARCH);
    expect(entries[0]?.infoHash).toBe(hash(1));
    expect(entries[1]?.infoHash).toBe(hash(80));
    expect(entries.some((e) => e.infoHash === hash(500))).toBe(false);
    expect(entries[0]?.matches).toEqual([
      { mediaKey: "imdb:tt0111161", season: -1, episode: -1 },
      { mediaKey: "tmdb:278", season: -1, episode: -1 },
    ]);
    expect(entries[0]).toMatchObject({ resolution: "1080p", origins: ["Jackett"] });
  });
});

describe("learned lookup", () => {
  it("answers episode requests with the episode and its season packs", async () => {
    const store = new MemoryLearnedStore();
    const entries = learnedEntries(
      [
        cand(1, "Breaking.Bad.S01E02.1080p"),
        cand(2, "Breaking.Bad.S01.1080p"),
        cand(3, "Breaking.Bad.S01E03.1080p"),
        cand(4, "Breaking.Bad.S02.1080p"),
      ],
      SERIES_REQ,
      SERIES_META,
    );
    await store.learnHashes(entries, iso(NOW), freshAfter(NOW));
    const out = await createLearnedLookup(store).search(SERIES_META, SERIES_REQ, 50);
    expect(out.map((r) => r.infoHash ?? "").sort((a, b) => a.localeCompare(b))).toEqual([
      hash(1),
      hash(2),
    ]);
    expect(out[0]).toMatchObject({ origin: "learned", magnet: null });
    // the request may come with only one of the ids
    const byTvdb = await createLearnedLookup(store).search(
      { ...SERIES_META, imdbId: null, tmdbId: null },
      { ...SERIES_REQ, imdbId: null, rawId: "tvdb:81189:1:2", tvdbId: 81189 },
      50,
    );
    expect(byTvdb).toHaveLength(2);
  });

  it("does not rewrite hashes seen within the refresh window", async () => {
    const store = new MemoryLearnedStore();
    const e = learnedEntries([cand(1, "Movie.1994.1080p", { seeders: 5 })], MOVIE_REQ, MOVIE_META);
    await store.learnHashes(e, iso(NOW), freshAfter(NOW));
    const later = NOW + 3600_000;
    const e2 = learnedEntries([cand(1, "Movie.1994.1080p", { seeders: 9 })], MOVIE_REQ, MOVIE_META);
    await store.learnHashes(e2, iso(later), freshAfter(later));
    expect(store.hashes.get(hash(1))).toMatchObject({ seeders: 5, lastSeenAt: iso(NOW) });
    const muchLater = NOW + 25 * 3600_000;
    await store.learnHashes(e2, iso(muchLater), freshAfter(muchLater));
    expect(store.hashes.get(hash(1))).toMatchObject({ seeders: 9, lastSeenAt: iso(muchLater) });
  });
});

describe("learned sizes", () => {
  it("learns exact sizes only, never a rounded one as if it were exact", () => {
    const entries = learnedEntries(
      [
        cand(1, "Breaking.Bad.S01E02.1080p.WEB-DL", { sizeBytes: 1_503_238_554 }),
        cand(2, "Breaking.Bad.S01E02.720p.WEB-DL", {
          sizeBytes: 1_400_000_000,
          sizeTolerance: 156_925_645,
        }),
      ],
      SERIES_REQ,
      SERIES_META,
    );
    // most seeded first
    expect(entries.map((e) => [e.infoHash, e.sizeBytes])).toEqual([
      [hash(2), null],
      [hash(1), 1_503_238_554],
    ]);
  });
});
