/**
 * Serving a ranked stream pool: the pipeline ranks (and KV-caches) up to REFILL_POOL_MAX
 * candidates with the addon's per-list limits switched off. Each request then drops the hashes
 * marked failed and only then applies maxResults / maxPerResolution / maxPerSource, so a hidden torrent is
 * replaced by the next-best one instead of leaving a gap.
 *
 * The pool holds data (candidates: the source result, the parsed release, cache status, the
 * picked file), never formatted Stremio streams: streams are formatted per request from the
 * served entries (pipeline.ts), so a change of formatting applies to cached pools at once.
 *
 * Twins: torrents collapsed into another one as the same file / release (same-release.ts)
 * stay in the pool right after it, sharing its `groups` id, as hidden backups. Only the
 * first surviving entry of a group is ever served, so twins never show together; when the
 * kept torrent is marked failed, its best twin takes its place ahead of unrelated streams.
 */
import type { FilterProfile } from "@shared/filters.ts";
import type { Candidate, MediaMeta, RankHints, ResolveErrorCode } from "./core/types.ts";
import type { SourceRun } from "./sources/run.ts";

/**
 * Ranked streams kept before the addon's limits. Never above the D1 failed-hash chunk (99) so
 * the per-request lookup stays one statement; the profile's maxResults tops out at 100.
 */
export const REFILL_POOL_MAX = 99;

/** the addon's limits applied when serving (never part of the pool's cache key) */
export type ServeLimits = Pick<FilterProfile, "maxResults" | "maxPerResolution" | "maxPerSource">;

export interface StreamPool {
  meta: MediaMeta | null;
  /** ranked candidates, best first (twins right after the stream they back up) */
  candidates: Candidate[];
  /**
   * same-release group of each candidate (same order); entries of one group are adjacent,
   * best first, and at most one of them is served
   */
  groups: number[];
  /** debrid tier of each candidate (same order; engine/rank.ts debridTier: 2 cached or library … 0) */
  tiers: number[];
  /** source results before any filtering */
  totalFound: number;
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
  sourceRuns?: SourceRun[];
  /** the search's ranking hints, to rank again when a partial refresh is merged in */
  hints?: RankHints;
}

/** info hash of every pool entry, in order */
export const poolHashes = (pool: Pick<StreamPool, "candidates">): string[] =>
  pool.candidates.map((c) => c.infoHash);

/** The entries at `order` (pool indexes, in that order) in every aligned array. */
function pickOrdered<T extends StreamPool>(pool: T, order: number[]): T {
  const at = <V>(list: V[]) => order.flatMap((i) => (i < list.length ? [list[i] as V] : []));
  return {
    ...pool,
    candidates: at(pool.candidates),
    groups: at(pool.groups),
    tiers: at(pool.tiers),
  };
}

/** Keeps the entries whose index passes `keep` in every aligned array. */
function pick<T extends StreamPool>(pool: T, keep: (i: number) => boolean): T {
  return pickOrdered(
    pool,
    pool.candidates.flatMap((_, i) => (keep(i) ? [i] : [])),
  );
}

/** Drops streams whose hash is marked failed; a failing lookup leaves the pool as is. */
export async function withoutFailed<T extends StreamPool>(
  pool: T,
  lookup: ((hashes: string[]) => Promise<Set<string>>) | undefined,
): Promise<T> {
  if (!lookup || pool.candidates.length === 0) return pool;
  let failed: Set<string>;
  try {
    failed = await lookup(poolHashes(pool));
  } catch {
    return pool;
  }
  if (failed.size === 0) return pool;
  return pick(pool, (i) => !failed.has(pool.candidates[i]?.infoHash ?? ""));
}

/**
 * The addon's maxResults / maxPerResolution / maxPerSource over a ranked pool (rank order is kept); only the
 * first entry of each group counts, its twins are dropped.
 *
 * `pinned`: the info hash of the pack the person last played for this show (pack-pin.ts).
 * When the pool holds it (so it passed the filters and covers the episode) it is always
 * served: in its ranked place when the limits keep it, else added after the last served
 * stream of its debrid tier (one over maxResults if need be). A pinned torrent whose
 * same-release twin is already served is not added (twins never show together).
 */
export function withLimits<T extends StreamPool>(
  pool: T,
  limits: ServeLimits,
  pinned?: string | null,
): T {
  const kept = limitedIndexes(pool, limits);
  const at = pinned ? poolHashes(pool).indexOf(pinned.toLowerCase()) : -1;
  if (at < 0 || kept.includes(at)) {
    return kept.length === pool.candidates.length ? pool : pick(pool, (i) => kept.includes(i));
  }
  const group = pool.groups[at];
  if (group !== undefined && kept.some((i) => pool.groups[i] === group)) {
    return pick(pool, (i) => kept.includes(i));
  }
  // rank order within a tier, tiers best first: the end of its tier is before the first
  // served stream of a lower tier
  const tier = (i: number) => pool.tiers[i] ?? -i;
  const before = kept.findIndex((i) => tier(i) < tier(at));
  const order = before < 0 ? [...kept, at] : [...kept.slice(0, before), at, ...kept.slice(before)];
  return pickOrdered(pool, order);
}

function limitedIndexes(pool: StreamPool, limits: ServeLimits): number[] {
  const perRes = new Map<string, number>();
  const perSource = new Map<string, number>();
  const maxSource = limits.maxPerSource ?? 0;
  const keep = new Set<number>();
  const groupsSeen = new Set<number>();
  for (let i = 0; i < pool.candidates.length && keep.size < limits.maxResults; i++) {
    const group = pool.groups[i];
    if (group !== undefined) {
      if (groupsSeen.has(group)) continue;
      groupsSeen.add(group);
    }
    const res = pool.candidates[i]?.parsed.resolution ?? "";
    const n = perRes.get(res) ?? 0;
    if (limits.maxPerResolution > 0 && n >= limits.maxPerResolution) continue;
    const source = pool.candidates[i]?.parsed.source ?? "";
    const m = perSource.get(source) ?? 0;
    if (maxSource > 0 && m >= maxSource) continue;
    perRes.set(res, n + 1);
    perSource.set(source, m + 1);
    keep.add(i);
  }
  return [...keep];
}
