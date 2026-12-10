/**
 * Anime requests ("kitsu:<id>", "mal:<id>", "anilist:<id>" movies; the same plus ":<episode>"
 * for episodes) → ordinary requests with IMDb / TVDB / TMDB ids and TVDB season/episode
 * numbering, so metadata, sources and matching work as for any other title. The raw id stays
 * as sent (cache keys, events).
 */
import type { MediaRequest, MetaProvider } from "../core/types.ts";
import { UNMAPPED_KITSU_ID } from "../meta/request.ts";
import { mapKitsuEpisode } from "./episodes.ts";
import type { AnimeIdIndex, AnimeIds, LookupOptions } from "./ids.ts";

/** The ids of a kitsu request, or of a mal:/anilist: one (whose kitsuId is UNMAPPED_KITSU_ID). */
async function idsOf(
  req: MediaRequest,
  ids: AnimeIdIndex,
  opts: LookupOptions,
): Promise<AnimeIds | null> {
  if (req.kitsuId !== UNMAPPED_KITSU_ID) return ids.byKitsu(req.kitsuId as number, opts);
  const mal = req.anime?.malId;
  const anilist = req.anime?.anilistId;
  if (mal) return ids.byMal(mal, opts);
  if (anilist) return ids.byAnilist(anilist, opts);
  return null;
}

export async function resolveKitsuRequest(
  req: MediaRequest,
  deps: { ids: AnimeIdIndex; meta: MetaProvider } & LookupOptions,
): Promise<MediaRequest | null> {
  if (req.kitsuId == null) return req;
  const a = await idsOf(req, deps.ids, { background: deps.background });
  if (!a) return null;
  const anime = { anilistId: a.anilistId, malId: a.malId, anidbId: a.anidbId };
  // the real Kitsu id when known; null for an unmapped mal:/anilist: request
  const kitsuId = a.kitsuId;

  if (req.episode === null) {
    // an episode-less anime id is a movie
    if (!a.imdbId && !a.tmdbMovieId) return null;
    return {
      ...req,
      type: "movie",
      kitsuId,
      imdbId: a.imdbId,
      tmdbId: a.tmdbMovieId,
      tvdbId: null,
      season: null,
      episode: null,
      anime: { ...anime, absoluteEpisode: null },
    };
  }

  if (!a.tvdbId && !a.imdbId && !a.tmdbShowId) return null;
  const entryEpisode = req.episode;
  let mapped = mapKitsuEpisode(a, entryEpisode, undefined);
  const series: MediaRequest = {
    ...req,
    type: "series",
    kitsuId,
    imdbId: a.imdbId,
    tmdbId: a.tmdbShowId,
    tvdbId: a.tvdbId,
    season: mapped.season,
    episode: mapped.episode,
  };
  // later seasons and absolutely numbered shows need the per-season episode counts
  if (a.tvdbSeason === -1 || (a.tvdbSeason ?? 0) > 1) {
    const meta = await deps.meta.resolve(series).catch(() => null);
    mapped = mapKitsuEpisode(a, entryEpisode, meta?.seasonEpisodeCounts);
  }
  return {
    ...series,
    season: mapped.season,
    episode: mapped.episode,
    anime: { ...anime, absoluteEpisode: mapped.absolute },
  };
}
