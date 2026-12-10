/** Test fixtures for the engine's unit tests (not used at runtime). */
import type { Candidate, DebridFile, MediaMeta, MediaRequest } from "../core/types.ts";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import { parseRelease } from "./title.ts";

export const GB = 1024 ** 3;

let seq = 0;

export function candidate(
  title: string,
  opts: {
    cached?: boolean | null;
    sizeGb?: number | null;
    seeders?: number | null;
    hash?: string;
    file?: DebridFile;
    origin?: string;
  } = {},
): Candidate {
  seq += 1;
  const hash = opts.hash ?? seq.toString(16).padStart(40, "0");
  return {
    infoHash: hash,
    cached: opts.cached === undefined ? true : opts.cached,
    parsed: parseRelease(title),
    file: opts.file,
    result: {
      infoHash: hash,
      title,
      sizeBytes: opts.sizeGb === null ? null : (opts.sizeGb ?? 2) * GB,
      seeders: opts.seeders === undefined ? 10 : opts.seeders,
      origin: opts.origin ?? "Indexer",
      magnet: null,
      downloadUrl: null,
    },
  };
}

export const movieMeta: MediaMeta = {
  type: "movie",
  imdbId: "tt1375666",
  tmdbId: 27205,
  title: "Inception",
  aliases: [],
  year: 2010,
};

export const movieReq: MediaRequest = {
  type: "movie",
  rawId: "tt1375666",
  imdbId: "tt1375666",
  tmdbId: null,
  season: null,
  episode: null,
};

export const showMeta: MediaMeta = {
  type: "series",
  imdbId: "tt0903747",
  tmdbId: 1396,
  title: "Breaking Bad",
  aliases: [],
  year: 2008,
};

export function episodeReq(season: number, episode: number): MediaRequest {
  return {
    type: "series",
    rawId: `tt0903747:${season}:${episode}`,
    imdbId: "tt0903747",
    tmdbId: null,
    season,
    episode,
  };
}

/** DEFAULT_FILTERS with everything that would hide test fixtures relaxed, plus overrides. */
export function profile(overrides: Partial<FilterProfile> = {}): FilterProfile {
  return {
    ...DEFAULT_FILTERS,
    resolutions: ["2160p", "1440p", "1080p", "720p", "576p", "480p", "unknown"],
    excludeSources: [],
    excludeVisual: [],
    cachedOnly: false,
    preferredLanguages: [],
    maxPerResolution: 0,
    maxResults: 100,
    ...overrides,
  };
}

export function titles(cands: Candidate[]): string[] {
  return cands.map((c) => c.result.title);
}
