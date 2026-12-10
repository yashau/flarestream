/**
 * Language-aware image choice: the addon's language, then English, then textless, then any;
 * the most liked (fanart.tv) or best voted (TMDB) within the first group that has one.
 */
import type { ResolvedBrowse } from "@shared/browse.ts";

export interface ArtImage {
  url: string;
  /** ISO 639-1, "00" (fanart.tv) or "" for textless */
  lang: string;
  /** likes / vote average */
  rank: number;
}

/** The language images are picked for: "en" when English art only, else the addon's. */
export function artLanguage(s: Pick<ResolvedBrowse, "language" | "englishArtOnly">): string {
  if (s.englishArtOnly) return "en";
  return s.language.split("-")[0]?.toLowerCase() || "en";
}

const TEXTLESS = new Set(["00", ""]);

export function pickImage(images: readonly ArtImage[], lang: string): string | undefined {
  if (images.length === 0) return undefined;
  const groups = [
    images.filter((i) => i.lang === lang),
    images.filter((i) => i.lang === "en"),
    images.filter((i) => TEXTLESS.has(i.lang)),
    images,
  ];
  const group = groups.find((g) => g.length > 0) ?? [];
  return [...group].sort((a, b) => b.rank - a.rank)[0]?.url;
}
