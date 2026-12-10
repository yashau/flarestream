/**
 * Pausing a source whose site stopped answering. A site that is down behind its CDN (or that
 * drops Cloudflare's addresses) accepts the connection and then sends nothing: every search
 * would spend a pooled connection on it until the deadline, starving the other sources, and
 * fail again. So when a source misses its deadline while one of its requests had been out
 * (not queued) for STALL_WAIT_MS without a response, run.ts pauses it for STALL_PAUSE_S:
 * the next searches fail it at once, readably, without a request. One cache entry holds
 * every paused source (one read per search).
 */
import type { SourceCache } from "../core/types.ts";

/** key prefix of this module's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const STALL_CACHE_PREFIX = "stall:v1:";
const KEY = `${STALL_CACHE_PREFIX}sources`;

/** a request out this long without a response at the deadline is a stall */
export const STALL_WAIT_MS = 6_000;
/** how long a stalled source is skipped (KV keeps nothing for less than 60 s) */
export const STALL_PAUSE_S = 120;

/** source id → paused until (ms) */
export type StallMarkers = Record<string, number>;

/** the stall threshold for a source with this limit: STALL_WAIT_MS, or 3/4 of a shorter limit */
export function stallWaitMs(limitMs: number): number {
  return Math.min(STALL_WAIT_MS, Math.round(limitMs * 0.75));
}

/** The paused sources (none when the cache fails). */
export async function readStalls(cache: SourceCache): Promise<StallMarkers> {
  try {
    const markers = await cache.get<StallMarkers>(KEY);
    return markers && typeof markers === "object" ? markers : {};
  } catch {
    return {};
  }
}

/** seconds left of a source's pause, 0 when it is not paused */
export function pauseLeftS(markers: StallMarkers, id: string, now: number): number {
  const until = markers[id];
  return typeof until === "number" && until > now ? Math.ceil((until - now) / 1000) : 0;
}

/** Pauses these sources (best effort: a concurrent search may overwrite a marker). */
export async function markStalled(cache: SourceCache, ids: string[], now: number): Promise<void> {
  if (ids.length === 0) return;
  const next: StallMarkers = {};
  for (const [id, until] of Object.entries(await readStalls(cache))) {
    if (until > now) next[id] = until;
  }
  for (const id of ids) next[id] = now + STALL_PAUSE_S * 1000;
  try {
    await cache.put(KEY, next, STALL_PAUSE_S);
  } catch {
    // the pause is an optimisation; the search already has its answer
  }
}
