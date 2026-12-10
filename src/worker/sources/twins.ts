/**
 * How the pipeline uses same-release groups (same-release.ts) around its cheap first filter
 * and its final ranked pool.
 *
 * - Before the first filter (and hash resolution): only the kept item of each group competes
 *   for the cache check's budget (check-select.ts), so duplicates don't crowd out other
 *   releases. The twins of the kept items that survive come along, in the room the budget
 *   leaves, only when they already have an info hash (no hash-resolution request), so the
 *   post-check pass can still pick the cached one; hashless twins are dropped.
 * - In the pool: each kept stream is followed by its twins (best first) under one group id,
 *   as hidden backups (stream-pool.ts serves one per group). Distinct releases fill the pool
 *   first; twins use the room left under the pool cap.
 */
import { collapseGroups, type Collapsible } from "./same-release.ts";

const PENDING = "pending:";

/**
 * kept items through `filter`, then each survivor's already-hashed twins right after it, while
 * the whole list stays within `max` (kept items always come; twins use the room left, best
 * kept items' twins first)
 */
export function preCollapse<T extends Collapsible>(
  items: T[],
  filter: (kept: T[]) => T[],
  max = Number.POSITIVE_INFINITY,
): T[] {
  const groups = collapseGroups(items);
  const twinsOf = new Map<string, T[]>();
  for (const [kept, ...twins] of groups) {
    if (kept) twinsOf.set(kept.infoHash, twins);
  }
  const survivors = filter(groups.flatMap((g) => g.slice(0, 1)));
  let room = max - survivors.length;
  const out: T[] = [];
  for (const c of survivors) {
    const twins = (twinsOf.get(c.infoHash) ?? []).filter((t) => !t.infoHash.startsWith(PENDING));
    const fit = twins.slice(0, Math.max(0, room));
    room -= fit.length;
    out.push(c, ...fit);
  }
  return out;
}

export interface PoolEntry<T> {
  item: T;
  /** same id for a kept item and its twins */
  group: number;
}

/**
 * Pool order: the ranked kept items (already capped at `max`), each followed by its twins
 * that `twinAllowed` accepts, while the pool stays within `max`. Twins show the origins of
 * the whole group (they stand in for it).
 */
export function poolWithTwins<T extends Collapsible>(
  groups: T[][],
  rankedKept: T[],
  twinAllowed: (twin: T) => boolean,
  max: number,
): PoolEntry<T>[] {
  const twinsOf = new Map<string, T[]>();
  for (const [kept, ...twins] of groups) {
    if (kept) twinsOf.set(kept.infoHash, twins);
  }
  let room = max - rankedKept.length;
  const out: PoolEntry<T>[] = [];
  rankedKept.forEach((kept, group) => {
    out.push({ item: kept, group });
    for (const twin of twinsOf.get(kept.infoHash) ?? []) {
      if (room <= 0 || !twinAllowed(twin)) continue;
      room--;
      out.push({
        item: { ...twin, result: { ...twin.result, origins: kept.result.origins } },
        group,
      });
    }
  });
  return out;
}
