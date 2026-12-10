/** Parse what the owner pastes into the Preview form into a Stremio stream id. Pure. */

export type MediaType = "movie" | "series";

export interface ParsedMediaId {
  /** Stremio base id: "tt0903747", "tmdb:1396" or "tvdb:81189" */
  id: string;
  /** Type implied by a pasted TMDB/TVDB URL, if any. */
  type: MediaType | null;
}

/**
 * Accepts: tt ids, IMDb URLs, "tmdb:<n>", "tvdb:<n>", TMDB URLs (/movie/<n>, /tv/<n>),
 * TVDB numeric ids as "tvdb:<n>". Bare numbers are treated as TMDB ids.
 */
export function parseMediaId(raw: string): ParsedMediaId | null {
  const input = raw.trim();
  if (input === "") return null;

  const imdb = /(?:^|\/)(tt\d{5,10})(?:\/|$|\?|:)/i.exec(input) ?? /^(tt\d{5,10})$/i.exec(input);
  if (imdb?.[1]) return { id: imdb[1].toLowerCase(), type: null };

  const prefixed = /^(tmdb|tvdb):(\d+)$/i.exec(input);
  if (prefixed?.[1] && prefixed[2]) {
    return { id: `${prefixed[1].toLowerCase()}:${prefixed[2]}`, type: null };
  }

  const tmdbUrl = /themoviedb\.org\/(movie|tv)\/(\d+)/i.exec(input);
  if (tmdbUrl?.[1] && tmdbUrl[2]) {
    return {
      id: `tmdb:${tmdbUrl[2]}`,
      type: tmdbUrl[1].toLowerCase() === "tv" ? "series" : "movie",
    };
  }

  if (/^\d+$/.test(input)) return { id: `tmdb:${input}`, type: null };
  return null;
}

/** Stremio stream id: base id for movies, "<base>:<season>:<episode>" for series. */
export function buildStreamId(
  base: string,
  type: MediaType,
  season: number | null,
  episode: number | null,
): string | null {
  if (type === "movie") return base;
  if (season === null || episode === null || season < 0 || episode < 1) return null;
  return `${base}:${season}:${episode}`;
}
