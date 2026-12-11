/**
 * Filter profile: the per-addon (and per-template) content rules.
 * Shared between the Worker (enforcement) and the admin UI (editor).
 * This file is the contract — extend it additively; never rename values.
 */
import { z } from "zod";
import { browseSettingsSchema } from "./browse.ts";
import { MAX_PATTERN_LENGTH, MAX_PATTERNS, patternProblem } from "./regex-rules.ts";
import { streamFormatSchema } from "./stream-format.ts";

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

/** Short names for each source, as release names spell them (admin UI and preview explain). */
export const SOURCE_LABELS: Record<Source, string> = {
  remux: "REMUX",
  bluray: "BluRay",
  webdl: "WEB-DL",
  webrip: "WEBRip",
  hdtv: "HDTV",
  dvd: "DVD",
  screener: "Screener",
  telesync: "Telesync",
  cam: "CAM",
  unknown: "Unknown",
};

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
 * Audio channel layouts, most channels first. A release's parsed channels ("6.1", "2.1", …)
 * fall into the class of their main channel count: 7+ → 7.1, 5–6 → 5.1, 2–4 → 2.0, 1 → 1.0;
 * "unknown" when the name doesn't say.
 */
export const CHANNEL_LAYOUTS = ["7.1", "5.1", "2.0", "1.0", "unknown"] as const;
export type ChannelLayout = (typeof CHANNEL_LAYOUTS)[number];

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
  /** preferGroups order (added automatically above the quality keys when absent) */
  "group",
  /** preferRegex order (added automatically above the quality keys when absent) */
  "regex",
  /** estimated bitrate (size ÷ runtime), higher first */
  "bitrate",
  /** audio channels (preferChannels order, else more channels first) */
  "channels",
  /** already in the person's debrid library first (opt-in: in no default or preset) */
  "library",
] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export const SEASON_PACK_MODES = ["include", "prefer", "exclude"] as const;
export type SeasonPackMode = (typeof SEASON_PACK_MODES)[number];

/**
 * Special values in the language lists, besides ISO 639-1 codes:
 * - original: the title's original language (from metadata; ignored while unknown)
 * - multi: multi-language / dual-audio releases
 * - unknown: releases whose audio language can't be told (excluded list only)
 */
export const SPECIAL_LANGUAGES = ["original", "multi", "unknown"] as const;
export type SpecialLanguage = (typeof SPECIAL_LANGUAGES)[number];

const languageCode = z.string().regex(/^[a-z]{2}$/);
/** A requiredLanguages entry: an ISO 639-1 code, "original" or "multi". */
export const requiredLanguageSchema = z.union([languageCode, z.enum(["original", "multi"])]);
/** An excludedLanguages entry: an ISO 639-1 code or any special value. */
export const excludedLanguageSchema = z.union([languageCode, z.enum(SPECIAL_LANGUAGES)]);

/**
 * "If the title's original language is X, prefer audio Y with subtitles Z." A template holds an
 * ordered list; the first rule whose `whenOriginal` matches applies. Ranking only, never hides.
 */
export const originalLanguageRuleSchema = z.object({
  /** "any", an ISO 639-1 code, or "not:<code>" (any known original language but that one) */
  whenOriginal: z.string().regex(/^(?:any|[a-z]{2}|not:[a-z]{2})$/),
  /** "original" (the title's own language) or an ISO 639-1 code */
  preferAudio: z.string().regex(/^(?:original|[a-z]{2})$/),
  /** ISO 639-1 code, or null for no subtitle preference */
  preferSubtitles: z
    .string()
    .regex(/^[a-z]{2}$/)
    .nullable(),
});
export type OriginalLanguageRule = z.infer<typeof originalLanguageRuleSchema>;
export const MAX_ORIGINAL_LANGUAGE_RULES = 10;

/** One release-name pattern; rejected when patternProblem finds anything wrong with it. */
export const regexPatternSchema = z
  .string()
  .max(MAX_PATTERN_LENGTH)
  .superRefine((value, ctx) => {
    const problem = patternProblem(value);
    if (problem) ctx.addIssue({ code: "custom", message: `${problem}: ${value}` });
  });
const patternList = z.array(regexPatternSchema).max(MAX_PATTERNS);

/** A min/max pair; null = unbounded on that side. */
export const rangeSchema = z.object({
  min: z.number().min(0).nullable(),
  max: z.number().min(0).nullable(),
});
export type Range = z.infer<typeof rangeSchema>;

/** Size bounds for one resolution (GB): movies, and single episodes (as for episodeSizeGb). */
export const resolutionSizeSchema = z.object({
  movie: rangeSchema.optional(),
  episode: rangeSchema.optional(),
});
export type ResolutionSize = z.infer<typeof resolutionSizeSchema>;

