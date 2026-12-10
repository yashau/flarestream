import type { MediaRequest, MediaType } from "../core/types.ts";

/**
 * Accepted ids (Stremio / Nuvio stream requests):
 *   movie:  "tt123", "tmdb:456", "tvdb:789"
 *   series: "tt123:1:2", "tmdb:456:1:2", "tvdb:789:1:2"
 * Movies must not carry season/episode; series must (a stream request is always for
 * one episode). Season 0 (specials) is allowed; episodes start at 1.
 */
const ID_RE = /^(?:(tt\d{1,10})|tmdb:(\d{1,10})|tvdb:(\d{1,10}))(?::(\d{1,4}):(\d{1,5}))?$/;

export function parseMediaRequest(type: string, rawId: string): MediaRequest | null {
  if (type !== "movie" && type !== "series") return null;
  const mediaType: MediaType = type;
  const id = rawId.trim();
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
