/**
 * Live filter/format preview for the filter editor. Runs the Worker's own engine (parser,
 * rules, ranking and stream formatter) in the browser: those modules are pure TypeScript with
 * no I/O, so the preview can never drift from what the addon actually serves.
 */
import { DEFAULT_DEBRID_PROVIDER, type DebridProviderId } from "@shared/api.ts";
import type { FilterProfile } from "@shared/filters.ts";
import type { Candidate, MediaMeta, MediaRequest } from "../../worker/core/types.ts";
import { rankAndLimit, ruleDropReason, type DropReason } from "../../worker/engine/filter.ts";
import { formatStream } from "../../worker/engine/format.ts";
import { BYTES_PER_GB } from "../../worker/engine/rank.ts";
import {
  matchingRule,
  originalLanguageOf,
  releaseLanguages,
  ruleTier,
} from "../../worker/engine/release-languages.ts";
import { parseRelease } from "../../worker/engine/title.ts";

export type SampleCache = "cached" | "uncached" | "unknown";

export interface SampleRelease {
  id: string;
  name: string;
  /** GB (1024³), null = unknown */
  sizeGb: number | null;
  seeders: number | null;
  cache: SampleCache;
}

export type PreviewType = "movie" | "series";

export type PreviewOutcome =
  | {
      kind: "shown";
      position: number;
      name: string;
      description: string;
      /** how the matching original-language rule ranked it (absent: no rule applies) */
      ruleNote?: string;
    }
  | { kind: "dropped"; reason: DropReason }
  | { kind: "limited" };

export const DROP_REASON_LABEL: Record<DropReason, string> = {
  extra: "Extra / sample / trailer (never shown)",
  unreleased: "Not released yet",
  adult: "Adult content",
  resolution: "Resolution not allowed",
  source: "Excluded source",
  codec: "Excluded codec",
  visual: "Excluded video tag",
  audio: "Excluded audio",
  channels: "Excluded audio channels",
  hdr: "HDR / Dolby Vision rule",
  uncached: "Cached only",
  "season-pack": "Season packs excluded",
  size: "Outside the size range",
  bitrate: "Outside the bitrate range",
  seeders: "Too few seeders",
  "excluded-keyword": "Excluded keyword",
  "missing-keyword": "Missing a required keyword",
  "excluded-group": "Excluded release group",
  "excluded-regex": "Matches an excluded pattern",
  "missing-regex": "Matches no required pattern",
  "missing-language": "Not in a required audio language",
  "excluded-language": "Excluded audio language",
};

export const DEFAULT_SAMPLES: Record<PreviewType, Omit<SampleRelease, "id">[]> = {
  movie: [
    {
      name: "Example.Movie.2023.2160p.UHD.BluRay.REMUX.DV.HDR10.TrueHD.Atmos.7.1-GRP",
      sizeGb: 62,
      seeders: 40,
      cache: "cached",
    },
    {
      name: "Example.Movie.2023.2160p.WEB-DL.DV.DDP5.1.H.265-GRP",
      sizeGb: 16,
      seeders: 120,
      cache: "cached",
    },
    {
      name: "Example.Movie.2023.1080p.BluRay.x264.DTS-HD.MA.5.1-GRP",
      sizeGb: 14,
      seeders: 80,
      cache: "uncached",
    },
    {
      name: "Example.Movie.2023.1080p.WEBRip.x265.10bit.AAC5.1-GRP",
      sizeGb: 2.1,
      seeders: 300,
      cache: "unknown",
    },
    {
      name: "Example.Movie.2023.1080p.WEB-DL.DDP5.1.H.264.RUS-GRP",
      sizeGb: 4.2,
      seeders: 70,
      cache: "cached",
    },
    { name: "Example.Movie.2023.HDCAM.x264-GRP", sizeGb: 1.4, seeders: 900, cache: "cached" },
  ],
  series: [
    {
      name: "Example.Show.S02E05.2160p.WEB-DL.DV.HDR10.DDP5.1.Atmos.H.265-GRP",
      sizeGb: 7.5,
      seeders: 60,
      cache: "cached",
    },
    {
      name: "Example.Show.S02E05.1080p.WEB-DL.DDP5.1.H.264-GRP",
      sizeGb: 3.2,
      seeders: 150,
      cache: "cached",
    },
    {
      name: "Example.Show.S02.1080p.BluRay.x265.10bit.AAC5.1-GRP",
      sizeGb: 28,
      seeders: 45,
      cache: "uncached",
    },
    { name: "Example.Show.S02E05.720p.HDTV.x264-GRP", sizeGb: 0.9, seeders: 12, cache: "unknown" },
    {
      name: "[Group] Example Show S02E05 [1080p][Dual Audio][Eng Subs]",
      sizeGb: 1.4,
      seeders: 30,
      cache: "cached",
    },
  ],
};