export const MAX_GROUPS = 50;
/** A release-group name as parsed from release names (no spaces at either end). */
export const releaseGroupSchema = z.string().trim().min(1).max(64);
const groupList = z.array(releaseGroupSchema).max(MAX_GROUPS);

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
  movieSizeGb: rangeSchema,
  episodeSizeGb: rangeSchema,
  seasonPacks: z.enum(SEASON_PACK_MODES),
  /** Only show results the debrid service already has cached (where checkable). */
  cachedOnly: z.boolean(),
  /** ISO 639-1 codes; releases with these languages rank higher. Empty = no preference. */
  preferredLanguages: z.array(z.string().length(2)),
  /**
   * Keep only releases with at least one of these AUDIO languages. Absent/empty = no rule.
   * Releases with no detectable audio language are kept (exclude "unknown" to drop them);
   * a multi/dual-audio release that names its languages counts as having each of them plus
   * the original language, and one that names none counts as a match.
   */
  requiredLanguages: z.array(requiredLanguageSchema).max(50).optional(),
  /**
   * Drop releases whose audio languages are ALL in this list (a dual-audio English + Russian
   * release survives excluding Russian), or ANY of them with strictLanguageExclusion.
   * "multi" drops every multi/dual-audio release, "unknown" every release of unknown audio.
   */
  excludedLanguages: z.array(excludedLanguageSchema).max(50).optional(),
  /** excludedLanguages drops a release when any (not every) audio language is excluded */
  strictLanguageExclusion: z.boolean().optional(),
  /** ordered original-language rules (ranking only); absent/empty = no rule */
  originalLanguageRules: z
    .array(originalLanguageRuleSchema)
    .max(MAX_ORIGINAL_LANGUAGE_RULES)
    .optional(),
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
  /**
   * Regular expressions on the release name (and the selected file's name), checked by
   * patternProblem (src/shared/regex-rules.ts) so none can backtrack catastrophically.
   * requireRegex: at least one must match (if non-empty). excludeRegex: any match drops it.
   * preferRegex: ordered, the first pattern that matches ranks highest ("regex" sort key).
   */
  requireRegex: patternList.optional(),
  excludeRegex: patternList.optional(),
  preferRegex: patternList.optional(),
  /** patterns are case-insensitive unless this is true */
  regexCaseSensitive: z.boolean().optional(),
  /**
   * Release groups (scene "-GROUP" suffix or fansub "[Group]" prefix), case-insensitive.
   * preferGroups: ordered, first ranks highest ("group" sort key). excludeGroups: dropped.
   */
  preferGroups: groupList.optional(),
  excludeGroups: groupList.optional(),
  /**
   * Extra size bounds (GB) per resolution, on top of movieSizeGb / episodeSizeGb: e.g. 4K
   * movies 15–80 GB, 1080p movies 4–20 GB. Absent resolution or bound = unbounded.
   */
  sizeByResolution: z.partialRecord(z.enum(RESOLUTIONS), resolutionSizeSchema).optional(),
  /**
   * Bitrate bounds in Mb/s, estimated from the playable size and the runtime in the title's
   * metadata. Releases whose bitrate can't be estimated (no runtime or size) are kept.
   */
  bitrateMbps: rangeSchema.optional(),
  /** channel layouts to hide; e.g. ["2.0", "1.0"] keeps 5.1 and up (and unknown, unless listed) */
  excludeChannels: z.array(z.enum(CHANNEL_LAYOUTS)).optional(),
  /**
   * Ordered preferences per value, best first. They change how the matching sort key ranks:
   * listed values first in list order, then the rest in the key's usual order. Absent or
   * empty = the key's usual order. Ranking only; nothing is hidden.
   */
  preferSources: z.array(z.enum(SOURCES)).optional(),
  preferCodecs: z.array(z.enum(CODECS)).optional(),
  preferVisual: z.array(z.enum(VISUAL_TAGS)).optional(),
  preferAudio: z.array(z.enum(AUDIO_TAGS)).optional(),
  preferChannels: z.array(z.enum(CHANNEL_LAYOUTS)).optional(),
  /**
   * At most this many results per audio language (a release counts under its most preferred
   * language, else its first). 0 or absent = unlimited.
   */
  maxPerLanguage: z.number().int().min(0).max(100).optional(),
  /**
   * At most this many results per release source (REMUX, BluRay, WEB-DL, …), one number for
   * every source, counted in rank order when serving like maxPerResolution. 0 or absent =
   * unlimited. The order sources rank in is preferSources (the "source" sort key).
   */
  maxPerSource: z.number().int().min(0).max(100).optional(),
  /**
   * Hide everything for a movie not yet out digitally (TMDB release dates; recent theatrical-only
   * releases count as not out) or an episode that hasn't aired. Torrents already in the
   * person's debrid library still show. Unknown dates never hide anything.
   */
  hideUnreleased: z.boolean().optional(),
  /**
   * Show adult content in stream lists. Absent / false = hidden: titles TMDB flags as adult
   * and releases named like adult content (src/worker/engine/adult.ts). Catalogs have their
   * own age cap (browse settings).
   */
  showAdult: z.boolean().optional(),
  /**
   * After an episode plays, ask the debrid service to prepare the next one (src/worker/
   * precache-next.ts): nothing when it is cached or in the same pack; on TorBox an uncached
   * next episode is queued within the person's hourly allowance and the account's slots;
   * never on Real-Debrid. Absent = off.
   */
  precacheNext: z.boolean().optional(),
  /**
   * Show the debrid account's finished downloads as the "Debrid library" catalog in
   * Stremio/Nuvio. Absent = on. Off empties the catalog; the manifest never changes.
   */
  libraryCatalog: z.boolean().optional(),
  /**
   * Catalogs, search and display metadata (src/shared/browse.ts). Absent = the defaults.
   * Settings never change the manifest: a switched-off catalog answers an empty list.
   */
  browse: browseSettingsSchema.optional(),
  /**
   * How streams read in Stremio/Nuvio: a ready-made style or custom templates
   * (src/shared/stream-format.ts). Absent = Default. Applied when serving: never re-searches.
   */
  format: streamFormatSchema.optional(),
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
