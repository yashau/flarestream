/**
 * Internal contracts between the Worker modules:
 *   meta (TMDB/IMDb)  ->  sources (Torznab, …)  ->  engine (parse/filter/sort)  ->  debrid  ->  routes
 * Extend additively; agents working in parallel depend on these shapes.
 */
import type { AudioTag, Codec, Resolution, Source, VisualTag } from "@shared/filters.ts";
import type { DebridProviderId, SourceKind } from "@shared/api.ts";

export type MediaType = "movie" | "series";

/** What Stremio/Nuvio asked for, normalised. */
export interface MediaRequest {
  type: MediaType;
  /** raw id from the client: "tt123", "tt123:1:2", "tmdb:456", "tmdb:456:1:2", "tvdb:789", "tvdb:789:1:2" */
  rawId: string;
  imdbId: string | null;
  tmdbId: number | null;
  /** TheTVDB id when the client sent a tvdb: id (optional so existing literals stay valid) */
  tvdbId?: number | null;
  /**
   * Kitsu anime id ("kitsu:<id>", "kitsu:<id>:<episode>"). The episode of a kitsu request is
   * the episode within that Kitsu entry (one season / cour); src/worker/anime maps it to the
   * TVDB season/episode before searching.
   */
  kitsuId?: number | null;
  /** anime ids and numbering found while mapping a kitsu request (copied into MediaMeta) */
  anime?: AnimeRequestInfo;
  season: number | null;
  episode: number | null;
}

export interface AnimeRequestInfo {
  anilistId: number | null;
  malId: number | null;
  anidbId: number | null;
  /** absolute episode number of the requested episode, when known */
  absoluteEpisode: number | null;
}

/** Resolved metadata for a request (TMDB primary; TVDB, Cinemeta and IMDb suggestions as fallbacks). */
export interface MediaMeta {
  type: MediaType;
  imdbId: string | null;
  tmdbId: number | null;
  /** TheTVDB id, when known (optional so existing literals stay valid) */
  tvdbId?: number | null;
  title: string;
  /** original + alternative titles useful for text search / sanity matching */
  aliases: string[];
  year: number | null;
  /** series only: episodes per season, when known (helps pack detection) */
  seasonEpisodeCounts?: Record<number, number>;
  /** series only: absolute episode number of the requested season/episode (anime packs), when known */
  absoluteEpisode?: number;
  /** series only: air date (YYYY-MM-DD) of the requested episode, for date-named daily shows */
  airDate?: string | null;
  /** anime ids, when known (src/worker/anime): AniList (SeaDex), MyAnimeList, Kitsu, AniDB */
  anilistId?: number | null;
  malId?: number | null;
  kitsuId?: number | null;
  anidbId?: number | null;
  /**
   * localized titles by language-COUNTRY tag ("ru-RU", "pt-BR"), from TMDB translations, for
   * sources whose release names use them; absent when unknown
   */
  localTitles?: Record<string, string>;
  /**
   * ISO 639-1 original language of the title (TMDB original_language, else TVDB's);
   * absent = unknown (anime ids then imply Japanese, see engine/release-languages.ts)
   */
  originalLanguage?: string | null;
  /** TMDB files the title under Animation (with a Japanese original language: anime) */
  animation?: boolean;
  /** TMDB flags the title as adult content (engine/adult.ts); absent = no */
  adult?: boolean;
  /**
   * Running time in minutes: the movie's, or a typical episode's for a series (for bitrate
   * estimates); absent = unknown
   */
  runtimeMinutes?: number | null;
  /** movies: earliest release dates (YYYY-MM-DD) from TMDB; absent = unknown */
  releaseDates?: ReleaseDates;
  /** series: the next episode to air (TMDB), when one is scheduled */
  nextEpisode?: NextEpisode | null;
  /** series: air date (YYYY-MM-DD) of the requested season/episode (TVDB), when known */
  episodeAirDate?: string | null;
  /** series: air date (YYYY-MM-DD) of the latest aired episode (TMDB), when known */
  lastAirDate?: string | null;
}

export interface ReleaseDates {
  /** earliest premiere / theatrical release in any country */
  theatrical: string | null;
  /** earliest digital, physical or TV release in any country */
  digital: string | null;
  /** TMDB's primary release date */
  primary: string | null;
}

