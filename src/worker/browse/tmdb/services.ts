/**
 * "Streaming Services": TMDB watch-provider ids per manifest option. The region is the addon's
 * browse region (TMDB's watch data is per country), and only subscription, free and
 * ad-supported offers count (not rent/buy). Where TMDB lists a service under more than one id
 * (renames, plan tiers), all of them are asked for ("|" = any).
 */
import { STREAMING_SERVICES } from "@shared/browse.ts";
import type { TmdbParams } from "./api.ts";

type Service = (typeof STREAMING_SERVICES)[number];

export const WATCH_PROVIDER_IDS: Record<Service, string> = {
  Netflix: "8",
  "Prime Video": "9|119",
  "Disney+": "337",
  Max: "1899|384",
  "Apple TV+": "350",
  Hulu: "15",
  "Paramount+": "2303|531",
  Peacock: "386|387",
  Crunchyroll: "283",
  MUBI: "11",
  Shudder: "99",
  "AMC+": "526",
};

/** Offers that count as "on" a service. */
export const WATCH_MONETIZATION = "flatrate|free|ads";

/** Discover params selecting one service's titles in a region, or null for an unknown option. */
export function serviceParams(name: string, region: string): TmdbParams | null {
  if (!Object.hasOwn(WATCH_PROVIDER_IDS, name)) return null;
  return {
    with_watch_providers: WATCH_PROVIDER_IDS[name as Service],
    watch_region: region,
    with_watch_monetization_types: WATCH_MONETIZATION,
  };
}
