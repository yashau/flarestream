/**
 * Browse contracts: the display layer (Stremio catalog previews and meta pages), separate from
 * src/worker/meta (the *matching* metadata the stream pipeline uses). Browse may call meta/
 * and anime/; never the reverse.
 *
 * Provider folders (tmdb/, anime/, art/, ratings/, lists/, misc/) each export one
 * BrowseModule from their index.ts; browse/providers.ts collects them. A PR for one provider
 * edits only its own folder. This file is a contract: extend it additively.
 */
import type { BrowseType, CatalogDef, ListSlot, ResolvedBrowse } from "@shared/browse.ts";
import type { EdgeCache } from "../lib/edge-cache.ts";
import type { BrowseKeys } from "../lib/env.ts";

export type { BrowseKeys };

export interface MetaLink {
  name: string;
  category: string;
  url: string;
}

export interface Trailer {
  source: string;
  type: "Trailer" | "Teaser" | "Clip";
  name?: string;
}

export interface TrailerStream {
  ytId: string;
  title: string;
}

/** A person for Nuvio's cast rows (`app_extras.cast|directors|writers`). */
export interface PersonCredit {
  name: string;
  character?: string;
  photo?: string;
  tmdbId?: number;
}

/** A catalog item (Stremio MetaPreview plus the fields Nuvio reads on previews). */
export interface MetaPreview {
  id: string;
  type: BrowseType;
  name: string;
  poster?: string;
  posterShape?: "poster" | "landscape" | "square";
  background?: string;
  landscapePoster?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  imdbRating?: string;
  genres?: string[];
}

/** One episode of a series meta. */
export interface MetaVideo {
  /**
   * A stream id: "tt…:S:E" when IMDb has the episode's season, else an id in the numbering the
   * episodes come from (TMDB meta: "tmdb:<id>:S:E", whatever id was requested)
   */
  id: string;
  title: string;
  season?: number;
  episode?: number;
  released?: string;
  overview?: string;
  thumbnail?: string;
  available?: boolean;
  runtime?: string;
  rating?: string;
  seasonPoster?: string;
}

/** A meta page (Stremio MetaDetail plus Nuvio's extensions). */
export interface MetaDetail extends MetaPreview {
  released?: string;
  runtime?: string;
  country?: string;
  language?: string;
  website?: string;
  awards?: string;
  status?: string;
  director?: string[];
  writer?: string[];
  cast?: string[];
  ageRating?: string;
  links?: MetaLink[];
  trailers?: Trailer[];
  trailerStreams?: TrailerStream[];
  videos?: MetaVideo[];
  behaviorHints?: { defaultVideoId?: string; hasScheduledVideos?: boolean };
  app_extras?: {
    cast?: PersonCredit[];
    directors?: PersonCredit[];
    writers?: PersonCredit[];
    certification?: string;
    certificationLocal?: string;
    /** certification per country (ISO 3166-1), for picking the settings region per request */
    certifications?: Record<string, string>;
    seasonPosters?: string[];
    ratings?: Record<string, string>;
  };
}

/** The enrichment deadline of one meta request. */
export interface EnrichBudget {
  /** Date.now() by which every enricher answers */
  until: number;
  /** an enricher gave up waiting: the meta goes out without some of its art or ratings */
  late: boolean;
}

/** What every provider call gets: keys, settings, caches and the request's limits. */
export interface BrowseCtx {
  keys: BrowseKeys;
  settings: ResolvedBrowse;
  /** instance KV (meta and id caches; provider-chosen key prefixes under "browse:") */
  kv: KVNamespace;
  /** per-datacenter Cache API (null in environments without it) */
  edge: EdgeCache | null;
  origin: string;
  /** the addon's manifest URL (for stremio:///discover links; contains the token: never log) */
  manifestUrl: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  now: number;
  /** work that may outlive the response */
  background(work: () => Promise<unknown>): void;
  /**
   * The time the enrichers of one meta request share (set by the dispatcher for the enrich
   * pass): none waits past `until`, and one that is cut short sets `late`.
   */
  enrichBudget?: EnrichBudget;
  /**
   * The deployed Worker version (lib/env.ts deployVersion): part of the catalog page and built
   * meta cache keys, so a deploy never serves what older code built. Absent: "dev".
   */
  deployVersion?: string;
}

export interface CatalogExtraValues {
  genre: string | null;
  search: string | null;
  skip: number;
}

export interface CatalogQuery {
  def: CatalogDef;
  extra: CatalogExtraValues;
  /** the list bound to a list-slot catalog */
  slot?: ListSlot;
}

export interface CatalogResult {
  metas: MetaPreview[];
  /** how long the page may be cached (default CATALOG_TTL_S) */
  ttlSeconds?: number;
}

/** Serves catalog pages for the registry ids it claims. */
export interface CatalogProvider {
  /** catalog ids served (both types of an id unless the provider returns [] for one) */
  ids: readonly string[];
  list(q: CatalogQuery, ctx: BrowseCtx): Promise<CatalogResult>;
}

export interface MetaQuery {
  type: BrowseType;
  /** the requested id, without ".json" (e.g. "tt0903747", "tmdb:1396", "kitsu:1") */
  id: string;
}

export interface MetaResult {
  /** meta.id must equal the requested id (Stremio keys its library on it) */
  meta: MetaDetail;
  /** how long the built meta may be cached (default META_TTL_S) */
  ttlSeconds?: number;
}

/** Builds meta pages for ids with the prefixes it claims ("tt" matches "tt…"). */
export interface MetaBuilder {
  prefixes: readonly string[];
  build(q: MetaQuery, ctx: BrowseCtx): Promise<MetaResult | null>;
}

/**
 * Adds to a built meta per request (artwork, ratings): runs after the language-keyed meta
 * cache, so settings such as art preference apply without rebuilding. Must not throw on
 * remote-service failures; return the meta unchanged instead.
 */
export interface Enricher {
  name: string;
  enrich(meta: MetaDetail, q: MetaQuery, ctx: BrowseCtx): Promise<MetaDetail>;
  /**
   * Adds to a catalog page after its cache, from what this isolate already knows only: no
   * remote call and no per-item KV read (a page has up to 100 items). Optional.
   */
  enrichPreviews?(metas: MetaPreview[], ctx: BrowseCtx): MetaPreview[];
}

/** What one provider folder's index.ts exports. */
export interface BrowseModule {
  catalogs: readonly CatalogProvider[];
  meta: readonly MetaBuilder[];
  enrichers: readonly Enricher[];
}

export const EMPTY_MODULE: BrowseModule = { catalogs: [], meta: [], enrichers: [] };
