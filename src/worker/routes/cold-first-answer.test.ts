/**
 * The first answer of a cold request (every cache empty) under the stream route's deadline:
 * what is known to play at once (the account's library, releases the learned database saw
 * cached) always makes it, with whatever the sources found by the cut; a list without streams
 * only when nothing at all is known yet. Stage times as seen live: meta 1.5 s, sources 3-8 s,
 * a TorBox cache check 1.1 s.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import type { PreviewResult } from "@shared/api.ts";
import { CHECK_ESTIMATE_PREFIX } from "../check-estimate.ts";
import type { SourceResult, StremioStream } from "../core/types.ts";
import { PARTIAL_CLIENT_MAX_AGE_S, STREAM_DEADLINE_MS } from "../deadline.ts";
import { freshAfter } from "../sources/learned.ts";
import { release, slowHarness, streamTitles, timedGet, type Slowness } from "./deadline-fakes.ts";
import { INDEXER_SOURCE_ID, seedAddon, T0 } from "./test-fakes.ts";

const META_MS = 1_500;
const CHECK_MS = 1_100;
const LIB = release("Breaking.Bad.S01E02.2160p.WEB-DL", "1".repeat(40), {
  sizeBytes: 1_000_000_000,
  origin: "library",
});
const LEARNED = release("Breaking.Bad.S01E02.1080p.BluRay", "2".repeat(40), {
  sizeBytes: 2_000_000_000,
});
const FAST = release("Breaking.Bad.S01E02.720p.WEB-DL", "3".repeat(40), {
  sizeBytes: 3_000_000_000,
});
const SLOW_3S = release("Breaking.Bad.S01E02.2160p.BluRay.REMUX", "4".repeat(40), {
  sizeBytes: 4_000_000_000,
});
const SLOW_8S = release("Breaking.Bad.S01E02.1080p.WEB-DL", "5".repeat(40), {
  sizeBytes: 5_000_000_000,
});
const SLOW_SOURCES = [
  { id: "src-slow-3", ms: 3_000, results: [SLOW_3S] },
  // the slowest within its 8 s source timeout
  { id: "src-slow-8", ms: 7_500, results: [SLOW_8S] },
];

type Body = { streams: StremioStream[]; cacheMaxAge: number };

/** the learned database saw `r` cached on TorBox just now (by the request's IMDb id) */
async function learnCached(h: ReturnType<typeof slowHarness>, r: SourceResult) {
  const at = new Date(T0).toISOString();
  const fresh = freshAfter(T0);
  await h.repo.learnHashes(
    [
      {
        infoHash: r.infoHash ?? "",
        title: r.title,
        sizeBytes: r.sizeBytes,
        seeders: r.seeders,
        resolution: null,
        source: null,
        codec: null,
        group: null,
        origins: ["idx"],
        matches: [{ mediaKey: "imdb:tt0903747", season: 1, episode: 2 }],
      },
    ],
    at,
    fresh,
  );
  await h.repo.markLearnedCached("torbox", [r.infoHash ?? ""], at, fresh);
}

