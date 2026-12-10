/** TMDB response fixtures and a fake TMDB/Cinemeta fetch for the meta tests (no network). */
import { vi } from "vite-plus/test";
import type { TmdbMovie } from "./meta-movie.ts";
import type { TmdbEpisode, TmdbSeason, TmdbTv } from "./meta-series.ts";

export const MOVIE: TmdbMovie = {
  id: 603,
  title: "The Matrix",
  original_title: "The Matrix",
  overview: "A hacker learns the truth.",
  release_date: "1999-03-31",
  runtime: 136,
  status: "Released",
  homepage: "https://www.example.com/matrix",
  poster_path: "/poster.jpg",
  backdrop_path: "/backdrop.jpg",
  original_language: "en",
  genres: [
    { id: 28, name: "Action" },
    { id: 878, name: "Science Fiction" },
  ],
  production_countries: [{ iso_3166_1: "US", name: "United States of America" }],
  spoken_languages: [{ english_name: "English", name: "English" }],
  images: {
    backdrops: [
      { file_path: "/bd-en.jpg", iso_639_1: "en" },
      { file_path: "/bd-textless.jpg", iso_639_1: null },
    ],
    logos: [
      { file_path: "/logo-en.png", iso_639_1: "en" },
      { file_path: "/logo-de.png", iso_639_1: "de" },
    ],
  },
  videos: {
    results: [
      { key: "teaser1", name: "Teaser", site: "YouTube", type: "Teaser", iso_639_1: "en" },
      { key: "vimeo1", name: "Trailer", site: "Vimeo", type: "Trailer", iso_639_1: "en" },
      { key: "yt-en", name: "Official Trailer", site: "YouTube", type: "Trailer", iso_639_1: "en" },
    ],
  },
  credits: {
    cast: [
      { id: 2, name: "Laurence Fishburne", character: "Morpheus", order: 1 },
      { id: 1, name: "Keanu Reeves", character: "Neo", profile_path: "/keanu.jpg", order: 0 },
      { id: 3, name: "Carrie-Anne Moss", character: "Trinity", order: 2 },
    ],
    crew: [
      { id: 9, name: "Lana Wachowski", job: "Director", department: "Directing" },
      { id: 9, name: "Lana Wachowski", job: "Writer", department: "Writing" },
      { id: 11, name: "Some Editor", job: "Editor", department: "Editing" },
    ],
  },
  release_dates: {
    results: [
      {
        iso_3166_1: "US",
        release_dates: [
          { certification: "R", type: 3, release_date: "1999-03-31T00:00:00.000Z" },
          { certification: "NR", type: 3, release_date: "2021-12-01T00:00:00.000Z" },
        ],
      },
      {
        iso_3166_1: "DE",
        release_dates: [{ certification: "16", type: 3, release_date: "1999-06-17" }],
      },
    ],
  },
  external_ids: { imdb_id: "tt0133093" },
};

/** TmdbEpisode plus the bulk TMDB sends per episode that the meta does not use */
type FullEpisode = TmdbEpisode & { crew: object[]; guest_stars: object[] };

function episode(season: number, ep: number, airDate: string | null): FullEpisode {
  return {
    season_number: season,
    episode_number: ep,
    name: `S${season}E${ep} title`,
    overview: `What happens in ${season}x${ep}. `.repeat(6),
    air_date: airDate,
    runtime: 45,
    still_path: `/still-${season}-${ep}.jpg`,
    vote_average: 8.1234,
    vote_count: 12,
    crew: Array.from({ length: 6 }, (_, i) => ({ id: i, name: `Crew ${i}`, job: "Writer" })),
    guest_stars: Array.from({ length: 8 }, (_, i) => ({
      id: 100 + i,
      name: `Guest ${i}`,
      character: `Role ${i}`,
      profile_path: `/guest-${i}.jpg`,
    })),
  };
}

