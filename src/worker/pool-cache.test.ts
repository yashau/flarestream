import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS, filterProfileSchema } from "@shared/filters.ts";
import { FRESH_WAIT_MS, FRESHNESS } from "./freshness.ts";
import { sha256Hex } from "./lib/crypto.ts";
import {
  cachedPool,
  FILTER_FIELD_USE,
  poolCacheKey,
  type PoolCacheContext,
  type PoolSettings,
} from "./pool-cache.ts";
import { memoryKv } from "./sources/fetch-mock.ts";
import type { StreamPool } from "./stream-pool.ts";

afterEach(() => {
  vi.useRealTimers();
});

const pool = (hashes: string[], warnings: string[] = []): StreamPool => ({
  meta: null,
  candidates: hashes.map((h) => ({
    infoHash: h,
    result: {
      infoHash: h,
      title: h,
      sizeBytes: 1,
      seeders: null,
      origin: "idx",
      magnet: null,
      downloadUrl: null,
    },
    parsed: {
      title: h,
      year: null,
      resolution: "1080p",
      source: "webdl",
      codec: "hevc",
      visual: [],
      audio: [],
      channels: null,
      languages: [],
      seasons: [],
      episodes: [],
      isPack: false,
      isComplete: false,
      group: null,
      isExtra: false,
    },
    cached: true,
  })),
  groups: hashes.map((_, i) => i),
  tiers: hashes.map(() => 2),
  totalFound: hashes.length,
  warnings,
});

const hashesOf = (p: StreamPool) => p.candidates.map((c) => c.infoHash);

function context(over: Partial<PoolCacheContext> = {}) {
  let now = 0;
  const background: Promise<unknown>[] = [];
  const ctx: PoolCacheContext = {
    kv: memoryKv(),
    key: "streams:test",
    now: () => now,
    background: (work) => void background.push(work()),
    search: vi.fn(async () => pool(["a"])),
    bounds: () => FRESHNESS.cold,
    pinned: async () => null,
    merge: async (fresh, previous) =>
      pool([...new Set([...hashesOf(fresh), ...hashesOf(previous)])], fresh.warnings),
    ...over,
  };
  return { ctx, background, setNow: (ms: number) => (now = ms) };
}

describe("pool cache: freshness", () => {
  it("serves a young entry, refreshes an older one in the background, an old one first", async () => {
    const { ctx, background, setNow } = context();
    const search = vi.mocked(ctx.search);
    expect(await cachedPool(ctx)).toMatchObject({ fromCache: false });
    setNow((FRESHNESS.cold.refreshAfterS - 1) * 1000);
    expect(await cachedPool(ctx)).toMatchObject({ fromCache: true, refreshing: false });
    expect(search).toHaveBeenCalledTimes(1);

    search.mockResolvedValueOnce(pool(["b"]));
    setNow(FRESHNESS.cold.refreshAfterS * 1000);
    const stale = await cachedPool(ctx);
    expect(stale).toMatchObject({ fromCache: true, refreshing: true });
    expect(hashesOf(stale)).toEqual(["a"]);
    await Promise.all(background);
    expect(hashesOf(await cachedPool(ctx))).toEqual(["b"]);

    search.mockResolvedValueOnce(pool(["c"]));
    setNow((FRESHNESS.cold.refreshAfterS + FRESHNESS.cold.mustRefreshAfterS) * 1000);
    const current = await cachedPool(ctx);
    expect(current).toMatchObject({ fromCache: false });
    expect(hashesOf(current)).toEqual(["c"]);
  });

  it("serves the cached list when the search must run but is slow; it finishes after", async () => {
    vi.useFakeTimers();
    const { ctx, background, setNow } = context();
    await cachedPool(ctx);
    let finish: (p: StreamPool) => void = () => {};
    vi.mocked(ctx.search).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    setNow(FRESHNESS.cold.mustRefreshAfterS * 1000);
    const served = cachedPool(ctx);
    await vi.advanceTimersByTimeAsync(FRESH_WAIT_MS);
    expect(await served).toMatchObject({ fromCache: true, refreshing: true });
    expect(hashesOf(await served)).toEqual(["a"]);
    finish(pool(["late"]));
    await Promise.all(background);
    vi.useRealTimers();
    expect(hashesOf(await cachedPool(ctx))).toEqual(["late"]);
  });

  it("runs one search per key at a time, however many requests wait for it", async () => {
    const { ctx, setNow } = context();
    await cachedPool(ctx);
    const search = vi.mocked(ctx.search);
    search.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(() => resolve(pool(["n"])), 5)),
    );
    setNow(FRESHNESS.cold.mustRefreshAfterS * 1000);
    const served = await Promise.all([cachedPool(ctx), cachedPool(ctx), cachedPool(ctx)]);
    expect(search).toHaveBeenCalledTimes(2);
    for (const s of served) expect(hashesOf(s)).toEqual(["n"]);
  });

  it("merges a degraded refresh's new results into the good list; never wipes it", async () => {
    const { ctx, setNow } = context();
    await cachedPool(ctx);
    const search = vi.mocked(ctx.search);
    // one source failed, another found a new release: both show
    search.mockResolvedValueOnce(pool(["new"], ["Indexer search failed: timeout"]));
    setNow(FRESHNESS.cold.mustRefreshAfterS * 1000);
    expect(hashesOf(await cachedPool(ctx)).sort()).toEqual(["a", "new"]);
    // everything failed: the list stands (flagged, so it is retried within a minute)
    search.mockResolvedValueOnce(pool([], ["Indexer search failed: timeout"]));
    setNow(FRESHNESS.cold.mustRefreshAfterS * 2000);
    const kept = await cachedPool(ctx);
    expect(hashesOf(kept).sort()).toEqual(["a", "new"]);
    expect(kept.warnings).toEqual(["Indexer search failed: timeout"]);
    setNow(FRESHNESS.cold.mustRefreshAfterS * 2000 + 61_000);
    await cachedPool(ctx);
    expect(search).toHaveBeenCalledTimes(4);
  });
});

