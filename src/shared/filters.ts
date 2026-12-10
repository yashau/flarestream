/**
 * Filter profile: the per-addon (and per-template) content rules.
 * Shared between the Worker (enforcement) and the admin UI (editor).
 * This file is the contract — extend it additively; never rename values.
 */
import { z } from "zod";

export const RESOLUTIONS = ["2160p", "1440p", "1080p", "720p", "576p", "480p", "unknown"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

/** Release source / quality class, best to worst. */
export const SOURCES = [
  "remux",
  "bluray",
  "webdl",
  "webrip",
  "hdtv",
  "dvd",
  "screener",
  "telesync",
  "cam",
  "unknown",
] as const;
export type Source = (typeof SOURCES)[number];

export const CODECS = ["av1", "hevc", "avc", "vc1", "mpeg2", "xvid", "unknown"] as const;
export type Codec = (typeof CODECS)[number];

/** Visual tags a release can carry (several at once, e.g. DV + HDR10). */
export const VISUAL_TAGS = ["dv", "hdr10plus", "hdr10", "hdr", "hlg", "10bit", "3d"] as const;
export type VisualTag = (typeof VISUAL_TAGS)[number];

export const AUDIO_TAGS = [
  "atmos",
  "truehd",
  "dtsx",
  "dtshdma",
  "dts",
  "ddp",
  "dd",
  "aac",
  "flac",
  "opus",
  "mp3",
] as const;
export type AudioTag = (typeof AUDIO_TAGS)[number];

/**
 * How to treat HDR / Dolby Vision for the viewer's display.
 * - any: no restriction.
 * - no-dv-only: drop Dolby Vision releases WITHOUT an HDR10/HDR10+ fallback layer
 *   (e.g. profile 5 web releases) — they render purple/green on non-DV displays. Hybrids stay.
 * - no-dv: drop everything tagged Dolby Vision.
 * - sdr-only: drop anything HDR/DV/HLG — for displays with no HDR at all.
 */
export const HDR_MODES = ["any", "no-dv-only", "no-dv", "sdr-only"] as const;
export type HdrMode = (typeof HDR_MODES)[number];

export const SORT_KEYS = [
  "cached",
  "resolution",
  "source",
  "visual",
  "codec",
  "audio",
  "size",
  "seeders",
  "language",
] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export const SEASON_PACK_MODES = ["include", "prefer", "exclude"] as const;
export type SeasonPackMode = (typeof SEASON_PACK_MODES)[number];

export const filterProfileSchema = z.object({
  /** Allowed resolutions. Order is irrelevant; ranking uses RESOLUTIONS order. */
  resolutions: z.array(z.enum(RESOLUTIONS)).min(1),
  excludeSources: z.array(z.enum(SOURCES)),
  excludeCodecs: z.array(z.enum(CODECS)),
  excludeVisual: z.array(z.enum(VISUAL_TAGS)),
  excludeAudio: z.array(z.enum(AUDIO_TAGS)),
  hdrMode: z.enum(HDR_MODES),
  /** Prefer HDR/DV over SDR at equal resolution (ignored when sdr-only). */
  preferHdr: z.boolean(),
  /** Size bounds in GB; null = unbounded. Episode bounds apply to single-episode releases. */
  movieSizeGb: z.object({ min: z.number().min(0).nullable(), max: z.number().min(0).nullable() }),
  episodeSizeGb: z.object({ min: z.number().min(0).nullable(), max: z.number().min(0).nullable() }),
  seasonPacks: z.enum(SEASON_PACK_MODES),
  /** Only show results the debrid service already has cached (where checkable). */
  cachedOnly: z.boolean(),
  /** ISO 639-1 codes; releases with these languages rank higher. Empty = no preference. */
  preferredLanguages: z.array(z.string().length(2)),
  /** Case-insensitive substrings; a release must contain at least one (if non-empty). */
  requireKeywords: z.array(z.string().min(1)),
  /** Case-insensitive substrings; a release containing any is dropped. */
  excludeKeywords: z.array(z.string().min(1)),
  minSeeders: z.number().int().min(0),
  /** Sort priority, first key dominates. */
  sort: z.array(z.enum(SORT_KEYS)).min(1),
  maxResults: z.number().int().min(1).max(100),
  /** 0 = unlimited. */
  maxPerResolution: z.number().int().min(0).max(100),
  /**
   * Torrent sources to search (ids from /api/sources). Absent = every enabled source;
   * when present it is non-empty.
   * Unknown or disabled ids are ignored; the built-in learned source is always searched.
   */
  sources: z.array(z.string().min(1).max(64)).min(1).max(50).optional(),
});
export type FilterProfile = z.infer<typeof filterProfileSchema>;

export const DEFAULT_FILTERS: FilterProfile = {
  resolutions: ["2160p", "1440p", "1080p", "720p"],
  excludeSources: ["cam", "telesync", "screener"],
  excludeCodecs: [],
  excludeVisual: ["3d"],
  excludeAudio: [],
  hdrMode: "any",
  preferHdr: true,
  movieSizeGb: { min: null, max: null },
  episodeSizeGb: { min: null, max: null },
  seasonPacks: "include",
  cachedOnly: true,
  preferredLanguages: ["en"],
  requireKeywords: [],
  excludeKeywords: [],
  minSeeders: 0,
  sort: ["cached", "resolution", "source", "visual", "size"],
  maxResults: 20,
  maxPerResolution: 5,
};
