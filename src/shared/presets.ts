/**
 * Built-in filter templates (read-only presets offered in the admin UI).
 * Ids are "preset:<slug>"; timestamps are null because they are not stored rows.
 */
import type { Template } from "./api.ts";
import { DEFAULT_FILTERS, type FilterProfile } from "./filters.ts";

function preset(slug: string, name: string, description: string, filters: FilterProfile): Template {
  return {
    id: `preset:${slug}`,
    name,
    description,
    // deep copy (plain JSON data) so presets never share arrays with DEFAULT_FILTERS
    filters: JSON.parse(JSON.stringify(filters)) as FilterProfile,
    builtin: true,
    createdAt: null,
    updatedAt: null,
  };
}

export const BUILTIN_TEMPLATES: Template[] = [
  preset(
    "balanced",
    "Balanced",
    "Sensible defaults: 720p to 4K, no cam/telesync/screener or 3D, cached first, HDR preferred.",
    DEFAULT_FILTERS,
  ),
  preset(
    "home-theater-4k",
    "Home theater 4K",
    "For a 4K HDR/Dolby Vision setup with a good sound system: REMUX and BluRay first, big files, rich audio.",
    {
      ...DEFAULT_FILTERS,
      resolutions: ["2160p", "1080p"],
      excludeSources: ["cam", "telesync", "screener", "dvd"],
      excludeCodecs: ["xvid", "mpeg2"],
      excludeVisual: ["3d"],
      hdrMode: "any",
      preferHdr: true,
      movieSizeGb: { min: 4, max: null },
      episodeSizeGb: { min: 1, max: null },
      sort: ["cached", "resolution", "source", "visual", "audio", "size"],
      maxResults: 20,
      maxPerResolution: 10,
    },
  ),
  preset(
    "4k-hdr10-no-dv",
    "4K HDR10 TV (no DV)",
    "For HDR10 TVs without Dolby Vision: hides DV-only releases that show purple/green, keeps DV+HDR10 hybrids.",
    {
      ...DEFAULT_FILTERS,
      hdrMode: "no-dv-only",
      preferHdr: true,
      sort: ["cached", "resolution", "visual", "source", "size"],
    },
  ),
  preset(
    "1080p-sdr",
    "1080p SDR",
    "For screens without HDR: 1080p at most and no HDR, HLG or Dolby Vision releases at all.",
    {
      ...DEFAULT_FILTERS,
      resolutions: ["1080p", "720p"],
      excludeVisual: ["3d"],
      hdrMode: "sdr-only",
      preferHdr: false,
      sort: ["cached", "resolution", "source", "codec", "size"],
    },
  ),
  preset(
    "mobile",
    "Mobile / data saver",
    "For phones and metered connections: 720p to 1080p H.264/HEVC, small files and a short list.",
    {
      ...DEFAULT_FILTERS,
      resolutions: ["1080p", "720p"],
      excludeCodecs: ["av1", "vc1", "mpeg2", "xvid"],
      excludeVisual: ["3d"],
      hdrMode: "no-dv",
      preferHdr: false,
      movieSizeGb: { min: null, max: 3 },
      episodeSizeGb: { min: null, max: 1 },
      sort: ["cached", "resolution", "codec", "seeders"],
      maxResults: 8,
      maxPerResolution: 4,
    },
  ),
  preset(
    "torbox-downloads",
    "Everything (TorBox downloads)",
    "Balanced, plus releases TorBox doesn't have yet: playing one queues a download on TorBox and it plays when ready. Real-Debrid accounts stay cached-only.",
    {
      ...DEFAULT_FILTERS,
      cachedOnly: false,
      // an uncached download needs peers
      minSeeders: 5,
      sort: ["cached", "resolution", "source", "seeders", "size"],
      maxResults: 30,
    },
  ),
];
