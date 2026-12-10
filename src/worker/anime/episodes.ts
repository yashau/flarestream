/**
 * Absolute ↔ season/episode arithmetic for anime, from per-season episode counts
 * (MediaMeta.seasonEpisodeCounts, TVDB/TMDB numbering; season 0 = specials never counts).
 */
import type { AnimeIds } from "./ids.ts";

export type SeasonCounts = Record<number, number> | undefined;

/** Absolute number of season/episode, or null when an earlier season's count is unknown. */
export function absoluteFor(counts: SeasonCounts, season: number, episode: number): number | null {
  if (season < 1 || episode < 1) return null;
  let abs = episode;
  for (let s = 1; s < season; s++) {
    const n = counts?.[s];
    if (n === undefined || n < 0) return null;
    abs += n;
  }
  return abs;
}

/** Season/episode of an absolute number, or null when the counts don't reach it. */
export function fromAbsolute(
  counts: SeasonCounts,
  absolute: number,
): { season: number; episode: number } | null {
  if (absolute < 1 || !counts) return null;
  let left = absolute;
  for (let s = 1; counts[s] !== undefined; s++) {
    const n = counts[s] as number;
    if (left <= n) return { season: s, episode: left };
    left -= n;
  }
  return null;
}

export interface MappedEpisode {
  season: number;
  episode: number;
  /** absolute episode number, when it can be known */
  absolute: number | null;
}

/**
 * Episode `kitsuEpisode` of a Kitsu entry (one season / cour) → TVDB season/episode:
 * - dataset season ≥ 1: that season, episode + offset;
 * - season -1 (TVDB numbers the show absolutely): absolute = episode + offset, split into
 *   seasons with the counts when they reach it (else season 1, episode = absolute);
 * - season 0: special number episode + offset;
 * - no TVDB mapping: season 1, the episode as is.
 */
export function mapKitsuEpisode(
  ids: Pick<AnimeIds, "tvdbSeason" | "episodeOffset">,
  kitsuEpisode: number,
  counts: SeasonCounts,
): MappedEpisode {
  const ep = kitsuEpisode + ids.episodeOffset;
  const season = ids.tvdbSeason;
  if (season === -1) {
    const se = fromAbsolute(counts, ep);
    return { season: se?.season ?? 1, episode: se?.episode ?? ep, absolute: ep };
  }
  if (season === 0) return { season: 0, episode: ep, absolute: null };
  if (season === null) return { season: 1, episode: kitsuEpisode, absolute: kitsuEpisode };
  return { season, episode: ep, absolute: absoluteFor(counts, season, ep) };
}
