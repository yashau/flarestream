/**
 * Series meta: /tv/{id} with credits, videos, images, content ratings, external ids and
 * translations appended, then every season (specials = season 0) in calls of up to 20
 * `season/N` appends (TMDB's append limit), fetched in parallel.
 *
 * Episode ids are "tt…:S:E" so other stream addons keep working, for seasons IMDb (Cinemeta)
 * also has. A TMDB season IMDb lacks (IMDb splits or merges seasons differently, often for
 * anime) gets "tmdb:<id>:S:E" instead, which our stream route resolves; so does a series with no
 * IMDb id. Specials always use the IMDb id when there is one.
 */
import type { MetaDetail, MetaQuery, MetaResult, MetaVideo } from "../types.ts";
import { tmdbImage, type TmdbApi } from "./api.ts";
import { metaLinks } from "./links.ts";
import {
  commonFields,
  directorsOf,
  imdbIdOf,
  mediaLanguages,
  POSTER_SIZE,
  releasedOf,
  runtimeOf,
  STILL_SIZE,
  titleOf,
  tvCertifications,
  writersOf,
  yearOf,
  type TmdbDetailsBase,
  type TmdbPerson,
} from "./to-stremio.ts";

export const SERIES_APPENDS = "credits,videos,images,content_ratings,external_ids,translations";
/** TMDB allows this many append_to_response entries per call */
export const SEASONS_PER_CALL = 20;
/** at most this many season calls (100 seasons): a guard against odd data */
export const MAX_SEASON_CALLS = 5;
/** an ended series */
export const SERIES_TTL_S = 3 * 86_400;
/** a series still airing: new episodes, dates and stills arrive */
export const SERIES_AIRING_TTL_S = 12 * 3600;
const ONGOING = new Set(["Returning Series", "In Production", "Planned"]);

interface TmdbEpisodeRef {
  season_number?: number;
  episode_number?: number;
  air_date?: string | null;
  runtime?: number | null;
}

export interface TmdbSeasonSummary {
  season_number?: number;
  episode_count?: number;
  poster_path?: string | null;
}

export interface TmdbTv extends TmdbDetailsBase {
  name?: string;
  original_name?: string;
  first_air_date?: string | null;
  last_air_date?: string | null;
  episode_run_time?: number[];
  last_episode_to_air?: TmdbEpisodeRef | null;
  next_episode_to_air?: TmdbEpisodeRef | null;
  seasons?: TmdbSeasonSummary[];
  created_by?: TmdbPerson[];
  content_ratings?: { results?: { iso_3166_1?: string; rating?: string }[] };
}

export interface TmdbEpisode extends TmdbEpisodeRef {
  name?: string;
  overview?: string;
  still_path?: string | null;
  vote_average?: number;
  vote_count?: number;
}

export interface TmdbSeason {
  season_number?: number;
  poster_path?: string | null;
  episodes?: TmdbEpisode[];
}

export function fetchSeries(api: TmdbApi, tmdbId: number, language: string) {
  return api.get<TmdbTv>(`/tv/${tmdbId}`, {
    language,
    append_to_response: SERIES_APPENDS,
    include_image_language: mediaLanguages(language),
    include_video_language: mediaLanguages(language),
  });
}

/** The season numbers TMDB lists, in calls of SEASONS_PER_CALL. */
export function seasonChunks(d: TmdbTv): number[][] {
  const numbers = [
    ...new Set(
      (d.seasons ?? [])
        .map((s) => s.season_number)
        .filter((n): n is number => typeof n === "number" && n >= 0),
    ),
  ].toSorted((a, b) => a - b);
  const chunks: number[][] = [];
  for (let i = 0; i < numbers.length && chunks.length < MAX_SEASON_CALLS; i += SEASONS_PER_CALL) {
    chunks.push(numbers.slice(i, i + SEASONS_PER_CALL));
  }
  return chunks;
}

/** Every season's episodes; a failed call fails the meta (an incomplete list would mislead). */
export async function fetchSeasons(
  api: TmdbApi,
  tmdbId: number,
  language: string,
  chunks: readonly number[][],
): Promise<TmdbSeason[]> {
  const responses = await Promise.all(
    chunks.map((chunk) =>
      api.get<Record<string, unknown>>(`/tv/${tmdbId}`, {
        language,
        append_to_response: chunk.map((n) => `season/${n}`).join(","),
      }),
    ),
  );
  const seasons: TmdbSeason[] = [];
  responses.forEach((res, i) => {
    if (!res) throw new Error(`TMDB tv ${tmdbId}: season call ${i} returned nothing`);
    for (const n of chunks[i] ?? []) {
      const season = res[`season/${n}`];
      if (season && typeof season === "object") seasons.push(season as TmdbSeason);
    }
  });
  return seasons;
}

