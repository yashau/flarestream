import type { MediaRequest, MediaType } from "../core/types.ts";

/**
 * Accepted ids (Stremio / Nuvio stream requests):
 *   movie:  "tt123", "tmdb:456", "tvdb:789"
 *   series: "tt123:1:2", "tmdb:456:1:2", "tvdb:789:1:2"
 * Movies must not carry season/episode; series must (a stream request is always for
 * one episode). Season 0 (specials) is allowed; episodes start at 1.
 */
const ID_RE = /^(?:(tt\d{1,10})|tmdb:(\d{1,10})|tvdb:(\d{1,10}))(?::(\d{1,4}):(\d{1,5}))?$/;
/**
 * Anime catalogs: "kitsu:<id>", "mal:<id>" (MyAnimeList) or "anilist:<id>" for a movie, the
 * same plus ":<episode>" for an episode, counted within that entry (one season / cour). Any of
 * the types "movie", "series" and "anime"; the episode decides movie vs series. Ids are mapped
 * by src/worker/anime/request.ts.
 */
const ANIME_RE = /^(kitsu|mal|anilist):(\d{1,10})(?::(\d{1,5}))?$/;
const ANIME_PREFIX_RE = /^(kitsu|mal|anilist):/;

/**
 * kitsuId of a "mal:"/"anilist:" request before it is mapped: not null, so the stream route
 * hands the request to the anime mapper, which reads the MAL / AniList id from req.anime.
 */
export const UNMAPPED_KITSU_ID = 0;

function parseAnime(type: string, id: string): MediaRequest | null {
  const m = ANIME_RE.exec(id);
  if (!m || !["movie", "series", "anime"].includes(type)) return null;
  const site = m[1];
  const animeId = Number(m[2]);
  const episode = m[3] === undefined ? null : Number(m[3]);
  if (animeId < 1 || (episode !== null && episode < 1)) return null;
  if (type === "movie" && episode !== null) return null;
  if (type === "series" && episode === null) return null;
  const req: MediaRequest = {
    type: episode === null ? "movie" : "series",
    rawId: id,
    imdbId: null,
    tmdbId: null,
    tvdbId: null,
    kitsuId: site === "kitsu" ? animeId : UNMAPPED_KITSU_ID,
    season: null,
    episode,
  };
  if (site === "kitsu") return req;
  return {
    ...req,
    anime: {
      malId: site === "mal" ? animeId : null,
      anilistId: site === "anilist" ? animeId : null,
      anidbId: null,
      absoluteEpisode: null,
    },
  };
}

export function parseMediaRequest(type: string, rawId: string): MediaRequest | null {
  const id = rawId.trim();
  if (ANIME_PREFIX_RE.test(id)) return parseAnime(type, id);
  if (type !== "movie" && type !== "series") return null;
  const mediaType: MediaType = type;
  const m = ID_RE.exec(id);
  if (!m) return null;
  const [, imdb, tmdb, tvdb, season, episode] = m;
  const hasEpisode = season !== undefined && episode !== undefined;
  if (mediaType === "movie" && hasEpisode) return null;
  if (mediaType === "series" && !hasEpisode) return null;

  const toId = (v: string | undefined): number | null => {
    if (v === undefined) return null;
    const n = Number(v);
    return n > 0 ? n : null;
  };
  const tmdbId = toId(tmdb);
  const tvdbId = toId(tvdb);
  if (tmdb !== undefined && tmdbId === null) return null;
  if (tvdb !== undefined && tvdbId === null) return null;

  const s = hasEpisode ? Number(season) : null;
  const e = hasEpisode ? Number(episode) : null;
  if (e !== null && e < 1) return null;

  return {
    type: mediaType,
    rawId: id,
    imdbId: imdb ?? null,
    tmdbId,
    tvdbId,
    season: s,
    episode: e,
  };
}