async function setup(
  s: Slowness,
  opts: { learned?: SourceResult[]; filters?: Partial<FilterProfile> } = {},
) {
  const h = slowHarness(s);
  for (const r of opts.learned ?? []) await learnCached(h, r);
  const addon = await seedAddon(h.repo, {
    id: crypto.randomUUID(),
    filters: { ...DEFAULT_FILTERS, ...opts.filters },
  });
  const get = async () => {
    const out = await timedGet(h, `/u/${addon.token}/stream/series/tt0903747:1:2.json`);
    return { ...out, body: (await out.res.json()) as Body };
  };
  return { h, addon, get };
}

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("cold first answer under the deadline", () => {
  it("carries the library, the learned cached releases and what the sources found by the cut", async () => {
    const { h, get } = await setup(
      {
        metaMs: META_MS,
        library: { ms: 800, results: [LIB] },
        sources: [{ id: INDEXER_SOURCE_ID, ms: 150, results: [FAST] }, ...SLOW_SOURCES],
        checkMs: CHECK_MS,
      },
      { learned: [LEARNED] },
    );
    const first = await get();
    expect(first.ms).toBeLessThanOrEqual(STREAM_DEADLINE_MS);
    expect(streamTitles(first.body.streams)).toEqual([LIB.title, LEARNED.title, FAST.title].sort());
    expect(first.body.cacheMaxAge).toBe(PARTIAL_CLIENT_MAX_AGE_S);
    expect(first.body.streams.at(-1)?.description).toMatch(/^More results are still loading\n/);

    // the slow sources finish after the response; the next request has everything
    await first.background();
    const next = await get();
    expect(streamTitles(next.body.streams)).toEqual(
      [LIB.title, LEARNED.title, FAST.title, SLOW_3S.title, SLOW_8S.title].sort(),
    );
    // what the checks took was stored for the next cut
    expect([...h.env.kv.store.keys()].some((k) => k.includes(CHECK_ESTIMATE_PREFIX))).toBe(true);
  });

  it("keeps what is known cached when the cache check cannot answer in time", async () => {
    const { get } = await setup(
      {
        // the meta alone takes 2.5 s: a check started then answers after the deadline
        metaMs: 2_500,
        library: { ms: 800, results: [LIB] },
        sources: [{ id: INDEXER_SOURCE_ID, ms: 150, results: [FAST] }, ...SLOW_SOURCES],
        checkMs: CHECK_MS,
      },
      { learned: [LEARNED] },
    );
    const first = await get();
    expect(first.ms).toBeLessThanOrEqual(STREAM_DEADLINE_MS);
    // cachedOnly: the indexer's release is unknown until the check answers
    expect(streamTitles(first.body.streams)).toEqual([LIB.title, LEARNED.title].sort());
    expect(first.body.cacheMaxAge).toBe(PARTIAL_CLIENT_MAX_AGE_S);
    await first.background();
  });

  it("answers at once when what is known cached fills the addon's caps", async () => {
    const { get } = await setup(
      {
        metaMs: META_MS,
        library: { ms: 800, results: [LIB] },
        sources: [{ id: INDEXER_SOURCE_ID, ms: 3_000, results: [FAST] }, ...SLOW_SOURCES],
        checkMs: CHECK_MS,
      },
      { learned: [LEARNED], filters: { maxResults: 2, maxPerResolution: 0 } },
    );
    const first = await get();
    // right after the meta: no waiting for the sources or the cache check
    expect(first.ms).toBeLessThan(META_MS + 200);
    expect(streamTitles(first.body.streams)).toEqual([LIB.title, LEARNED.title].sort());
    expect(first.body.cacheMaxAge).toBe(PARTIAL_CLIENT_MAX_AGE_S);
    await first.background();
  });

  it("says it is the first search only when nothing at all is known yet", async () => {
    const { get } = await setup({
      metaMs: META_MS,
      sources: [{ id: INDEXER_SOURCE_ID, ms: 3_000, results: [FAST] }, ...SLOW_SOURCES],
      checkMs: CHECK_MS,
    });
    const first = await get();
    expect(first.ms).toBeLessThanOrEqual(STREAM_DEADLINE_MS);
    expect(first.body.streams).toHaveLength(1);
    expect(first.body.streams[0]?.description).toMatch(/^First search for this episode\n/);
    await first.background();
  });
});

describe("preview cold=1", () => {
  it("bypasses every KV cache: a warm meta is fetched again, nothing is written", async () => {
    const { h, addon } = await setup({
      metaMs: META_MS,
      sources: [{ id: INDEXER_SOURCE_ID, ms: 100, results: [FAST] }],
      checkMs: CHECK_MS,
    });
    const preview = async (query: string) => {
      const out = await timedGet(
        h,
        `/api/addons/${addon.id}/preview?type=series&id=tt0903747:1:2&timings=1${query}`,
        "http://localhost:8787",
      );
      await out.background();
      return (await out.res.json()) as PreviewResult;
    };
    await preview("");
    const writes = h.env.kv.puts;
    const reads = h.env.kv.gets;
    const cold = await preview("&cold=1&deadline=1");
    expect(cold.streams.map((s) => s.release)).toEqual([FAST.title]);
    expect(h.env.kv.puts).toBe(writes);
    expect(h.env.kv.gets).toBe(reads);
    expect(cold.timings?.find((t) => t.stage === "meta")?.ms).toBe(META_MS);
  });
});