describe("pool cache key", () => {
  const base: PoolSettings = {
    addonId: "addon-1",
    filters: DEFAULT_FILTERS,
    account: { id: "acc1", provider: "torbox", apiKey: "key-1" },
    sourcesStamp: "1|2026-12-10T12:00:00.000Z",
    req: { type: "series", rawId: "tt0903747:1:2" },
  };

  it("moves with every setting that changes the search, not with the per-list limits", async () => {
    const key = await poolCacheKey(base);
    expect(key).toMatch(/^streams:v\d+:addon-1:[0-9a-f]{16}:series:tt0903747:1:2$/);
    expect(key).not.toContain("key-1");
    const changed = [
      { ...base, filters: { ...DEFAULT_FILTERS, cachedOnly: !DEFAULT_FILTERS.cachedOnly } },
      // the opt-in library key re-ranks: a new pool
      {
        ...base,
        filters: { ...DEFAULT_FILTERS, sort: [...DEFAULT_FILTERS.sort, "library" as const] },
      },
      { ...base, account: { ...base.account, apiKey: "key-2" } },
      { ...base, account: { ...base.account, id: "acc2" } },
      { ...base, sourcesStamp: "1|2026-12-10T12:00:01.000Z" },
      { ...base, sourcesStamp: "0|" },
    ];
    for (const s of changed) expect(await poolCacheKey(s)).not.toBe(key);
    const limits = {
      ...base,
      filters: { ...DEFAULT_FILTERS, maxResults: 3, maxPerResolution: 1, maxPerSource: 2 },
    };
    expect(await poolCacheKey(limits)).toBe(key);
    // the stream style is applied when serving: changing it reuses the pool
    for (const format of [
      { style: "tv" as const },
      { style: "custom" as const, name: "{tag} {resolution}", description: "{file}" },
    ]) {
      expect(await poolCacheKey({ ...base, filters: { ...DEFAULT_FILTERS, format } })).toBe(key);
    }
  });

  it("classifies every filter field; only these stay out of the key", () => {
    // a new field must be put in FILTER_FIELD_USE (the Record type also insists)
    expect(Object.keys(FILTER_FIELD_USE).sort()).toEqual(
      Object.keys(filterProfileSchema.shape).sort(),
    );
    const excluded = Object.entries(FILTER_FIELD_USE)
      .filter(([, use]) => use !== "search")
      .map(([field, use]) => `${field}:${use}`)
      .sort();
    expect(excluded).toEqual([
      "browse:catalog",
      "format:serve",
      "libraryCatalog:catalog",
      "maxPerResolution:serve",
      "maxPerSource:serve",
      "maxResults:serve",
      // acts after a play only (precache-next.ts)
      "precacheNext:serve",
    ]);
  });

  it("ignores catalog-only settings: switching the library catalog re-runs no search", async () => {
    const key = await poolCacheKey(base);
    for (const libraryCatalog of [true, false]) {
      expect(await poolCacheKey({ ...base, filters: { ...DEFAULT_FILTERS, libraryCatalog } })).toBe(
        key,
      );
    }
    // a search setting next to it still counts
    const hidden = { ...DEFAULT_FILTERS, libraryCatalog: false, hideUnreleased: true };
    expect(await poolCacheKey({ ...base, filters: hidden })).not.toBe(key);
  });

  it("keeps the keys of existing entries (same fingerprint as before the classification)", async () => {
    const { maxResults: _m, maxPerResolution: _p, ...searched } = DEFAULT_FILTERS;
    const before = await sha256Hex(
      JSON.stringify([searched, "acc1", "torbox", "key-1", base.sourcesStamp]),
    );
    expect(await poolCacheKey(base)).toContain(`:${before.slice(0, 16)}:`);
  });
});
