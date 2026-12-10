/**
 * Kitsu requests ("kitsu:<id>" movies, "kitsu:<id>:<episode>" episodes) → ordinary requests
 * with IMDb / TVDB / TMDB ids and TVDB season/episode numbering, so metadata, sources and
 * matching work as for any other title. The raw id stays "kitsu:…" (cache keys, events).
 */
import type { MediaRequest, MetaProvider } from "../core/types.ts";
import { mapKitsuEpisode } from "./episodes.ts";
import type { AnimeIdResolver, LookupOptions } from "./ids.ts";

export async function resolveKitsuRequest(
  req: MediaRequest,
  deps: { ids: AnimeIdResolver; meta: MetaProvider } & LookupOptions,
): Promise<MediaRequest | null> {
  if (req.kitsuId == null) return req;
  const a = await deps.ids.byKitsu(req.kitsuId, { background: deps.background });
  if (!a) return null;
  const anime = { anilistId: a.anilistId, malId: a.malId, anidbId: a.anidbId };

  if (req.episode === null) {
    // an episode-less kitsu id is a movie
    if (!a.imdbId && !a.tmdbMovieId) return null;
    return {
      ...req,
      type: "movie",
      imdbId: a.imdbId,
      tmdbId: a.tmdbMovieId,
      tvdbId: null,
      season: null,
      episode: null,
      anime: { ...anime, absoluteEpisode: null },
    };
  }

  if (!a.tvdbId && !a.imdbId && !a.tmdbShowId) return null;
  const kitsuEpisode = req.episode;
  let mapped = mapKitsuEpisode(a, kitsuEpisode, undefined);
  const series: MediaRequest = {
    ...req,
    type: "series",
    imdbId: a.imdbId,
    tmdbId: a.tmdbShowId,
    tvdbId: a.tvdbId,
    season: mapped.season,
    episode: mapped.episode,
  };
  // later seasons and absolutely numbered shows need the per-season episode counts
  if (a.tvdbSeason === -1 || (a.tvdbSeason ?? 0) > 1) {
    const meta = await deps.meta.resolve(series).catch(() => null);
    mapped = mapKitsuEpisode(a, kitsuEpisode, meta?.seasonEpisodeCounts);
  }
  return {
    ...series,
    season: mapped.season,
    episode: mapped.episode,
    anime: { ...anime, absoluteEpisode: mapped.absolute },
  };
}
