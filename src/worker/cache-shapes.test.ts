/**
 * Version enforcement for caches whose entries outlive a deploy. Each test stores a fixture
 * built with EVERY field of the cached type (Full<T>: optional fields required, nulls
 * excluded), so adding, removing, renaming or retyping a field forces the fixture to change,
 * which changes its shape fingerprint. A fingerprint is recorded per cache version below:
 *
 *   the cached data shape changed  ->  bump that cache's version and ADD a line for it.
 *
 * Never edit an existing line: a recorded version stands for the data written under it,
 * still sitting in KV. A pure formatting change needs no bump: pools hold data and are
 * formatted per request (pipeline.ts), so it applies without a search.
 */
import { describe, expect, it } from "vite-plus/test";
import type {
  Availability,
  Candidate,
  MediaMeta,
  ParsedRelease,
  SourceResult,
} from "./core/types.ts";
import { LINK_CACHE_PREFIX, type CachedLink } from "./debrid/common.ts";
import { TORBOX_AVAILABILITY_PREFIX } from "./debrid/torbox.ts";
import { sha256Hex } from "./lib/crypto.ts";
import { META_CACHE_VERSION, type MetaCacheEntry } from "./meta/provider.ts";
import { POOL_CACHE_VERSION, type PoolCacheEntry } from "./pool-cache.ts";
import { SOURCE_CACHE_PREFIX, type SourceCacheEntry } from "./sources/pool.ts";

/** T with every field present and non-null, all the way down */
type Full<T> = T extends readonly (infer U)[]
  ? Full<U>[]
  : T extends object
    ? { [K in keyof T]-?: Full<Exclude<T[K], null | undefined>> }
    : T;

