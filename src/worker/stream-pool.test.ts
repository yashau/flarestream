import { describe, expect, it } from "vite-plus/test";
import { FAILED_HASH_CHUNK } from "./db/d1-repo.ts";
import { REFILL_POOL_MAX, withLimits, withoutFailed, type StreamPool } from "./stream-pool.ts";

function pool(resolutions: string[]): StreamPool {
  const hashes = resolutions.map((_, i) => String(i).repeat(40).slice(0, 40));
  return {
    meta: null,
    streams: hashes.map((h) => ({ name: h, description: h, url: `https://x/${h}` })),
    totalFound: hashes.length,
    previewRows: hashes.map((h) => ({
      name: h,
      description: h,
      cached: true,
      release: h,
      sizeBytes: 1,
    })),
    hashes,
    resolutions,
    warnings: [],
  };
}

describe("stream pool", () => {
  it("keeps the failed-hash lookup to one D1 statement", () => {
    expect(REFILL_POOL_MAX).toBeLessThanOrEqual(FAILED_HASH_CHUNK);
  });

  it("applies maxResults and maxPerResolution in rank order", () => {
    const p = pool(["2160p", "2160p", "1080p", "2160p", "1080p", "720p"]);
    const out = withLimits(p, { maxResults: 4, maxPerResolution: 2 });
    expect(out.resolutions).toEqual(["2160p", "2160p", "1080p", "1080p"]);
    expect(out.hashes).toEqual([p.hashes[0], p.hashes[1], p.hashes[2], p.hashes[4]]);
    expect(out.streams.map((s) => s.name)).toEqual(out.hashes);
    expect(out.previewRows.map((r) => r.name)).toEqual(out.hashes);
    // maxPerResolution 0 = no per-resolution cap
    expect(withLimits(p, { maxResults: 3, maxPerResolution: 0 }).resolutions).toEqual([
      "2160p",
      "2160p",
      "1080p",
    ]);
  });

  it("drops failed hashes before the limits, so lower-ranked streams move up", async () => {
    const p = pool(["2160p", "2160p", "1080p"]);
    const failed = await withoutFailed(p, async () => new Set([p.hashes[0] as string]));
    const out = withLimits(failed, { maxResults: 2, maxPerResolution: 1 });
    expect(out.hashes).toEqual([p.hashes[1], p.hashes[2]]);
  });

  it("leaves the pool alone when the lookup fails", async () => {
    const p = pool(["1080p"]);
    const out = await withoutFailed(p, async () => {
      throw new Error("D1 down");
    });
    expect(out.hashes).toEqual(p.hashes);
  });

  it("serves one stream per twin group; a failed kept stream gives way to its twin", async () => {
    // hashes 0 and 1 are one release (1 is the hidden twin), then 2 and 3
    const p = { ...pool(["1080p", "1080p", "1080p", "720p"]), groups: [0, 0, 1, 2] };
    expect(withLimits(p, { maxResults: 10, maxPerResolution: 0 }).hashes).toEqual([
      p.hashes[0],
      p.hashes[2],
      p.hashes[3],
    ]);
    // the twin doesn't count against the limits either
    expect(withLimits(p, { maxResults: 2, maxPerResolution: 0 }).hashes).toEqual([
      p.hashes[0],
      p.hashes[2],
    ]);
    const failed = await withoutFailed(p, async () => new Set([p.hashes[0] as string]));
    const out = withLimits(failed, { maxResults: 2, maxPerResolution: 0 });
    expect(out.hashes).toEqual([p.hashes[1], p.hashes[2]]);
    expect(out.groups).toEqual([0, 1]);
  });
});

describe("stream pool: the pinned pack", () => {
  // tiers: 3 library, 2 cached, 1 unknown, 0 not cached (pool order = rank order)
  const tiered = (resolutions: string[], tiers: number[]) => ({ ...pool(resolutions), tiers });
  const h = (p: StreamPool, ...idx: number[]) => idx.map((i) => p.hashes[i]);

  it("stays in its ranked place when the limits keep it", () => {
    const p = tiered(["2160p", "1080p", "720p"], [2, 2, 2]);
    const out = withLimits(p, { maxResults: 3, maxPerResolution: 0 }, p.hashes[1]);
    expect(out.hashes).toEqual(h(p, 0, 1, 2));
  });

  it("is served past maxResults, at the end of its tier", () => {
    const p = tiered(["2160p", "1080p", "1080p", "720p", "720p"], [2, 2, 1, 1, 0]);
    // pinned hash 3 (tier 1) is cut by maxResults 3 -> added after the last tier-1 stream
    const out = withLimits(p, { maxResults: 3, maxPerResolution: 0 }, p.hashes[3]);
    expect(out.hashes).toEqual(h(p, 0, 1, 2, 3));
    expect(out.resolutions).toEqual(["2160p", "1080p", "1080p", "720p"]);
    expect(out.streams.map((s) => s.name)).toEqual(out.hashes);
    expect(out.previewRows.map((r) => r.name)).toEqual(out.hashes);
    expect(out.tiers).toEqual([2, 2, 1, 1]);
    // pinned hash 4 (tier 0, last) -> the very end
    expect(withLimits(p, { maxResults: 2, maxPerResolution: 0 }, p.hashes[4]).hashes).toEqual(
      h(p, 0, 1, 4),
    );
  });

  it("is served past maxPerResolution, before the first stream of a lower tier", () => {
    const p = tiered(["1080p", "1080p", "1080p", "720p", "480p"], [2, 2, 2, 2, 1]);
    // one 1080p allowed: 0, 3, 4 kept; pinned 2 (tier 2) goes after 3 (tier 2), before 4
    const out = withLimits(p, { maxResults: 10, maxPerResolution: 1 }, p.hashes[2]);
    expect(out.hashes).toEqual(h(p, 0, 3, 2, 4));
  });

  it("without tiers (older cached pools) takes its rank position", () => {
    const p = pool(["1080p", "1080p", "720p", "480p"]);
    const out = withLimits(p, { maxResults: 10, maxPerResolution: 1 }, p.hashes[1]);
    expect(out.hashes).toEqual(h(p, 0, 1, 2, 3));
  });

  it("matches the hash case-insensitively and ignores hashes the pool doesn't hold", () => {
    const p = tiered(["1080p", "720p"], [2, 2]);
    const limits = { maxResults: 1, maxPerResolution: 0 };
    expect(withLimits(p, limits, p.hashes[1]?.toUpperCase()).hashes).toEqual(h(p, 0, 1));
    // filtered out of the pool (or never found): nothing is added
    expect(withLimits(p, limits, "f".repeat(40)).hashes).toEqual(h(p, 0));
    expect(withLimits(p, limits, null).hashes).toEqual(h(p, 0));
  });

  it("is not added when its same-release twin is already served", () => {
    const p = { ...tiered(["1080p", "1080p", "720p"], [2, 2, 2]), groups: [0, 0, 1] };
    const out = withLimits(p, { maxResults: 5, maxPerResolution: 0 }, p.hashes[1]);
    expect(out.hashes).toEqual(h(p, 0, 2));
  });
});