const CACHED: Record<SampleCache, boolean | null> = {
  cached: true,
  uncached: false,
  unknown: null,
};

/** The sample title's original language in the preview ("ja-anime": Japanese animation). */
export const PREVIEW_ORIGINALS = [
  { value: "unknown", label: "Unknown" },
  { value: "en", label: "English" },
  { value: "ja-anime", label: "Japanese (anime)" },
  { value: "ja", label: "Japanese (live action)" },
  { value: "ko", label: "Korean" },
  { value: "fr", label: "French" },
  { value: "es", label: "Spanish" },
  { value: "ru", label: "Russian" },
  { value: "hi", label: "Hindi" },
] as const;
export type PreviewOriginal = (typeof PREVIEW_ORIGINALS)[number]["value"];

function originalMeta(original: PreviewOriginal): Partial<MediaMeta> {
  if (original === "unknown") return {};
  if (original === "ja-anime") return { originalLanguage: "ja", animation: true };
  return { originalLanguage: original };
}

/** Running time the preview assumes (minutes), for bitrate limits and the Bitrate sort key. */
export const PREVIEW_RUNTIME: Record<PreviewType, number> = { movie: 120, series: 50 };

/** Preview "not out yet": a digital release / air date far in the future. */
const UNRELEASED_META: Record<PreviewType, Partial<MediaMeta>> = {
  movie: { releaseDates: { theatrical: null, digital: "9999-12-31", primary: null } },
  series: { episodeAirDate: "9999-12-31" },
};

/** Metadata matching the samples. Request matching is skipped in the preview (no real title). */
function previewContext(
  type: PreviewType,
  original: PreviewOriginal,
  unreleased: boolean,
): { meta: MediaMeta; req: MediaRequest } {
  const series = type === "series";
  return {
    meta: {
      type,
      imdbId: null,
      tmdbId: null,
      title: "Example",
      aliases: [],
      year: 2023,
      runtimeMinutes: series ? PREVIEW_RUNTIME.series : PREVIEW_RUNTIME.movie,
      ...originalMeta(original),
      ...(unreleased ? UNRELEASED_META[type] : {}),
    },
    req: {
      type,
      rawId: "preview",
      imdbId: null,
      tmdbId: null,
      season: series ? 2 : null,
      episode: series ? 5 : null,
    },
  };
}

function toCandidate(s: SampleRelease, index: number): Candidate {
  const infoHash = (index + 1).toString(16).padStart(40, "0");
  return {
    infoHash,
    cached: CACHED[s.cache],
    parsed: parseRelease(s.name),
    result: {
      infoHash,
      title: s.name,
      sizeBytes: s.sizeGb === null ? null : Math.round(s.sizeGb * BYTES_PER_GB),
      seeders: s.seeders,
      origin: "Indexer",
      magnet: null,
      downloadUrl: null,
    },
  };
}

/** What the person would see for each sample, in sample order. */
export function previewSamples(
  samples: readonly SampleRelease[],
  profile: FilterProfile,
  type: PreviewType,
  addonName: string,
  original: PreviewOriginal = "unknown",
  unreleased = false,
  debrid: DebridProviderId = DEFAULT_DEBRID_PROVIDER,
): PreviewOutcome[] {
  const { meta, req } = previewContext(type, original, unreleased);
  const candidates = samples.map(toCandidate);
  const reasons = candidates.map((c) => ruleDropReason(c, profile, req, meta));
  const kept = candidates.filter((_, i) => reasons[i] === null);
  const shown = rankAndLimit(kept, profile, meta, type === "movie");
  const originalLanguage = originalLanguageOf(meta);
  const rule = matchingRule(profile.originalLanguageRules, originalLanguage);
  return candidates.map((c, i): PreviewOutcome => {
    const reason = reasons[i];
    if (reason) return { kind: "dropped", reason };
    const position = shown.indexOf(c);
    if (position === -1) return { kind: "limited" };
    const stream = formatStream(c, {
      addonName,
      playUrl: "",
      meta,
      req,
      debrid,
      format: profile.format,
    });
    return {
      kind: "shown",
      position: position + 1,
      name: stream.name,
      description: stream.description,
      ...(rule
        ? { ruleNote: RULE_TIER_NOTE[ruleTier(releaseLanguages(c, meta), rule, originalLanguage)] }
        : {}),
    };
  });
}

/** What the original-language rule made of a shown release, by tier (see ruleTier). */
export const RULE_TIER_NOTE: Record<number, string> = {
  3: "Language rule: preferred audio and subtitles (ranked first)",
  2: "Language rule: preferred audio, subtitles not mentioned",
  1: "Language rule: preferred audio, other subtitles",
  0: "Language rule: not the preferred audio",
};
