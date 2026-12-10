/**
 * Does a parsed release belong to the requested movie / episode?
 * Title sanity (normalised exact match against title + aliases), movie year +-1,
 * and series coverage (single episode, multi-episode, season pack, multi-season, complete).
 */
import type { MediaMeta, MediaRequest, ParsedRelease } from "../core/types.ts";
import { EPISODE_ONLY_ASSUMED_SEASON } from "./episodes.ts";
import { titleKey } from "./text.ts";

/** Movie releases may be off by this many years (festival vs. theatrical release). */
export const MOVIE_YEAR_TOLERANCE = 1;

const COUNTRY_SUFFIX = /\s+(?:us|uk|au|nz|ca)$/i;
const PAREN_SUFFIX = /\s*\([^)]*\)\s*$/;

/** All comparison keys for a meta title ("The Office (US)" -> "office", "officeus"). */
function metaKeys(meta: MediaMeta): Set<string> {
  const keys = new Set<string>();
  for (const t of [meta.title, ...meta.aliases]) {
    for (const v of [t, t.replace(PAREN_SUFFIX, ""), t.replace(COUNTRY_SUFFIX, "")]) {
      const k = titleKey(v);
      if (k) keys.add(k);
    }
  }
  return keys;
}

interface TitleVariant {
  key: string;
  /** year that still applies to this reading of the title */
  year: number | null;
}

/** Ways to read the release title: as-is, "A AKA B" halves, minus country suffix, plus year. */
function releaseVariants(parsed: ParsedRelease): TitleVariant[] {
  const out: TitleVariant[] = [];
  const parts = parsed.title.split(/\s+aka\s+/i);
  for (const part of [parsed.title, ...parts]) {
    out.push({ key: titleKey(part), year: parsed.year });
    out.push({ key: titleKey(part.replace(COUNTRY_SUFFIX, "")), year: parsed.year });
    // "Wonder Woman 1984" released without its real year parses the 1984 as year
    if (parsed.year !== null) out.push({ key: titleKey(`${part} ${parsed.year}`), year: null });
  }
  return out.filter((v) => v.key !== "");
}

export function isSeriesRelease(p: ParsedRelease): boolean {
  return p.seasons.length > 0 || p.episodes.length > 0 || p.isPack || p.isComplete;
}

/**
 * Season/episode coverage. Episode-only releases (no season, e.g. anime "Show - 05") count for
 * EPISODE_ONLY_ASSUMED_SEASON, or for any season when the number equals `absoluteEpisode`.
 */
export function coversEpisode(
  p: ParsedRelease,
  season: number | null,
  episode: number | null,
  absoluteEpisode?: number | null,
): boolean {
  if (season === null) return true;
  if (p.seasons.length === 0) {
    if (p.episodes.length === 0) return p.isComplete;
    if (episode === null) return season === EPISODE_ONLY_ASSUMED_SEASON;
    if (absoluteEpisode != null && p.episodes.includes(absoluteEpisode)) return true;
    return season === EPISODE_ONLY_ASSUMED_SEASON && p.episodes.includes(episode);
  }
  if (!p.seasons.includes(season)) return false;
  if (p.episodes.length === 0) return true;
  return episode === null || p.episodes.includes(episode);
}

export function matchesRequest(parsed: ParsedRelease, meta: MediaMeta, req: MediaRequest): boolean {
  const series = isSeriesRelease(parsed);
  if (req.type === "movie" ? series : !series) return false;

  const keys = metaKeys(meta);
  const variant = releaseVariants(parsed).find((v) => keys.has(v.key));
  if (!variant) return false;

  if (req.type === "movie") {
    if (variant.year !== null && meta.year !== null) {
      return Math.abs(variant.year - meta.year) <= MOVIE_YEAR_TOLERANCE;
    }
    return true;
  }
  return coversEpisode(parsed, req.season, req.episode, meta.absoluteEpisode);
}
