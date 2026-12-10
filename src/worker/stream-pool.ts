/**
 * Serving a ranked stream pool: the pipeline ranks (and KV-caches) up to REFILL_POOL_MAX
 * streams with the addon's per-list limits switched off. Each request then drops the hashes
 * marked failed and only then applies maxResults / maxPerResolution, so a hidden torrent is
 * replaced by the next-best one instead of leaving a gap.
 *
 * Twins: torrents collapsed into another one as the same file / release (same-release.ts)
 * stay in the pool right after it, sharing its `groups` id, as hidden backups. Only the
 * first surviving entry of a group is ever served, so twins never show together; when the
 * kept torrent is marked failed, its best twin takes its place ahead of unrelated streams.
 */
import type { PreviewStream } from "@shared/api.ts";
import type { FilterProfile } from "@shared/filters.ts";
import type { MediaMeta, ResolveErrorCode, StremioStream } from "./core/types.ts";

/**
 * Ranked streams kept before the addon's limits. Never above the D1 failed-hash chunk (99) so
 * the per-request lookup stays one statement; the profile's maxResults tops out at 100.
 */
export const REFILL_POOL_MAX = 99;

export interface StreamPool {
  meta: MediaMeta | null;
  streams: StremioStream[];
  /** source results before any filtering */
  totalFound: number;
  previewRows: PreviewStream[];
  /** info hash of each stream (same order as streams / previewRows) */
  hashes: string[];
  /** parsed resolution of each stream (same order), for maxPerResolution */
  resolutions: string[];
  /**
   * same-release group of each stream (same order); entries of one group are adjacent, best
   * first, and at most one of them is served. Absent: every stream is its own group.
   */
  groups?: number[];
  /** non-fatal problems, already redacted */
  warnings: string[];
  /** source results that matched the requested title / episode (before the addon's filters) */
  matched?: number;
  /**
   * The debrid account failed during the search: rejected key or expired plan (also seen
   * when reading the library), or the availability check failed (provider down, rate limit).
   */
  debridIssue?: ResolveErrorCode;
  /** per-source counts and errors (redacted), when the search ran sources */
  sourceRuns?: { id: string; label: string; count: number; ms: number; error: string | null }[];
}

/** Keeps the entries whose index passes `keep` in every aligned array. */
function pick<T extends StreamPool>(pool: T, keep: (i: number) => boolean): T {
  return {
    ...pool,
    streams: pool.streams.filter((_, i) => keep(i)),
    previewRows: pool.previewRows.filter((_, i) => keep(i)),
    hashes: pool.hashes.filter((_, i) => keep(i)),
    resolutions: pool.resolutions.filter((_, i) => keep(i)),
    ...(pool.groups ? { groups: pool.groups.filter((_, i) => keep(i)) } : {}),
  };
}

/** Drops streams whose hash is marked failed; a failing lookup leaves the pool as is. */
export async function withoutFailed<T extends StreamPool>(
  pool: T,
  lookup: ((hashes: string[]) => Promise<Set<string>>) | undefined,
): Promise<T> {
  if (!lookup || pool.hashes.length === 0) return pool;
  let failed: Set<string>;
  try {
    failed = await lookup(pool.hashes);
  } catch {
    return pool;
  }
  if (failed.size === 0) return pool;
  return pick(pool, (i) => !failed.has(pool.hashes[i] ?? ""));
}

/**
 * The addon's maxResults / maxPerResolution over a ranked pool (rank order is kept); only the
 * first entry of each group counts, its twins are dropped.
 */
export function withLimits<T extends StreamPool>(
  pool: T,
  limits: Pick<FilterProfile, "maxResults" | "maxPerResolution">,
): T {
  const perRes = new Map<string, number>();
  const keep = new Set<number>();
  const groupsSeen = new Set<number>();
  for (let i = 0; i < pool.hashes.length && keep.size < limits.maxResults; i++) {
    const group = pool.groups?.[i];
    if (group !== undefined) {
      if (groupsSeen.has(group)) continue;
      groupsSeen.add(group);
    }
    const res = pool.resolutions[i] ?? "";
    const n = perRes.get(res) ?? 0;
    if (limits.maxPerResolution > 0 && n >= limits.maxPerResolution) continue;
    perRes.set(res, n + 1);
    keep.add(i);
  }
  return keep.size === pool.hashes.length ? pool : pick(pool, (i) => keep.has(i));
}
