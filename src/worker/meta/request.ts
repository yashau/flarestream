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
 * Kitsu (anime catalogs): "kitsu:<id>" (movie) or "kitsu:<id>:<episode>", the episode
 * counted within that Kitsu entry. Any of the types "movie", "series" and "anime"; the
 * episode decides movie vs series. Ids are mapped by src/worker/anime/request.ts.
 */
const KITSU_RE = /^kitsu:(\d{1,10})(?::(\d{1,5}))?$/;

function parseKitsu(type: string, id: string): MediaRequest | null {
  const m = KITSU_RE.exec(id);
  if (!m || !["movie", "series", "anime"].includes(type)) return null;
  const kitsuId = Number(m[1]);
  const episode = m[2] === undefined ? null : Number(m[2]);
  if (kitsuId < 1 || (episode !== null && episode < 1)) return null;
  if (type === "movie" && episode !== null) return null;
  if (type === "series" && episode === null) return null;
  return {
    type: episode === null ? "movie" : "series",
    rawId: id,
    imdbId: null,
    tmdbId: null,
    tvdbId: null,
    kitsuId,
    season: null,
    episode,
  };
}

export function parseMediaRequest(type: string, rawId: string): MediaRequest | null {
  if (rawId.trim().startsWith("kitsu:")) return parseKitsu(type, rawId.trim());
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
