/**
 * Uncached playback policy (owner decision): when an addon's filters allow uncached results
 * (cachedOnly: false) and its account is TorBox, stream lists also show uncached / unknown
 * results (after the cached ones) and playing one queues a real download on TorBox.
 * Real-Debrid stays cached-only: playback there never adds uncached torrents.
 */
import type { DebridProviderId } from "@shared/api.ts";
import type { FilterProfile } from "@shared/filters.ts";

/** providers on which a click may start a real download */
export const UNCACHED_PROVIDERS: ReadonlySet<DebridProviderId> = new Set(["torbox"]);

/** max uncached adds one addon (person) may start per rolling hour (counted from D1 events) */
export const UNCACHED_ADDS_PER_PERSON_PER_HOUR = 5;

export function queuesUncached(
  provider: DebridProviderId,
  filters: Pick<FilterProfile, "cachedOnly">,
): boolean {
  return UNCACHED_PROVIDERS.has(provider) && !filters.cachedOnly;
}

/**
 * Profile for the final ranking: when uncached results are shown, cached ones always come
 * first (then unknown, then uncached), each group in the profile's own sort order.
 */
export function cachedFirst(filters: FilterProfile): FilterProfile {
  if (filters.sort[0] === "cached") return filters;
  return { ...filters, sort: ["cached", ...filters.sort.filter((k) => k !== "cached")] };
}