export interface NextEpisode {
  season: number;
  episode: number;
  /** YYYY-MM-DD */
  airDate: string;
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
  /**
   * AUDIO languages detected (ISO 639-1); multi-language / dual-audio releases add "multi".
   * Languages named only as subtitles ("Eng Subs", "VOSTFR") are in `subtitles`, not here.
   */
  languages: string[];
  /** subtitle languages detected (ISO 639-1), "multi" for multi-language subtitles */
  subtitles?: string[];
  /** the name says "Dubbed" without naming the dub's language (so it is not the original audio) */
  dubbed?: boolean;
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
  /** date-named episode of a daily show ("Show.2024.01.15"), as YYYY-MM-DD */
  airDate?: string | null;
}

/** A raw torrent result from a source (Torznab, Stremio addon, ...). */
export interface SourceResult {
  /** 40-char lowercase hex info hash; null when it must still be resolved (see sources). */
  infoHash: string | null;
  title: string;
  sizeBytes: number | null;
  /**
   * Set when sizeBytes was read from a rounded display value ("1.4 GB"): the true size is
   * within sizeBytes ± this many bytes. Absent or 0 = exact byte count.
   */
  sizeTolerance?: number;
  seeders: number | null;
  /** indexer / tracker name */
  origin: string;
  magnet: string | null;
  /** URL that yields a magnet redirect or a .torrent file (used only when infoHash is null) */
  downloadUrl: string | null;
  /**
   * Cache status the source itself reported (e.g. TorBox search with check_cache), for the
   * debrid service whose key it used; absent = not reported. The debrid availability check
   * stays authoritative.
   */
  cached?: boolean;
  /** names of every source that returned this hash (set when results are merged) */
  origins?: string[];
  /** file index inside the torrent, when the source knows it (e.g. Stremio addons' fileIdx) */
  fileIdx?: number | null;
}

export interface SourceProvider {
  readonly id: string;
  search(meta: MediaMeta, req: MediaRequest, signal: AbortSignal): Promise<SourceResult[]>;
}

/** A configured source, loaded and decrypted for one search (see src/worker/sources/registry.ts). */
export interface SourceSpec {
  /** D1 id, or "builtin:learned" */
  id: string;
  kind: SourceKind;
  /** owner-chosen display name, shown in warnings and stream descriptions */
  name: string;
  /** JSON config, validated against SOURCE_CONFIG_SCHEMAS[kind] by the registry */
  config: Record<string, unknown>;
  /** decrypted secret (API key / addon URL); never log it */
  secret: string | null;
}

/** Small JSON cache handed to sources (KV underneath, best-effort, shares the connection pool). */
export interface SourceCache {
  /**
   * `results`: the entry holds a source's search answer, which a search uses only while it is
   * younger than its freshness bound (freshness.ts sourceMaxAgeS); other entries (capabilities,
   * cooldowns, hints) live for their full TTL.
   */
  get<T>(key: string, opts?: { results?: boolean }): Promise<T | null>;
  put<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
}

/** Lookup into the learned hash database (D1), used by the "learned" source. */
export interface LearnedLookup {
  search(meta: MediaMeta, req: MediaRequest, limit: number): Promise<SourceResult[]>;
}

/** Lookup into the imported hash lists (D1); see src/worker/sources/dmm/. */
export interface HashlistLookup {
  search(meta: MediaMeta, req: MediaRequest): Promise<SourceResult[]>;
}

/** Everything a source may use besides its own config and secret. */
export interface SourceContext {
  /**
   * fetch limited to the search's shared connection pool (MAX_OUTBOUND_CONNECTIONS across
   * all sources). Sources must use this, never the global fetch.
   */
  fetch: typeof fetch;
  cache: SourceCache;
  /** the playing addon's debrid account (debrid-library), when there is one */
  debrid: { provider: DebridProviderId; apiKey: string } | null;
  /** the learned hash database, when available */
  learned: LearnedLookup | null;
  /** imported Debrid Media Manager hash lists (D1), used by the "dmm" source */
  hashlists?: HashlistLookup | null;
  /**
   * Filled by the debrid-library source with the info hash of every finished torrent in the
   * account (not only the title matches), so the pipeline can rank any result the account
   * already holds first without another request. Absent: not collected.
   */
  libraryHashes?: Set<string>;
  now: () => number;
}

/** Release groups to rank first for a title (e.g. community "best release" lists). */
export interface PreferGroups {
  best: string[];
  alternatives: string[];
}

/**
 * Optional ranking hints gathered alongside the search (never required; absent = no effect).
 * preferGroups adds one sort key just above the profile's first quality key: best groups
 * first, then alternatives, then the rest (group names match case-insensitively).
 */
export interface RankHints {
  preferGroups?: PreferGroups;
}

