/**
 * Internal contracts between the Worker modules:
 *   meta (TMDB/IMDb)  ->  sources (Prowlarr)  ->  engine (parse/filter/sort)  ->  debrid  ->  routes
 * Extend additively; agents working in parallel depend on these shapes.
 */
import type { AudioTag, Codec, Resolution, Source, VisualTag } from "@shared/filters.ts";
import type { DebridProviderId } from "@shared/api.ts";

export type MediaType = "movie" | "series";

/** What Stremio/Nuvio asked for, normalised. */
export interface MediaRequest {
  type: MediaType;
  /** raw id from the client: "tt123", "tt123:1:2", "tmdb:456", "tmdb:456:1:2" */
  rawId: string;
  imdbId: string | null;
  tmdbId: number | null;
  season: number | null;
  episode: number | null;
}

/** Resolved metadata for a request (TMDB primary, IMDb/OMDb fallback). */
export interface MediaMeta {
  type: MediaType;
  imdbId: string | null;
  tmdbId: number | null;
  title: string;
  /** original + alternative titles useful for text search / sanity matching */
  aliases: string[];
  year: number | null;
  /** series only: episodes per season, when known (helps pack detection) */
  seasonEpisodeCounts?: Record<number, number>;
}

export interface MetaProvider {
  resolve(req: MediaRequest): Promise<MediaMeta | null>;
}

/** Parsed release name. Produced by the engine's title parser. */
export interface ParsedRelease {
  title: string;
  year: number | null;
  resolution: Resolution;
  source: Source;
  codec: Codec;
  visual: VisualTag[];
  audio: AudioTag[];
  /** "7.1", "5.1", "2.0" */
  channels: string | null;
  /** ISO 639-1 codes detected; "multi" releases add "multi" */
  languages: string[];
  /** all seasons covered (empty for movies) */
  seasons: number[];
  /** all episodes covered within the season(s) (empty = whole season(s) / unknown) */
  episodes: number[];
  /** release explicitly covers a full season or more (pack) */
  isPack: boolean;
  /** "Complete Series" style release */
  isComplete: boolean;
  group: string | null;
  /** extras/samples/trailers that should never be offered */
  isExtra: boolean;
}

/** A raw torrent result from a source (Prowlarr, ...). */
export interface SourceResult {
  /** 40-char lowercase hex info hash; null when it must still be resolved (see sources). */
  infoHash: string | null;
  title: string;
  sizeBytes: number | null;
  seeders: number | null;
  /** indexer / tracker name */
  origin: string;
  magnet: string | null;
  /** URL that yields a magnet redirect or a .torrent file (used only when infoHash is null) */
  downloadUrl: string | null;
}

export interface SourceProvider {
  readonly id: string;
  search(meta: MediaMeta, req: MediaRequest, signal: AbortSignal): Promise<SourceResult[]>;
}

/** Engine output: a source result with a resolved hash, parsed + scored. */
export interface Candidate {
  infoHash: string;
  result: SourceResult;
  parsed: ParsedRelease;
  /** set by the debrid availability check; null = unknown (e.g. Real-Debrid) */
  cached: boolean | null;
  /** when the debrid check lists files, the matching file for the requested episode/movie */
  file?: DebridFile;
}

export interface DebridFile {
  /** provider-specific file id/index */
  id: string;
  name: string;
  sizeBytes: number;
}

export interface Availability {
  cached: boolean | null;
  files?: DebridFile[];
}

/** Result of resolving a play request to a direct link. */
export type ResolveResult =
  | { status: "ok"; url: string; filename: string | null }
  /** queued on the debrid service but not downloaded yet */
  | { status: "downloading"; progress: number | null }
  | { status: "error"; message: string };

export interface PlayTarget {
  infoHash: string;
  type: MediaType;
  season: number | null;
  episode: number | null;
  /** hint from the availability listing, if any */
  fileId?: string | null;
  /** release title, used as filename hint */
  title?: string | null;
}

export interface DebridProvider {
  readonly id: DebridProviderId;
  /** bulk availability; providers without an API for it return cached: null for all */
  checkAvailability(hashes: string[]): Promise<Map<string, Availability>>;
  resolve(target: PlayTarget): Promise<ResolveResult>;
  /** account check for the admin UI */
  test(): Promise<{ ok: boolean; detail: string }>;
}
