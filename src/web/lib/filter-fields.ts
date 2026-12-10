import type { FilterProfile } from "@shared/filters.ts";

/**
 * Identity field map, so each filter-editor section (a TanStack Form field group over the whole
 * FilterProfile) can be nested inside the editor's own field group.
 */
export const FILTER_FIELDS = {
  resolutions: "resolutions",
  excludeSources: "excludeSources",
  excludeCodecs: "excludeCodecs",
  excludeVisual: "excludeVisual",
  excludeAudio: "excludeAudio",
  hdrMode: "hdrMode",
  preferHdr: "preferHdr",
  movieSizeGb: "movieSizeGb",
  episodeSizeGb: "episodeSizeGb",
  seasonPacks: "seasonPacks",
  cachedOnly: "cachedOnly",
  preferredLanguages: "preferredLanguages",
  requiredLanguages: "requiredLanguages",
  excludedLanguages: "excludedLanguages",
  strictLanguageExclusion: "strictLanguageExclusion",
  originalLanguageRules: "originalLanguageRules",
  requireKeywords: "requireKeywords",
  excludeKeywords: "excludeKeywords",
  minSeeders: "minSeeders",
  sort: "sort",
  maxResults: "maxResults",
  maxPerResolution: "maxPerResolution",
  sources: "sources",
  requireRegex: "requireRegex",
  excludeRegex: "excludeRegex",
  preferRegex: "preferRegex",
  regexCaseSensitive: "regexCaseSensitive",
  preferGroups: "preferGroups",
  excludeGroups: "excludeGroups",
  sizeByResolution: "sizeByResolution",
  bitrateMbps: "bitrateMbps",
} as const satisfies Record<keyof FilterProfile, keyof FilterProfile>;
