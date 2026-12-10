/**
 * Uncached playback policy (owner decision): when an addon's filters allow uncached results
 * (cachedOnly: false) and its account's service can start downloads on a click
 * (capabilities.uncachedDownloads, today TorBox, Premiumize and Debrid-Link), stream lists
 * also show uncached / unknown results (after the cached ones: engine/rank.ts debridTier) and
 * playing one queues a real download there. Other services (Real-Debrid) stay cached-only: playback never adds
 * uncached torrents.
 */
import { DEBRID_PROVIDERS, debridInfo, type DebridProviderId } from "@shared/debrid-providers.ts";
import type { FilterProfile } from "@shared/filters.ts";

/** providers on which a click may start a real download */
export const UNCACHED_PROVIDERS: ReadonlySet<DebridProviderId> = new Set(
  DEBRID_PROVIDERS.filter((id) => debridInfo(id).capabilities.uncachedDownloads),
);

/** max uncached adds one addon (person) may start per rolling hour (counted from D1 events) */
export const UNCACHED_ADDS_PER_PERSON_PER_HOUR = 5;

export function queuesUncached(
  provider: DebridProviderId,
  filters: Pick<FilterProfile, "cachedOnly">,
): boolean {
  return UNCACHED_PROVIDERS.has(provider) && !filters.cachedOnly;
}
