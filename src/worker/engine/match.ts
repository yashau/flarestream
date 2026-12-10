/**
 * Does a parsed release belong to the requested movie / episode?
 * - Title: exact normalised match against title + aliases, else a similarity ratio of at least
 *   TITLE_SIMILARITY_MIN (with guards against sequels and very short titles).
 * - Year: movies within MOVIE_YEAR_TOLERANCE; series releases not older than the show.
 * - Coverage: single episode, multi-episode, season pack, multi-season, complete, air date.
 */
import type { MediaMeta, MediaRequest, ParsedRelease } from "../core/types.ts";
import { EPISODE_ONLY_ASSUMED_SEASON } from "./episodes.ts";
import { similarity, titleKey } from "./text.ts";

/** Movie releases may be off by this many years (festival vs. theatrical release). */
export const MOVIE_YEAR_TOLERANCE = 1;
/** A series release year may be at most this much before the show's first year. */
export const SERIES_YEAR_SLACK = 1;
/** Fuzzy title match threshold (1 - edit distance / longer length) on normalised keys. */
export const TITLE_SIMILARITY_MIN = 0.85;
/** Keys shorter than this only match exactly ("Up" must not match "Us"). */
export const FUZZY_MIN_KEY_LENGTH = 6;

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

/** Ways to read the release title: as-is, "A AKA B" / "A / B" parts, minus country, plus year. */
function releaseVariants(parsed: ParsedRelease): TitleVariant[] {
  const out: TitleVariant[] = [];
  const parts = parsed.title
    .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .split(/\s+aka\s+|\s*\/\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of [parsed.title, ...parts]) {
    out.push({ key: titleKey(part), year: parsed.year });
    out.push({ key: titleKey(part.replace(COUNTRY_SUFFIX, "")), year: parsed.year });
    // "Wonder Woman 1984" released without its real year parses the 1984 as year
    if (parsed.year !== null) out.push({ key: titleKey(`${part} ${parsed.year}`), year: null });
  }
  return out.filter((v) => v.key !== "");
}

const digitsOf = (key: string) => (key.match(/\d+/g) ?? []).join(" ");

/**
 * Fuzzy key match. Numbers must agree exactly so sequels ("toystory2" vs "toystory3") and
 * numbered titles never match each other, and short keys must match exactly.
 */
export function similarKeys(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < FUZZY_MIN_KEY_LENGTH) return false;
  if (digitsOf(a) !== digitsOf(b)) return false;
  return similarity(a, b) >= TITLE_SIMILARITY_MIN;
}

export function isSeriesRelease(p: ParsedRelease): boolean {
  return (
    p.seasons.length > 0 ||
    p.episodes.length > 0 ||
    p.isPack ||
    p.isComplete ||
    (p.airDate ?? null) !== null
  );
}

/**
 * Season/episode coverage. Episode-only releases (no season, e.g. anime "Show - 05") count for
 * EPISODE_ONLY_ASSUMED_SEASON, or for any season when the number equals `absoluteEpisode`.
 * Packs that list seasons without the requested one are rejected; season-less complete packs
 * are kept and resolved at file level.
 */
export function coversEpisode(
  p: ParsedRelease,
  season: number | null,
  episode: number | null,
  absoluteEpisode?: number | null,
  airDate?: string | null,
): boolean {
  if (p.airDate) return airDate != null && p.airDate === airDate;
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

function yearOk(year: number | null, meta: MediaMeta, isMovie: boolean): boolean {
  if (year === null || meta.year === null) return true;
  if (isMovie) return Math.abs(year - meta.year) <= MOVIE_YEAR_TOLERANCE;
  return year >= meta.year - SERIES_YEAR_SLACK;
}

export function matchesRequest(parsed: ParsedRelease, meta: MediaMeta, req: MediaRequest): boolean {
  const isMovie = req.type === "movie";
  if (isMovie === isSeriesRelease(parsed)) return false;

  const keys = [...metaKeys(meta)];
  const variants = releaseVariants(parsed);
  const exact = variants.filter((v) => keys.includes(v.key));
  const candidates =
    exact.length > 0 ? exact : variants.filter((v) => keys.some((k) => similarKeys(v.key, k)));
  if (!candidates.some((v) => yearOk(v.year, meta, isMovie))) return false;

  if (isMovie) return true;
  return coversEpisode(parsed, req.season, req.episode, meta.absoluteEpisode, meta.airDate);
}
