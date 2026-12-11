/**
 * User-facing labels and explanations for the filter profile.
 * Written for this project; uses the common release-name terminology people already know
 * (REMUX, WEB-DL, DV, HDR10+…). No text is taken from other addons' UIs.
 */
import { LIBRARY_SERVICES } from "./providers.ts";
import type {
  AudioTag,
  ChannelLayout,
  Codec,
  HdrMode,
  Resolution,
  SeasonPackMode,
  SortKey,
  Source,
  VisualTag,
} from "@shared/filters.ts";

export const RESOLUTION_LABELS: Record<Resolution, string> = {
  "2160p": "4K",
  "1440p": "1440p",
  "1080p": "1080p",
  "720p": "720p",
  "576p": "576p",
  "480p": "480p",
  unknown: "Unknown",
};

export { SOURCE_LABELS } from "@shared/filters.ts";

/** Theatre recordings and pre-release copies: almost never wanted. */
export const TRASH_SOURCES: readonly Source[] = ["cam", "telesync", "screener"];

export const CODEC_LABELS: Record<Codec, string> = {
  av1: "AV1",
  hevc: "HEVC / x265",
  avc: "AVC / x264",
  vc1: "VC-1",
  mpeg2: "MPEG-2",
  xvid: "XviD",
  unknown: "Unknown",
};

export const VISUAL_LABELS: Record<VisualTag, string> = {
  dv: "Dolby Vision",
  hdr10plus: "HDR10+",
  hdr10: "HDR10",
  hdr: "HDR",
  hlg: "HLG",
  "10bit": "10-bit",
  "3d": "3D",
};

export const AUDIO_LABELS: Record<AudioTag, string> = {
  atmos: "Atmos",
  truehd: "TrueHD",
  dtsx: "DTS:X",
  dtshdma: "DTS-HD MA",
  dts: "DTS",
  ddp: "DD+ / E-AC3",
  dd: "DD / AC3",
  aac: "AAC",
  flac: "FLAC",
  opus: "Opus",
  mp3: "MP3",
};

export const CHANNEL_LABELS: Record<ChannelLayout, string> = {
  "7.1": "7.1 or more",
  "5.1": "5.1",
  "2.0": "Stereo 2.0",
  "1.0": "Mono",
  unknown: "Not stated",
};

/** Plain labels as ranked-list entries (title only). */
export function titlesOnly<T extends string>(
  labels: Record<T, string>,
): Record<T, { title: string }> {
  const out = {} as Record<T, { title: string }>;
  for (const key of Object.keys(labels) as T[]) out[key] = { title: labels[key] };
  return out;
}

export interface Explained {
  title: string;
  description: string;
}

export const HDR_MODE_INFO: Record<HdrMode, Explained & { short: string | null }> = {
  any: {
    title: "Show everything",
    description:
      "No HDR or Dolby Vision restrictions. Pick this when the person's TV and player support Dolby Vision.",
    short: null,
  },
  "no-dv-only": {
    title: "No Dolby Vision without HDR fallback",
    description:
      "Hides releases that carry Dolby Vision with no HDR10 base layer (usually DV profile 5 web releases): on a TV without Dolby Vision they play with purple and green colours. DV + HDR10 hybrids stay, because they fall back to HDR10. The safe choice for most HDR TVs.",
    short: "DV-safe",
  },
  "no-dv": {
    title: "No Dolby Vision at all",
    description:
      "Hides every release tagged Dolby Vision, hybrids included. Use when a player mishandles HDR+DV hybrids too.",
    short: "No DV",
  },
  "sdr-only": {
    title: "SDR only",
    description:
      "Hides HDR10, HDR10+, Dolby Vision and HLG releases. For screens without HDR, where HDR looks dim and washed out.",
    short: "SDR only",
  },
};

export const SEASON_PACK_INFO: Record<SeasonPackMode, Explained> = {
  include: { title: "Include", description: "Season packs appear alongside single episodes." },
  prefer: { title: "Prefer", description: "Season packs rank above single-episode releases." },
  exclude: { title: "Exclude", description: "Only single-episode releases are shown." },
};

/**
 * Shown under the sort editor: the Worker ranks by debrid tier before the sort keys
 * (engine/rank.ts DEBRID_TIERS_FIRST), so moving "Cached" down changes nothing.
 */
export const DEBRID_TIERS_NOTE =
  "Whatever the order, streams the person's debrid account can play now always come first: " +
  `cached torrents and those already in their ${LIBRARY_SERVICES} library, then the rest. ` +
  'This order applies within each of those groups; add "In your library" to rank library ' +
  "torrents above other cached ones.";

/** What each sort key does when it is ranked. */
export const SORT_KEY_INFO: Record<SortKey, Explained> = {
  cached: {
    title: "Cached",
    description:
      "Instantly playable (cached) results first. Always applied first, wherever it sits.",
  },
  resolution: { title: "Resolution", description: "Higher resolution first (4K → 480p)." },
  source: { title: "Source", description: "Better source first (REMUX → BluRay → WEB-DL → …)." },
  visual: { title: "HDR / Dolby Vision", description: "HDR and Dolby Vision before SDR." },
  codec: { title: "Codec", description: "More efficient codecs first (AV1 → HEVC → AVC)." },
  audio: { title: "Audio", description: "Better audio first (Atmos / TrueHD → DTS → DD+ → AAC)." },
  size: { title: "Size", description: "Larger files first." },
  seeders: { title: "Seeders", description: "More seeders first." },
  language: { title: "Language", description: "Preferred languages first." },
  group: {
    title: "Preferred groups",
    description: "Release groups in the order listed under Release names.",
  },
  regex: {
    title: "Preferred patterns",
    description: "Names matching the preferred patterns, in the order listed.",
  },
  channels: {
    title: "Audio channels",
    description: "More channels first (7.1 → 5.1 → 2.0), or the preferred channels' order.",
  },
  library: {
    title: "In your library",
    description: `Torrents already in the person's ${LIBRARY_SERVICES} library first.`,
  },
  bitrate: {
    title: "Bitrate",
    description:
      "Higher estimated bitrate first (size ÷ running time). No effect when the running time is unknown.",
  },
};
