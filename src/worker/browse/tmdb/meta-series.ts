/**
 * Series meta: /tv/{id} with credits, videos, images, content ratings, external ids and
 * translations appended, then every season (specials = season 0) in parallel calls of up to 20
 * `season/N` appends (TMDB's append limit), split by episode count so a long show's seasons
 * arrive in a few equal parts instead of one large, slow response.
 *
 * The page keeps TMDB's seasons and episodes; each episode's stream id is IMDb's S/E for it
 * ("tt…:S:E", so other stream addons keep working), mapped through Cinemeta's episode list
 * (episode-map.ts), else "tmdb:<id>:S:E", which our stream route resolves.
 */
import type { MetaDetail, MetaQuery, MetaResult, MetaVideo } from "../types.ts";
import { tmdbImage, type TmdbApi } from "./api.ts";
import { dayOf, episodeIds, type EpisodeRef } from "./episode-map.ts";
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
/** season calls a long show is split into (connections: 6 per invocation, one is Cinemeta's) */
export const PARALLEL_SEASON_CALLS = 4;
/** episodes one season call should carry at most before the show is split further */
export const EPISODES_PER_CALL = 120;
/** an ended series */
export const SERIES_TTL_S = 3 * 86_400;
/** a series still airing: new episodes, dates and stills arrive */
export const SERIES_AIRING_TTL_S = 12 * 3600;
/** built without IMDb's episode list (Cinemeta failed): rebuild soon with it */
export const SERIES_UNMAPPED_TTL_S = 3600;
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

/**
 * The season numbers TMDB lists, split into calls: at most SEASONS_PER_CALL seasons each, and a
 * long show (by episode count) spread over up to PARALLEL_SEASON_CALLS calls of about equal
 * episode counts, in season order.
 */
export function seasonChunks(d: TmdbTv): number[][] {
  const counts = new Map<number, number>();
  for (const s of d.seasons ?? []) {
    if (typeof s.season_number === "number" && s.season_number >= 0) {
      counts.set(s.season_number, Math.max(1, s.episode_count ?? 1));
    }
  }
  const numbers = [...counts.keys()].toSorted((a, b) => a - b);
  const total = numbers.reduce((sum, n) => sum + (counts.get(n) ?? 1), 0);
  const calls = Math.min(
    MAX_SEASON_CALLS,
    Math.max(
      Math.ceil(numbers.length / SEASONS_PER_CALL),
      Math.min(PARALLEL_SEASON_CALLS, numbers.length, Math.ceil(total / EPISODES_PER_CALL)),
    ),
  );
  const target = total / Math.max(1, calls);
  const chunks: number[][] = [];
  let current: number[] = [];
  let size = 0;
  for (const n of numbers) {
    const count = counts.get(n) ?? 1;
    const full = current.length >= SEASONS_PER_CALL || (size > 0 && size + count / 2 > target);
    if (full && chunks.length < MAX_SEASON_CALLS - 1) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    if (current.length >= SEASONS_PER_CALL) break; // past MAX_SEASON_CALLS × 20 seasons
    current.push(n);
    size += count;
  }
  if (current.length > 0) chunks.push(current);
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

export function seriesTtl(d: TmdbTv, mapped = true): number {
  if (!mapped) return SERIES_UNMAPPED_TTL_S;
  return ONGOING.has(d.status ?? "") || d.next_episode_to_air ? SERIES_AIRING_TTL_S : SERIES_TTL_S;
}

function releaseInfoOf(d: TmdbTv): string | undefined {
  const first = yearOf(d.first_air_date);
  if (!first) return undefined;
  if (ONGOING.has(d.status ?? "") || !d.last_air_date) return `${first}–`;
  const last = yearOf(d.last_air_date);
  return !last || last === first ? first : `${first}–${last}`;
}

export interface SeriesInput {
  details: TmdbTv;
  seasons: readonly TmdbSeason[];
  /** IMDb's (Cinemeta's) episodes; null: unknown (Cinemeta could not be asked) */
  imdbEpisodes: readonly EpisodeRef[] | null;
}

function tmdbEpisodeRefs(seasons: readonly TmdbSeason[]): EpisodeRef[] {
  const out: EpisodeRef[] = [];
  for (const s of seasons) {
    if (typeof s.season_number !== "number") continue;
    for (const ep of s.episodes ?? []) {
      if (typeof ep.episode_number === "number" && ep.episode_number >= 1) {
        out.push({ season: s.season_number, episode: ep.episode_number, day: dayOf(ep.air_date) });
      }
    }
  }
  return out;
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
  const idOf = episodeIds({
    tmdbId: d.id,
    imdbId,
    tmdb: tmdbEpisodeRefs(input.seasons),
    imdb: input.imdbEpisodes,
  });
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
      const id = idOf(sn, en);
      if (!id) continue;
      const released = releasedOf(ep.air_date);
      const thumbnail = tmdbImage(ep.still_path, STILL_SIZE) ?? background;
      const overview = ep.overview?.trim();
      const runtime = runtimeOf(ep.runtime);
      const v: MetaVideo = {
        id,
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
  return { meta, ttlSeconds: seriesTtl(d, !imdbId || input.imdbEpisodes !== null) };
}