export function seriesTtl(d: TmdbTv): number {
  return ONGOING.has(d.status ?? "") || d.next_episode_to_air ? SERIES_AIRING_TTL_S : SERIES_TTL_S;
}

function releaseInfoOf(d: TmdbTv): string | undefined {
  const first = yearOf(d.first_air_date);
  if (!first) return undefined;
  if (ONGOING.has(d.status ?? "") || !d.last_air_date) return `${first}–`;
  const last = yearOf(d.last_air_date);
  return !last || last === first ? first : `${first}–${last}`;
}

function episodeId(
  tmdbId: number,
  imdbId: string | undefined,
  imdbSeasons: ReadonlySet<number> | null,
  season: number,
  episode: number,
): string {
  if (imdbId && (season === 0 || !imdbSeasons || imdbSeasons.has(season))) {
    return `${imdbId}:${season}:${episode}`;
  }
  return `tmdb:${tmdbId}:${season}:${episode}`;
}

export interface SeriesInput {
  details: TmdbTv;
  seasons: readonly TmdbSeason[];
  /** seasons IMDb lists with a released episode; null: unknown (trust TMDB's numbering) */
  imdbSeasons: ReadonlySet<number> | null;
}

export function seriesVideos(
  input: SeriesInput,
  imdbId: string | undefined,
  background: string | undefined,
  now: number,
): MetaVideo[] {
  const d = input.details;
  const summaryPosters = new Map(
    (d.seasons ?? []).map((s) => [s.season_number, s.poster_path] as const),
  );
  const videos: MetaVideo[] = [];
  const seen = new Set<string>();
  for (const season of input.seasons) {
    const sn = season.season_number;
    if (typeof sn !== "number") continue;
    const seasonPoster = tmdbImage(season.poster_path ?? summaryPosters.get(sn), POSTER_SIZE);
    for (const ep of season.episodes ?? []) {
      const en = ep.episode_number;
      if (typeof en !== "number" || en < 1 || seen.has(`${sn}:${en}`)) continue;
      seen.add(`${sn}:${en}`);
      const released = releasedOf(ep.air_date);
      const thumbnail = tmdbImage(ep.still_path, STILL_SIZE) ?? background;
      const overview = ep.overview?.trim();
      const runtime = runtimeOf(ep.runtime);
      const v: MetaVideo = {
        id: episodeId(d.id, imdbId, input.imdbSeasons, sn, en),
        title: ep.name?.trim() || `Episode ${en}`,
        season: sn,
        episode: en,
        available: released !== undefined && Date.parse(released) <= now,
      };
      if (released) v.released = released;
      if (overview) v.overview = overview;
      if (thumbnail) v.thumbnail = thumbnail;
      if (runtime) v.runtime = runtime;
      if (ep.vote_count && ep.vote_average) v.rating = ep.vote_average.toFixed(1);
      if (seasonPoster) v.seasonPoster = seasonPoster;
      videos.push(v);
    }
  }
  return videos.sort(
    (a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0),
  );
}

export function seriesToMeta(
  input: SeriesInput,
  q: MetaQuery,
  opts: { language: string; now: number },
): MetaResult | null {
  const d = input.details;
  const name = titleOf(d, d.name, d.original_name);
  if (!name) return null;
  const imdbId = imdbIdOf(d);
  const base = commonFields(d, opts.language, tvCertifications(d.content_ratings));
  const meta: MetaDetail = { ...base, id: q.id, type: "series", name };
  const releaseInfo = releaseInfoOf(d);
  if (releaseInfo) meta.releaseInfo = releaseInfo;
  const released = releasedOf(d.first_air_date);
  if (released) meta.released = released;
  const runtime = runtimeOf(d.episode_run_time?.[0] ?? d.last_episode_to_air?.runtime);
  if (runtime) meta.runtime = runtime;
  const directors = directorsOf(d.credits);
  const creators = (d.created_by ?? []).map((p) => ({
    ...p,
    job: "Creator",
    department: "Writing",
  }));
  const writers = writersOf({ crew: [...creators, ...(d.credits?.crew ?? [])] });
  if (directors.length > 0) meta.director = directors.map((p) => p.name);
  if (writers.length > 0) meta.writer = writers.map((p) => p.name);
  meta.app_extras = {
    ...base.app_extras,
    ...(directors.length > 0 ? { directors } : {}),
    ...(writers.length > 0 ? { writers } : {}),
  };
  meta.links = metaLinks({
    type: "series",
    name,
    imdbId,
    genres: d.genres,
    ...(base.app_extras?.cast ? { cast: base.app_extras.cast } : {}),
    directors,
    writers,
  });
  meta.videos = seriesVideos(input, imdbId, meta.background, opts.now);
  const ongoing = ONGOING.has(d.status ?? "") || !!d.next_episode_to_air;
  meta.behaviorHints = { hasScheduledVideos: ongoing };
  return { meta, ttlSeconds: seriesTtl(d) };
}
