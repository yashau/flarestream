import { describe, expect, it } from "vite-plus/test";
import type { Candidate } from "./core/types.ts";
import { FAILED_HASH_CHUNK } from "./db/d1-repo.ts";
import {
  poolHashes,
  REFILL_POOL_MAX,
  withLimits,
  withoutFailed,
  type StreamPool,
} from "./stream-pool.ts";

function candidate(hash: string, resolution: string): Candidate {
  return {
    infoHash: hash,
    result: {
      infoHash: hash,
      title: hash,
      sizeBytes: 1,
      seeders: null,
      origin: "idx",
      magnet: null,
      downloadUrl: null,
    },
    parsed: {
      title: hash,
      year: null,
      resolution: resolution as Candidate["parsed"]["resolution"],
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
  };
}

/** every entry its own group, all tier 2 (cached) unless overridden */
function pool(resolutions: string[]): StreamPool {
  const hashes = resolutions.map((_, i) => String(i).repeat(40).slice(0, 40));
  return {
    meta: null,
    candidates: hashes.map((h, i) => candidate(h, resolutions[i] ?? "")),
    groups: hashes.map((_, i) => i),
    tiers: hashes.map(() => 2),
    totalFound: hashes.length,
    warnings: [],
  };
}

const resolutionsOf = (p: StreamPool) => p.candidates.map((c) => c.parsed.resolution);

describe("stream pool", () => {
  it("keeps the failed-hash lookup to one D1 statement", () => {
    expect(REFILL_POOL_MAX).toBeLessThanOrEqual(FAILED_HASH_CHUNK);
  });

  it("applies maxResults and maxPerResolution in rank order", () => {
    const p = pool(["2160p", "2160p", "1080p", "2160p", "1080p", "720p"]);
    const hashes = poolHashes(p);
    const out = withLimits(p, { maxResults: 4, maxPerResolution: 2 });
    expect(resolutionsOf(out)).toEqual(["2160p", "2160p", "1080p", "1080p"]);
    expect(poolHashes(out)).toEqual([hashes[0], hashes[1], hashes[2], hashes[4]]);
    expect(out.groups).toEqual([0, 1, 2, 4]);
    expect(out.tiers).toHaveLength(4);
    // maxPerResolution 0 = no per-resolution cap
    expect(resolutionsOf(withLimits(p, { maxResults: 3, maxPerResolution: 0 }))).toEqual([
      "2160p",
      "2160p",
      "1080p",
    ]);
  });

  it("applies maxPerSource in rank order, after ranking (0 or absent = unlimited)", () => {
    const p = pool(["2160p", "2160p", "2160p", "1080p", "2160p"]);
    const sources = ["remux", "remux", "remux", "webdl", "bluray"] as const;
    p.candidates.forEach((c, i) => {
      c.parsed.source = sources[i] ?? "unknown";
    });
    const hashes = poolHashes(p);
    const limits = { maxResults: 3, maxPerResolution: 0 };
    expect(poolHashes(withLimits(p, { ...limits, maxPerSource: 2 }))).toEqual([
      hashes[0],
      hashes[1],
      hashes[3],
    ]);
    expect(poolHashes(withLimits(p, { ...limits, maxPerSource: 0 }))).toEqual(hashes.slice(0, 3));
    expect(poolHashes(withLimits(p, limits))).toEqual(hashes.slice(0, 3));
  });

  it("drops failed hashes before the limits, so lower-ranked streams move up", async () => {
    const p = pool(["2160p", "2160p", "1080p"]);
    const hashes = poolHashes(p);
    const failed = await withoutFailed(p, async () => new Set([hashes[0] as string]));
    const out = withLimits(failed, { maxResults: 2, maxPerResolution: 1 });
    expect(poolHashes(out)).toEqual([hashes[1], hashes[2]]);
  });

  it("leaves the pool alone when the lookup fails", async () => {
    const p = pool(["1080p"]);
    const out = await withoutFailed(p, async () => {
      throw new Error("D1 down");
    });
    expect(poolHashes(out)).toEqual(poolHashes(p));
  });

  it("serves one stream per twin group; a failed kept stream gives way to its twin", async () => {
    // hashes 0 and 1 are one release (1 is the hidden twin), then 2 and 3
    const p = { ...pool(["1080p", "1080p", "1080p", "720p"]), groups: [0, 0, 1, 2] };
    const hashes = poolHashes(p);
    expect(poolHashes(withLimits(p, { maxResults: 10, maxPerResolution: 0 }))).toEqual([
      hashes[0],
      hashes[2],
      hashes[3],
    ]);
    // the twin doesn't count against the limits either
    expect(poolHashes(withLimits(p, { maxResults: 2, maxPerResolution: 0 }))).toEqual([
      hashes[0],
      hashes[2],
    ]);
    const failed = await withoutFailed(p, async () => new Set([hashes[0] as string]));
    const out = withLimits(failed, { maxResults: 2, maxPerResolution: 0 });
    expect(poolHashes(out)).toEqual([hashes[1], hashes[2]]);
    expect(out.groups).toEqual([0, 1]);
  });
});

describe("stream pool: the pinned pack", () => {
  // tiers: 3 library, 2 cached, 1 unknown, 0 not cached (pool order = rank order)
  const tiered = (resolutions: string[], tiers: number[]) => ({ ...pool(resolutions), tiers });
  const h = (p: StreamPool, ...idx: number[]) => idx.map((i) => poolHashes(p)[i]);
  const at = (p: StreamPool, i: number) => poolHashes(p)[i];

  it("stays in its ranked place when the limits keep it", () => {
    const p = tiered(["2160p", "1080p", "720p"], [2, 2, 2]);
    const out = withLimits(p, { maxResults: 3, maxPerResolution: 0 }, at(p, 1));
    expect(poolHashes(out)).toEqual(h(p, 0, 1, 2));
  });

  it("is served past maxResults, at the end of its tier", () => {
    const p = tiered(["2160p", "1080p", "1080p", "720p", "720p"], [2, 2, 1, 1, 0]);
    // pinned hash 3 (tier 1) is cut by maxResults 3 -> added after the last tier-1 stream
    const out = withLimits(p, { maxResults: 3, maxPerResolution: 0 }, at(p, 3));
    expect(poolHashes(out)).toEqual(h(p, 0, 1, 2, 3));
    expect(resolutionsOf(out)).toEqual(["2160p", "1080p", "1080p", "720p"]);
    expect(out.tiers).toEqual([2, 2, 1, 1]);
    // pinned hash 4 (tier 0, last) -> the very end
    expect(poolHashes(withLimits(p, { maxResults: 2, maxPerResolution: 0 }, at(p, 4)))).toEqual(
      h(p, 0, 1, 4),
    );
  });

  it("is served past maxPerResolution, before the first stream of a lower tier", () => {
    const p = tiered(["1080p", "1080p", "1080p", "720p", "480p"], [2, 2, 2, 2, 1]);
    // one 1080p allowed: 0, 3, 4 kept; pinned 2 (tier 2) goes after 3 (tier 2), before 4
    const out = withLimits(p, { maxResults: 10, maxPerResolution: 1 }, at(p, 2));
    expect(poolHashes(out)).toEqual(h(p, 0, 3, 2, 4));
  });

  it("matches the hash case-insensitively and ignores hashes the pool doesn't hold", () => {
    const p = tiered(["1080p", "720p"], [2, 2]);
    const limits = { maxResults: 1, maxPerResolution: 0 };
    expect(poolHashes(withLimits(p, limits, at(p, 1)?.toUpperCase()))).toEqual(h(p, 0, 1));
    // filtered out of the pool (or never found): nothing is added
    expect(poolHashes(withLimits(p, limits, "f".repeat(40)))).toEqual(h(p, 0));
    expect(poolHashes(withLimits(p, limits, null))).toEqual(h(p, 0));
  });

  it("is not added when its same-release twin is already served", () => {
    const p = { ...tiered(["1080p", "1080p", "720p"], [2, 2, 2]), groups: [0, 0, 1] };
    const out = withLimits(p, { maxResults: 5, maxPerResolution: 0 }, at(p, 1));
    expect(poolHashes(out)).toEqual(h(p, 0, 2));
  });
});
