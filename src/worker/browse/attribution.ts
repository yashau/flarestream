/**
 * Provider attribution on meta pages. TheTVDB requires a direct link to TheTVDB.com shown to
 * end users viewing its metadata, and TMDB a prominent "not endorsed" notice; both go on every
 * meta FlareStream builds (browse and library) as links, which Stremio and Nuvio show on the
 * title page. Added per response, after the KV meta cache, so cached metas keep their shape.
 * fanart.tv's link is added by the art enricher, only when a fanart.tv image is shown.
 */
import {
  ATTRIBUTION_CATEGORY,
  FANART_ATTRIBUTION,
  TMDB_ATTRIBUTION,
  TVDB_ATTRIBUTION,
} from "@shared/attribution.ts";
import type { MetaLink } from "./types.ts";

export const ATTRIBUTION_LINKS: readonly MetaLink[] = [
  { name: TVDB_ATTRIBUTION.linkName, category: ATTRIBUTION_CATEGORY, url: TVDB_ATTRIBUTION.url },
  { name: TMDB_ATTRIBUTION.text, category: ATTRIBUTION_CATEGORY, url: TMDB_ATTRIBUTION.url },
];

export const FANART_LINK: MetaLink = {
  name: FANART_ATTRIBUTION.linkName,
  category: ATTRIBUTION_CATEGORY,
  url: FANART_ATTRIBUTION.url,
};

const linksOf = (meta: object): readonly MetaLink[] =>
  "links" in meta && Array.isArray(meta.links) ? meta.links : [];

/** A copy of `meta` with `extra` after its own links (each url once). */
export function withLinks<T extends object>(
  meta: T,
  extra: readonly MetaLink[],
): T & { links: MetaLink[] } {
  const urls = new Set(extra.map((l) => l.url));
  const own = linksOf(meta).filter(
    (l) => !(l.category === ATTRIBUTION_CATEGORY && urls.has(l.url)),
  );
  return { ...meta, links: [...own, ...extra] };
}

/** A copy of `meta` with TheTVDB's and TMDB's attribution links after its own (never twice). */
export function withAttribution<T extends object>(meta: T): T & { links: MetaLink[] } {
  return withLinks(meta, ATTRIBUTION_LINKS);
}