/** Engine output: a source result with a resolved hash, parsed + scored. */
export interface Candidate {
  infoHash: string;
  result: SourceResult;
  parsed: ParsedRelease;
  /** set by the debrid availability check; null = unknown (e.g. Real-Debrid) */
  cached: boolean | null;
  /** already in the person's debrid account (TorBox / Real-Debrid library); absent = no */
  inLibrary?: boolean;
  /** when the debrid check lists files, the matching file for the requested episode/movie */
  file?: DebridFile;
}

export interface DebridFile {
  /** provider-specific file id/index */
  id: string;
  name: string;
  sizeBytes: number;
  /** OpenSubtitles hash (16 lower-case hex digits) when the provider lists it (TorBox) */
  videoHash?: string;
}

export interface Availability {
  cached: boolean | null;
  files?: DebridFile[];
}

/** Result of resolving a play request to a direct link. */
export type ResolveResult =
  | {
      status: "ok";
      url: string;
      filename: string | null;
      /** provider id of the torrent this very resolve added to the account (library clean-up) */
      added?: string;
    }
  /** queued on the debrid service but not downloaded yet */
  /** progress is a percentage 0-100 when known */
  | {
      status: "downloading";
      progress: number | null;
      /** true when this very resolve started the download (an uncached add) */
      queued?: boolean;
      /** provider id of the torrent this very resolve added to the account (library clean-up) */
      added?: string;
    }
  | {
      status: "error";
      message: string;
      /** machine-readable reason (e.g. to pick a status video); absent = unspecified */
      code?: ResolveErrorCode;
    };

/**
 * Why a resolve failed:
 * - not_cached: caller asked for cached-only playback and the provider doesn't have it
 * - uncached_limit: our own hourly budget of uncached adds for this account is used up
 * - rate_limited: the provider's request rate limit was hit
 * - account_limit: other provider-side account limits (monthly/cooldown, traffic, too large)
 * - no_slot: every active-download slot of the account is in use (an uncached add needs one)
 * - person_limit: this addon (person) used up its own hourly allowance of new downloads
 * - subscription: the account's plan has expired or doesn't include this (premium required)
 * - auth: API key rejected
 * - failed: the torrent itself failed (dead, virus, bad magnet, provider error state)
 * - blocked: the provider refuses this content (e.g. infringing file)
 * - no_file: no playable file matched the request
 * - network: no answer, or the provider is unavailable (HTTP 502-504, Cloudflare 520-524)
 * - provider: anything else on the provider side
 */
export type ResolveErrorCode =
  | "not_cached"
  | "uncached_limit"
  | "rate_limited"
  | "account_limit"
  | "auth"
  | "failed"
  | "blocked"
  | "no_file"
  | "provider"
  | "network"
  | "no_slot"
  | "person_limit"
  | "subscription";

export interface PlayTarget {
  infoHash: string;
  type: MediaType;
  season: number | null;
  episode: number | null;
  /** hint from the availability listing, if any */
  fileId?: string | null;
  /** release title, used as filename hint */
  title?: string | null;
  /** absolute episode number (anime-style numbering) of the requested episode, when known */
  absoluteEpisode?: number | null;
  /** air date (YYYY-MM-DD) of the requested episode, for date-named daily-show files */
  airDate?: string | null;
  /** viewer IP (CF-Connecting-IP), so the provider can hand out a nearby CDN link; also part of link cache keys */
  clientIp?: string | null;
  /**
   * Allow adding a torrent the provider doesn't have cached (starts a real download and,
   * on TorBox, spends the account's hourly uncached-add budget). Default false: cached only.
   */
  allowUncached?: boolean;
}

export interface DebridProvider {
  readonly id: DebridProviderId;
  /** bulk availability; providers without an API for it return cached: null for all */
  checkAvailability(hashes: string[]): Promise<Map<string, Availability>>;
  resolve(target: PlayTarget): Promise<ResolveResult>;
  /** account check for the admin UI */
  test(): Promise<{ ok: boolean; detail: string }>;
}

/** A Usenet (NZB) result from TorBox's own search (no indexer of the owner's). */
export interface UsenetResult {
  /** TorBox's usenet hash (lowercase hex), the id its usenet cache check takes */
  hash: string;
  title: string;
  sizeBytes: number | null;
  /** NZB link on TorBox's search API: what a usenet download is created from */
  nzb: string;
  /** posting age as TorBox reports it ("15d"), when known */
  age: string | null;
}

/** A usenet play request: `infoHash` holds the usenet hash. */
export interface UsenetPlayTarget extends PlayTarget {
  nzb: string;
}

