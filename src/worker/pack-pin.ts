/**
 * Pack pins: when a person plays an episode from a series pack, the next episode should come
 * from that same pack (its streams share a bingeGroup, engine/format.ts, so Stremio / Nuvio
 * autoplay-next picks it). That only works when the pack is in the next episode's stream list,
 * so the play route remembers the pack per addon + show (db/pack-pin-store.ts) and the stream
 * search keeps it through every result cap:
 *   - the cache check's budget and the ranked pool cap (pipeline.ts, here),
 *   - the addon's maxResults / maxPerResolution when serving (stream-pool.ts withLimits).
 * The addon's filters always win: a pinned pack the filters hide is never brought back.
 */
import type { ParsedRelease } from "./core/types.ts";
import { isPackRelease } from "./engine/format.ts";

/** how long the pack a person last played stays pinned for that show */
export const PACK_PIN_TTL_DAYS = 30;
/**
 * A play of a single-episode release clears the show's pin: the person left the pack, so its
 * streams compete normally again. false: the pin stays until another pack is played or it expires.
 */
export const SINGLE_PLAY_CLEARS_PIN = true;

const DAY_MS = 86_400_000;

/** oldest play time (ISO) whose pin still counts at `nowMs` */
export function pinSince(nowMs: number): string {
  return new Date(nowMs - PACK_PIN_TTL_DAYS * DAY_MS).toISOString();
}

/**
 * What a successful episode play means for the show's pin: the hash to pin (a pack), null to
 * clear it (a single episode, see SINGLE_PLAY_CLEARS_PIN), undefined to leave it.
 */
export function pinAfterPlay(torrent: ParsedRelease, infoHash: string): string | null | undefined {
  if (isPackRelease(torrent)) return infoHash.toLowerCase();
  return SINGLE_PLAY_CLEARS_PIN ? null : undefined;
}

interface Hashed {
  infoHash: string;
}

/**
 * The cache check's share plus the pinned candidate when the budget cut it (it is still subject
 * to the final filters, which may drop it).
 */
export function withPinned<T extends Hashed>(kept: T[], all: T[], pinned: string | null): T[] {
  if (!pinned || kept.some((c) => c.infoHash === pinned)) return kept;
  const c = all.find((x) => x.infoHash === pinned);
  return c ? [...kept, c] : kept;
}

/**
 * Same-release groups with the pinned torrent moved to the front of its group, so it is the
 * one kept and served (its twins stay behind it as backups).
 */
export function pinnedFirst<T extends Hashed>(groups: T[][], pinned: string | null): T[][] {
  if (!pinned) return groups;
  return groups.map((g) => {
    const at = g.findIndex((c) => c.infoHash === pinned);
    return at > 0 ? [g[at] as T, ...g.slice(0, at), ...g.slice(at + 1)] : g;
  });
}

/**
 * The ranked pool list with the pinned candidate added when the pool cap cut it but it passes
 * the filters on its own (`passes`); the list stays within `max` (the lowest-ranked other
 * entry makes room).
 */
export function keepPinned<T extends Hashed>(
  ranked: T[],
  candidates: T[],
  pinned: string | null,
  passes: (c: T) => boolean,
  max: number,
): T[] {
  if (!pinned || ranked.some((c) => c.infoHash === pinned)) return ranked;
  const c = candidates.find((x) => x.infoHash === pinned);
  if (!c || !passes(c)) return ranked;
  return [...ranked.slice(0, Math.max(0, max - 1)), c];
}
