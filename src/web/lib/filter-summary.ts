import { RESOLUTIONS, type FilterProfile } from "@shared/filters.ts";
import { HDR_MODE_INFO, RESOLUTION_LABELS, TRASH_SOURCES } from "./filter-labels.ts";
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

function sizeSummary(kind: string, range: FilterProfile["movieSizeGb"]): string | null {
  if (range.min === null && range.max === null) return null;
  if (range.min === null) return `${kind} ≤ ${range.max} GB`;
  if (range.max === null) return `${kind} ≥ ${range.min} GB`;
  return `${kind} ${range.min}–${range.max} GB`;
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

  const required = f.requiredLanguages ?? [];
  if (required.length > 0) parts.push(`Audio: ${required.map(languageChipLabel).join(", ")}`);
  const excluded = f.excludedLanguages ?? [];
  if (excluded.length > 0) parts.push(`No ${excluded.map(languageChipLabel).join(", ")} audio`);
  const rules = f.originalLanguageRules?.length ?? 0;
  if (rules > 0) parts.push(rules === 1 ? "1 language rule" : `${rules} language rules`);

  if (f.libraryCatalog === false) parts.push("No library catalog");
  parts.push(`Top ${f.maxResults}`);
  return parts;
}
