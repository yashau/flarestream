/**
 * Provider attribution on meta pages. TheTVDB requires a direct link to TheTVDB.com shown to
 * end users viewing its metadata, and TMDB a prominent "not endorsed" notice; both go on every
 * meta FlareStream builds (browse and library) as links, which Stremio and Nuvio show on the
 * title page. Added per response, after the KV meta cache, so cached metas keep their shape.
 */
import { ATTRIBUTION_CATEGORY, TMDB_ATTRIBUTION, TVDB_ATTRIBUTION } from "@shared/attribution.ts";
import type { MetaLink } from "./types.ts";

export const ATTRIBUTION_LINKS: readonly MetaLink[] = [
  { name: TVDB_ATTRIBUTION.linkName, category: ATTRIBUTION_CATEGORY, url: TVDB_ATTRIBUTION.url },
  { name: TMDB_ATTRIBUTION.text, category: ATTRIBUTION_CATEGORY, url: TMDB_ATTRIBUTION.url },
];

/** A copy of `meta` with the attribution links after its own (never twice). */
export function withAttribution<T extends object>(meta: T): T & { links: MetaLink[] } {
  const links: readonly MetaLink[] = "links" in meta && Array.isArray(meta.links) ? meta.links : [];
  const own = links.filter((l) => l.category !== ATTRIBUTION_CATEGORY);
  return { ...meta, links: [...own, ...ATTRIBUTION_LINKS] };
}
