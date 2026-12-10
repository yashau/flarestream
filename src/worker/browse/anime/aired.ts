/**
 * How many episodes of a long-running show have aired, from TMDB (TMDB_API_KEY): Kitsu dates
 * only part of a long runner's episodes and lists placeholders far ahead, and MyAnimeList
 * counts none while a show airs. Used for entries the id index files as a whole show numbered
 * absolutely (TVDB season -1, no offset), where the show's count is the entry's.
 */
import { createTmdbApi } from "../tmdb/api.ts";
import type { BrowseCtx } from "../types.ts";

interface TmdbShow {
  seasons?: { season_number?: number; episode_count?: number }[];
  last_episode_to_air?: { season_number?: number; episode_number?: number } | null;
}

/**
 * The aired count: the last aired episode's number, plus the episodes of the seasons before
 * it when TMDB numbers episodes within each season. Null when unknown.
 */
export function airedFromTmdb(show: TmdbShow | null): number | null {
  const last = show?.last_episode_to_air;
  const season = last?.season_number ?? 0;
  const episode = last?.episode_number ?? 0;
  if (!(season > 0) || !(episode > 0)) return null;
  const seasons = (show?.seasons ?? []).filter((s) => (s.season_number ?? 0) > 0);
  const own = seasons.find((s) => s.season_number === season)?.episode_count ?? 0;
  // numbered across the whole show: the last episode's number is the count already
  if (episode > own) return episode;
  const before = seasons
    .filter((s) => (s.season_number ?? 0) < season)
    .reduce((sum, s) => sum + (s.episode_count ?? 0), 0);
  return before + episode;
}

export async function tmdbAiredCount(
  ctx: Pick<BrowseCtx, "fetch" | "signal">,
  apiKey: string,
  tmdbShowId: number,
): Promise<number | null> {
  const opts = { fetch: ctx.fetch, signal: ctx.signal, retries: 0, timeoutMs: 2500 };
  const api = createTmdbApi(apiKey, opts);
  return airedFromTmdb(await api.get<TmdbShow>(`/tv/${tmdbShowId}`));
}