/** A series with `seasons` seasons (plus specials) of `perSeason` episodes, one per week. */
export function series(seasons: number, perSeason: number, over: Partial<TmdbTv> = {}) {
  const tv: TmdbTv = {
    id: 1396,
    name: "Long Show",
    original_name: "Long Show",
    overview: "A long-running show.",
    first_air_date: "2001-01-07",
    last_air_date: "2020-12-27",
    status: "Ended",
    episode_run_time: [45],
    poster_path: "/tv-poster.jpg",
    backdrop_path: "/tv-backdrop.jpg",
    original_language: "en",
    genres: [
      { id: 18, name: "Drama" },
      { id: 80, name: "Crime" },
    ],
    created_by: [{ id: 66633, name: "Vince Gilligan", profile_path: "/vince.jpg" }],
    credits: { cast: [{ id: 17419, name: "Bryan Cranston", character: "Walter White" }] },
    content_ratings: {
      results: [
        { iso_3166_1: "US", rating: "TV-MA" },
        { iso_3166_1: "DE", rating: "16" },
      ],
    },
    external_ids: { imdb_id: "tt0903747", tvdb_id: 81189 },
    seasons: [0, ...Array.from({ length: seasons }, (_, i) => i + 1)].map((n) => ({
      season_number: n,
      episode_count: n === 0 ? 2 : perSeason,
      poster_path: `/season-${n}.jpg`,
    })),
    ...over,
  };
  const start = Date.parse("2001-01-07T00:00:00Z");
  const seasonData = (n: number): TmdbSeason => ({
    season_number: n,
    poster_path: `/season-${n}.jpg`,
    episodes: Array.from({ length: n === 0 ? 2 : perSeason }, (_, i) => {
      const week = Math.max(0, n - 1) * perSeason + i;
      return episode(n, i + 1, new Date(start + week * 7 * 86_400_000).toISOString().slice(0, 10));
    }),
  });
  return { tv, seasonData };
}

/** A Cinemeta video (what the meta builder reads of one). */
export interface CinemetaVideo {
  season: number;
  episode: number;
  released?: string;
}

/** Cinemeta's list for a show IMDb cuts exactly like TMDB (`seasons`: default all of them). */
export function imdbMirror(
  show: { tv: TmdbTv; seasonData: (n: number) => TmdbSeason },
  seasons?: readonly number[],
): CinemetaVideo[] {
  const numbers = seasons ?? (show.tv.seasons ?? []).map((s) => s.season_number ?? -1);
  return numbers.flatMap((n) =>
    (show.seasonData(n).episodes ?? []).map((e) => ({
      season: n,
      episode: e.episode_number ?? 0,
      ...(e.air_date ? { released: `${e.air_date}T05:00:00.000Z` } : {}),
    })),
  );
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export interface FakeTmdb {
  movies?: Record<number, TmdbMovie>;
  tv?: Record<number, { tv: TmdbTv; seasonData: (n: number) => TmdbSeason }>;
  /** /find answers by external id */
  find?: Record<string, { movie_results?: { id: number }[]; tv_results?: { id: number }[] }>;
  /** Cinemeta series videos by IMDb id; absent → 404, "fail" → network error */
  cinemeta?: Record<string, CinemetaVideo[] | "fail">;
}

/** A fetch that answers TMDB and Cinemeta from fixtures and records every URL. */
export function fakeTmdbFetch(data: FakeTmdb) {
  const calls: URL[] = [];
  const f = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : "");
    calls.push(url);
    if (url.hostname === "v3-cinemeta.strem.io") {
      const imdb = /\/meta\/series\/(tt\d+)\.json$/.exec(url.pathname)?.[1] ?? "";
      const videos = data.cinemeta?.[imdb];
      if (videos === "fail") throw new TypeError("network down");
      return videos ? json({ meta: { videos } }) : json({}, 404);
    }
    const path = url.pathname.replace(/^\/3/, "");
    const find = /^\/find\/(.+)$/.exec(path);
    if (find) return json(data.find?.[decodeURIComponent(find[1] ?? "")] ?? {});
    const movie = /^\/movie\/(\d+)$/.exec(path);
    if (movie) {
      const d = data.movies?.[Number(movie[1])];
      return d ? json(d) : json({ status_code: 34 }, 404);
    }
    const tv = /^\/tv\/(\d+)$/.exec(path);
    const show = tv ? data.tv?.[Number(tv[1])] : undefined;
    if (!show) return json({ status_code: 34 }, 404);
    const appends = (url.searchParams.get("append_to_response") ?? "").split(",");
    const seasons = appends.filter((a) => a.startsWith("season/"));
    if (seasons.length === 0) return json(show.tv);
    const out: Record<string, unknown> = { ...show.tv };
    for (const s of seasons) out[s] = show.seasonData(Number(s.slice(7)));
    return json(out);
  });
  return { fetch: f, calls };
}
