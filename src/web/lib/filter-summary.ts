import { RESOLUTIONS, type FilterProfile, type Range } from "@shared/filters.ts";
import {
  CHANNEL_LABELS,
  HDR_MODE_INFO,
  RESOLUTION_LABELS,
  TRASH_SOURCES,
} from "./filter-labels.ts";
import { summarizeBrowse } from "./browse-settings.ts";
import { languageChipLabel } from "./language-choices.ts";

const KNOWN_RESOLUTIONS = RESOLUTIONS.filter((r) => r !== "unknown");

function resolutionSummary(resolutions: FilterProfile["resolutions"]): string {
  const indexes = KNOWN_RESOLUTIONS.map((r, i) => (resolutions.includes(r) ? i : -1)).filter(
    (i) => i >= 0,
  );
  if (indexes.length === KNOWN_RESOLUTIONS.length) return "Any resolution";
  if (indexes.length === 0) return "Unknown resolution only";
  const labels = indexes.map((i) => RESOLUTION_LABELS[KNOWN_RESOLUTIONS[i]!]);
  if (labels.length === 1) return `${labels[0]} only`;
  const first = indexes[0]!;
  const last = indexes[indexes.length - 1]!;
  const contiguous = last - first + 1 === indexes.length;
  return contiguous ? `${labels[0]}–${labels[labels.length - 1]}` : labels.join(", ");
}

function rangeSummary(kind: string, range: Range, unit: string): string | null {
  if (range.min === null && range.max === null) return null;
  if (range.min === null) return `${kind} ≤ ${range.max} ${unit}`;
  if (range.max === null) return `${kind} ≥ ${range.min} ${unit}`;
  return `${kind} ${range.min}–${range.max} ${unit}`;
}

function sizeSummary(kind: string, range: Range): string | null {
  return rangeSummary(kind, range, "GB");
}

/** Short, human facts about a profile, for template cards and pickers. */
export function summarizeFilters(f: FilterProfile): string[] {
  const parts: string[] = [resolutionSummary(f.resolutions)];

  const hdr = HDR_MODE_INFO[f.hdrMode].short;
  if (hdr) parts.push(hdr);

  if (TRASH_SOURCES.every((s) => f.excludeSources.includes(s))) parts.push("No CAM/TS");
  if (f.cachedOnly) parts.push("Cached only");
  if (f.seasonPacks === "exclude") parts.push("No season packs");
  if (f.seasonPacks === "prefer") parts.push("Prefers season packs");

  const movie = sizeSummary("Movies", f.movieSizeGb);
  if (movie) parts.push(movie);
  const episode = sizeSummary("Episodes", f.episodeSizeGb);
  if (episode) parts.push(episode);

  if (f.hideUnreleased) parts.push("Hides unreleased");
  if (f.showAdult) parts.push("Shows adult content");
  if (f.precacheNext) parts.push("Prepares next episode");

  const perRes = Object.keys(f.sizeByResolution ?? {}).length;
  if (perRes > 0)
    parts.push(perRes === 1 ? "1 size limit by resolution" : `${perRes} size limits by resolution`);
  const bitrate = f.bitrateMbps ? rangeSummary("Bitrate", f.bitrateMbps, "Mb/s") : null;
  if (bitrate) parts.push(bitrate);
  const channels = f.excludeChannels ?? [];
  if (channels.length > 0)
    parts.push(`No ${channels.map((c) => CHANNEL_LABELS[c]).join(", ")} audio`);

  const patterns =
    (f.requireRegex?.length ?? 0) + (f.excludeRegex?.length ?? 0) + (f.preferRegex?.length ?? 0);
  if (patterns > 0) parts.push(patterns === 1 ? "1 name pattern" : `${patterns} name patterns`);
  const preferredGroups = f.preferGroups ?? [];
  if (preferredGroups.length > 0) parts.push(`Prefers ${preferredGroups.join(", ")}`);
  const hiddenGroups = f.excludeGroups ?? [];
  if (hiddenGroups.length > 0) parts.push(`No ${hiddenGroups.join(", ")}`);
  const preferences = [
    f.preferSources,
    f.preferCodecs,
    f.preferVisual,
    f.preferAudio,
    f.preferChannels,
  ].filter((l) => (l?.length ?? 0) > 0).length;
  if (preferences > 0) {
    parts.push(preferences === 1 ? "1 preference list" : `${preferences} preference lists`);
  }

  const required = f.requiredLanguages ?? [];
  if (required.length > 0) parts.push(`Audio: ${required.map(languageChipLabel).join(", ")}`);
  const excluded = f.excludedLanguages ?? [];
  if (excluded.length > 0) parts.push(`No ${excluded.map(languageChipLabel).join(", ")} audio`);
  const rules = f.originalLanguageRules?.length ?? 0;
  if (rules > 0) parts.push(rules === 1 ? "1 language rule" : `${rules} language rules`);

  if (f.libraryCatalog === false) parts.push("No library catalog");
  parts.push(...summarizeBrowse(f.browse));
  parts.push(`Top ${f.maxResults}`);
  if ((f.maxPerSource ?? 0) > 0) parts.push(`${f.maxPerSource} per source`);
  if ((f.maxPerLanguage ?? 0) > 0) parts.push(`${f.maxPerLanguage} per language`);
  return parts;
}