/** keys and value types of what KV holds (JSON), arrays as the union of their items */
function shapeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return `[${[...new Set(v.map(shapeOf))].sort().join("|")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${k}:${shapeOf(o[k])}`)
      .join(",")}}`;
  }
  return typeof v;
}

async function fingerprint(...stored: unknown[]): Promise<string> {
  const shapes = stored.map((v) => shapeOf(JSON.parse(JSON.stringify(v))));
  return (await sha256Hex(shapes.join("\n"))).slice(0, 16);
}

/** checks the fingerprint recorded for `version` (and that it is the newest one) */
async function expectRecorded(
  history: Record<string, string>,
  version: string,
  actual: string,
): Promise<void> {
  const versions = Object.keys(history);
  expect(versions.at(-1), "the current version is the last line").toBe(version);
  expect(new Set(Object.values(history)).size, "every version has its own shape").toBe(
    versions.length,
  );
  expect(
    actual,
    `the cached shape of version ${version} changed: bump the version and add a line`,
  ).toBe(history[version]);
}

const META: Full<MediaMeta> = {
  type: "series",
  imdbId: "tt0903747",
  tmdbId: 1396,
  tvdbId: 81189,
  title: "Breaking Bad",
  aliases: ["BB"],
  year: 2008,
  seasonEpisodeCounts: { 1: 7 },
  absoluteEpisode: 2,
  airDate: "2008-01-27",
  anilistId: 1,
  malId: 2,
  kitsuId: 3,
  anidbId: 4,
  localTitles: { "ru-RU": "Во все тяжкие" },
  originalLanguage: "en",
  animation: true,
  runtimeMinutes: 47,
  releaseDates: { theatrical: "2008-01-20", digital: "2008-02-01", primary: "2008-01-20" },
  nextEpisode: { season: 6, episode: 1, airDate: "2026-12-11" },
  episodeAirDate: "2008-01-27",
  lastAirDate: "2013-09-29",
};

const RESULT: Full<SourceResult> = {
  infoHash: "a".repeat(40),
  title: "Breaking.Bad.S01E02.1080p.WEB-DL",
  sizeBytes: 1,
  sizeTolerance: 1,
  seeders: 1,
  origin: "idx",
  magnet: "magnet:?xt=urn:btih:a",
  downloadUrl: "https://indexer.example.com/dl/1",
  cached: true,
  origins: ["Indexer"],
  fileIdx: 1,
};

const PARSED: Full<ParsedRelease> = {
  title: "Breaking Bad",
  year: 2008,
  resolution: "1080p",
  source: "webdl",
  codec: "avc",
  visual: ["hdr"],
  audio: ["ddp"],
  channels: "5.1",
  languages: ["en"],
  subtitles: ["en"],
  dubbed: true,
  seasons: [1],
  episodes: [2],
  isPack: false,
  isComplete: false,
  group: "GRP",
  isExtra: false,
  airDate: "2008-01-27",
};

const CANDIDATE: Full<Candidate> = {
  infoHash: "a".repeat(40),
  result: RESULT,
  parsed: PARSED,
  cached: true,
  inLibrary: true,
  file: { id: "1", name: "a.mkv", sizeBytes: 1, videoHash: "8e245d9679d31e12" },
};

describe("cache shapes", () => {
  it("stream pools (streams:v<POOL_CACHE_VERSION>:)", async () => {
    const entry: Full<PoolCacheEntry> = {
      at: 1,
      pinned: "a".repeat(40),
      out: {
        meta: META,
        candidates: [CANDIDATE],
        groups: [0],
        tiers: [3],
        totalFound: 1,
        warnings: ["w"],
        matched: 1,
        debridIssue: "auth",
        sourceRuns: [{ id: "s", label: "l", count: 1, ms: 1, error: "e", code: "auth" }],
        hints: { preferGroups: { best: ["GRP"], alternatives: ["ALT"] } },
      },
    };
    const history: Record<string, string> = {
      "6": "f70c812587d2705d",
      "7": "286ec9f89aa104d1",
    };
    await expectRecorded(history, String(POOL_CACHE_VERSION), await fingerprint(entry));
  });

  it("metadata (meta:<META_CACHE_VERSION>:)", async () => {
    const hit: Full<Extract<MetaCacheEntry, { hit: unknown }>> = {
      hit: {
        meta: META,
        absoluteByEpisode: { "1:2": 2 },
        episodeAirDates: { "1:2": "2008-01-27" },
        sources: ["tmdb"],
      },
    };
    const miss: Full<Extract<MetaCacheEntry, { miss: true }>> = { miss: true };
    const history: Record<string, string> = {
      v6: "5375850dcc66057c",
    };
    await expectRecorded(history, META_CACHE_VERSION, await fingerprint(hit, miss));
  });

  it("resolved links (dl:v<n>:)", async () => {
    const link: Full<CachedLink> = { url: "https://cdn.example.com/f", filename: "f.mkv" };
    const history: Record<string, string> = {
      "dl:v2:": "2a37b6d515cce62c",
    };
    await expectRecorded(history, LINK_CACHE_PREFIX, await fingerprint(link));
  });

  it("TorBox availability (tb:avail:v<n>:)", async () => {
    const answer: Record<string, Full<Availability>> = {
      ["a".repeat(40)]: {
        cached: true,
        files: [{ id: "1", name: "a.mkv", sizeBytes: 1, videoHash: "8e245d9679d31e12" }],
      },
    };
    const history: Record<string, string> = {
      "tb:avail:v1:": "2662a5363549f9c1",
      "tb:avail:v2:": "6095657094c2f746",
    };
    await expectRecorded(history, TORBOX_AVAILABILITY_PREFIX, await fingerprint(answer, 4));
  });

  it("source cache entries (src:): the envelope around each source's own data", async () => {
    // each source versions its own data in its key (e.g. "eztv:v3:"); this is the wrapper
    const entry: Full<SourceCacheEntry<string>> = { storedAt: 1, value: "x" };
    const history: Record<string, string> = {
      "src:": "028fb080ce993d8b",
    };
    await expectRecorded(history, SOURCE_CACHE_PREFIX, await fingerprint(entry));
  });
});