/** TorBox Usenet for one account (src/worker/debrid/torbox-usenet.ts). */
export interface UsenetProvider {
  /** whether the account may use Usenet (TorBox Pro); false when unknown or on any error */
  enabled(): Promise<boolean>;
  search(meta: MediaMeta, req: MediaRequest, signal?: AbortSignal): Promise<UsenetResult[]>;
  /** files of every cached usenet hash (uncached hashes are absent) */
  checkCached(hashes: string[]): Promise<Map<string, DebridFile[]>>;
  /** cached only: never starts a real (slot-using) usenet download */
  resolve(target: UsenetPlayTarget): Promise<ResolveResult>;
}

/** Stremio stream object returned by /stream (subset we use). */
export interface StremioStream {
  /** left column in Stremio, e.g. "[TB⚡] FlareStream\n2160p DV" */
  name: string;
  /** multi-line details */
  description: string;
  url: string;
  behaviorHints?: {
    bingeGroup?: string;
    filename?: string;
    videoSize?: number;
    /** OpenSubtitles hash of the file, for subtitle addons */
    videoHash?: string;
    notWebReady?: boolean;
  };
}

export interface FormatContext {
  addonName: string;
  /** absolute URL of /u/<token>/play/... for this candidate */
  playUrl: string;
  meta: MediaMeta;
  req: MediaRequest;
  /** the addon's debrid service, named in the stream name's tag ("[TB⚡]"); absent: glyph only */
  debrid?: DebridProviderId;
  /** the addon's stream style (FilterProfile.format); absent = Default */
  format?: import("@shared/stream-format.ts").StreamFormat;
}

/**
 * Engine API (implemented in src/worker/engine/, pure functions, no I/O).
 * The server wires these through AppDeps; keep signatures stable.
 */
export interface EngineApi {
  parseRelease(name: string): ParsedRelease;
  /** title/year sanity + series season/episode coverage (single ep, multi-ep, season & multi-season packs, complete) */
  matchesRequest(parsed: ParsedRelease, meta: MediaMeta, req: MediaRequest): boolean;
  /** pick the playable file for the target (episode inside a pack, or the main movie file) */
  selectFile(files: DebridFile[], target: PlayTarget): DebridFile | null;
  /** filter + rank + limit according to the profile */
  applyFilters(
    candidates: Candidate[],
    profile: import("@shared/filters.ts").FilterProfile,
    req: MediaRequest,
    meta: MediaMeta,
    hints?: RankHints,
  ): Candidate[];
  formatStream(candidate: Candidate, ctx: FormatContext): StremioStream;
}

/**
 * Integration factories (implemented in src/worker/meta, sources, debrid).
 * The server wires these through AppDeps; keep signatures stable.
 */
export interface IntegrationFactories {
  /** "movie"|"series" + raw Stremio id ("tt1", "tt1:1:2", "tmdb:5", "tmdb:5:1:2") */
  parseMediaRequest(type: string, rawId: string): MediaRequest | null;
  createMetaProvider(cfg: {
    tmdbKey: string;
    /** unused: IMDb data is fetched keyless (Cinemeta + IMDb suggestions); kept for compatibility */
    imdbKey?: string;
    /** TheTVDB v4 API key (optional) and subscriber PIN (only for user-supported keys) */
    tvdbKey?: string;
    tvdbPin?: string;
    cache?: KVNamespace;
  }): MetaProvider;
  /** any configured source, through the registry (src/worker/sources/registry.ts); throws on bad config */
  createSource(spec: SourceSpec, ctx: SourceContext): SourceProvider;
  /**
   * Maps a kitsu request (req.kitsuId) to IMDb/TVDB/TMDB ids and TVDB season/episode
   * (src/worker/anime); null when the id can't be mapped. Absent: kitsu ids are unsupported.
   */
  resolveKitsu?(
    req: MediaRequest,
    deps: {
      meta: MetaProvider;
      cache?: KVNamespace;
      background?: (work: () => Promise<unknown>) => void;
    },
  ): Promise<MediaRequest | null>;
  /** fill infoHash from magnet / downloadUrl (.torrent or magnet redirect); drops unresolvable; bounded concurrency */
  resolveInfoHashes(
    results: SourceResult[],
    opts: { limit: number; signal: AbortSignal },
  ): Promise<SourceResult[]>;
  createDebridProvider(
    provider: DebridProviderId,
    apiKey: string,
    deps: {
      selectFile: EngineApi["selectFile"];
      cache?: KVNamespace;
    },
  ): DebridProvider;
  /**
   * TorBox Usenet for the account; null for other providers. Absent: no usenet streams
   * (e.g. test fakes).
   */
  createUsenetProvider?(
    provider: DebridProviderId,
    apiKey: string,
    deps: {
      selectFile: EngineApi["selectFile"];
      cache?: KVNamespace;
    },
  ): UsenetProvider | null;
}
