/**
 * Movie meta from one TMDB call: /movie/{id} with credits, videos, images, release dates,
 * external ids and translations appended.
 */
import type { MetaDetail, MetaQuery, MetaResult } from "../types.ts";
import type { TmdbApi } from "./api.ts";
import { metaLinks } from "./links.ts";
import {
  commonFields,
  directorsOf,
  imdbIdOf,
  mediaLanguages,
  movieCertifications,
  releasedOf,
  runtimeOf,
  titleOf,
  writersOf,
  yearOf,
  type TmdbDetailsBase,
  type TmdbReleaseDates,
} from "./to-stremio.ts";

export const MOVIE_APPENDS = "credits,videos,images,release_dates,external_ids,translations";
/** a released movie's meta changes rarely */
export const MOVIE_TTL_S = 3 * 86_400;
/** unreleased or released in the last RECENT_DAYS: dates, art and trailers still move */
export const MOVIE_RECENT_TTL_S = 86_400;
const RECENT_DAYS = 60;

export interface TmdbMovie extends TmdbDetailsBase {
  title?: string;
  original_title?: string;
  release_date?: string | null;
  runtime?: number | null;
  imdb_id?: string | null;
  release_dates?: TmdbReleaseDates;
}

export function fetchMovie(api: TmdbApi, tmdbId: number, language: string) {
  return api.get<TmdbMovie>(`/movie/${tmdbId}`, {
    language,
    append_to_response: MOVIE_APPENDS,
    include_image_language: mediaLanguages(language),
    include_video_language: mediaLanguages(language),
  });
}

export function movieTtl(releaseDate: string | null | undefined, now: number): number {
  const released = releasedOf(releaseDate);
  if (!released) return MOVIE_RECENT_TTL_S;
  return now - Date.parse(released) < RECENT_DAYS * 86_400_000 ? MOVIE_RECENT_TTL_S : MOVIE_TTL_S;
}

export function movieToMeta(
  d: TmdbMovie,
  q: MetaQuery,
  opts: { language: string; now: number },
): MetaResult | null {
  const name = titleOf(d, d.title, d.original_title);
  if (!name) return null;
  const imdbId = imdbIdOf(d, d.imdb_id);
  const directors = directorsOf(d.credits);
  const writers = writersOf(d.credits);
  const base = commonFields(d, opts.language, movieCertifications(d.release_dates));
  const meta: MetaDetail = { ...base, id: q.id, type: "movie", name };
  const year = yearOf(d.release_date);
  if (year) meta.releaseInfo = year;
  const released = releasedOf(d.release_date);
  if (released) meta.released = released;
  const runtime = runtimeOf(d.runtime);
  if (runtime) meta.runtime = runtime;
  if (directors.length > 0) meta.director = directors.map((p) => p.name);
  if (writers.length > 0) meta.writer = writers.map((p) => p.name);
  meta.app_extras = {
    ...base.app_extras,
    ...(directors.length > 0 ? { directors } : {}),
    ...(writers.length > 0 ? { writers } : {}),
  };
  meta.links = metaLinks({
    type: "movie",
    name,
    imdbId,
    genres: d.genres,
    ...(base.app_extras?.cast ? { cast: base.app_extras.cast } : {}),
    directors,
    writers,
  });
  // other stream addons know the IMDb id; ours accepts both
  meta.behaviorHints = { defaultVideoId: imdbId ?? q.id, hasScheduledVideos: false };
  return { meta, ttlSeconds: movieTtl(d.release_date, opts.now) };
}
