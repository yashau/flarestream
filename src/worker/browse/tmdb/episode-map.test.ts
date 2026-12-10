import { describe, expect, it } from "vite-plus/test";
import { BROWSE_DEFAULTS } from "@shared/browse.ts";
import { parseMediaRequest } from "../../meta/request.ts";
import { MemoryKv, T0 } from "../../routes/test-fakes.ts";
import type { BrowseCtx, MetaVideo } from "../types.ts";
import {
  dayOf,
  episodeKey,
  mapEpisodes,
  MAX_UNMAPPED_SPECIALS,
  type EpisodeRef,
} from "./episode-map.ts";
import { tmdbMetaBuilder } from "./meta.ts";
import { seasonChunks, type TmdbSeason, type TmdbTv } from "./meta-series.ts";
import {
  imdbGameOfThrones,
  imdbOnePiece,
  tmdbGameOfThrones,
  tmdbOnePiece,
} from "./real-layouts.ts";
import { fakeTmdbFetch, type CinemetaVideo } from "./test-fixtures.ts";

const isoDay = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);

/** A TMDB show (details + seasons) with exactly these episodes. */
function showOf(id: number, imdbId: string, eps: readonly EpisodeRef[]) {
  const bySeason = new Map<number, EpisodeRef[]>();
  for (const e of eps) bySeason.set(e.season, [...(bySeason.get(e.season) ?? []), e]);
  const tv: TmdbTv = {
    id,
    name: "Show",
    status: "Returning Series",
    first_air_date: "1999-10-20",
    external_ids: { imdb_id: imdbId },
    seasons: [...bySeason].map(([n, list]) => ({ season_number: n, episode_count: list.length })),
  };
  const seasonData = (n: number): TmdbSeason => ({
    season_number: n,
    episodes: (bySeason.get(n) ?? []).map((e) => ({
      season_number: n,
      episode_number: e.episode,
      air_date: e.day === null ? null : isoDay(e.day),
      name: `E${e.episode}`,
    })),
  });
  return { tv, seasonData };
}

const cinemetaOf = (eps: readonly EpisodeRef[]): CinemetaVideo[] =>
  eps.map((e) => ({
    season: e.season,
    episode: e.episode,
    ...(e.day === null ? {} : { released: `${isoDay(e.day)}T14:15:00.000Z` }),
  }));

async function buildVideos(
  id: number,
  imdbId: string,
  tmdb: readonly EpisodeRef[],
  imdb: readonly EpisodeRef[] | "fail",
): Promise<{ videos: MetaVideo[]; seasonCalls: string[][] }> {
  const show = showOf(id, imdbId, tmdb);
  const { fetch, calls } = fakeTmdbFetch({
    tv: { [id]: show },
    cinemeta: { [imdbId]: imdb === "fail" ? "fail" : cinemetaOf(imdb) },
  });
  const ctx: BrowseCtx = {
    keys: { tmdb: "v3-test-key" },
    settings: { ...BROWSE_DEFAULTS },
    kv: new MemoryKv() as unknown as KVNamespace,
    edge: null,
    origin: "https://stream.example.com",
    manifestUrl: "https://stream.example.com/u/tok/manifest.json",
    fetch,
    signal: new AbortController().signal,
    now: T0,
    background: () => {},
  };
  const res = await tmdbMetaBuilder.build({ type: "series", id: `tmdb:${id}` }, ctx);
  const seasonCalls = calls
    .filter((u) => u.searchParams.get("append_to_response")?.startsWith("season/"))
    .map((u) => u.searchParams.get("append_to_response")?.split(",") ?? []);
  return { videos: res?.meta.videos ?? [], seasonCalls };
}

describe("episode mapping: One Piece (TMDB arcs vs IMDb years)", () => {
  const tmdb = tmdbOnePiece();
  const imdb = imdbOnePiece();
  const imdbRegular = imdb.filter((e) => e.season > 0);

  it("maps every broadcast TMDB episode to the IMDb episode of the same broadcast", () => {
    const map = mapEpisodes(tmdb, imdb);
    for (const t of tmdb.filter((e) => e.season > 0 && e.episode <= imdbRegular.length)) {
      const want = imdbRegular[t.episode - 1];
      expect(map.get(episodeKey(t.season, t.episode)), `TMDB ${t.season}x${t.episode}`).toEqual({
        season: want?.season,
        episode: want?.episode,
      });
    }
    // not on IMDb yet
    expect(map.get(episodeKey(23, 1180))).toBeUndefined();
    // specials: TMDB's 39 are IMDb's first 39
    for (let n = 1; n <= 39; n++)
      expect(map.get(episodeKey(0, n))).toEqual({ season: 0, episode: n });
  });

  it("emits IMDb's S/E under the tt id, never an absolute number, and tmdb: for the rest", async () => {
    const { videos, seasonCalls } = await buildVideos(37854, "tt0388629", tmdb, imdb);
    expect(videos).toHaveLength(1219);
    const byId = new Map(videos.map((v) => [`${v.season}:${v.episode}`, v.id]));
    expect(byId.get("1:8")).toBe("tt0388629:1:8");
    expect(byId.get("1:9")).toBe("tt0388629:2:1");
    expect(byId.get("21:892")).toBe(
      `tt0388629:${imdbRegular[891]?.season}:${imdbRegular[891]?.episode}`,
    );
    expect(byId.get("23:1179")).toBe("tt0388629:23:25");
    expect(byId.get("23:1180")).toBe("tmdb:37854:23:1180");
    const onImdb = new Set(imdb.map((e) => `tt0388629:${e.season}:${e.episode}`));
    const ttIds = videos.map((v) => v.id).filter((id) => id.startsWith("tt"));
    expect(ttIds).toHaveLength(1179 + 39);
    for (const id of ttIds) expect(onImdb.has(id), id).toBe(true);
    expect(new Set(videos.map((v) => v.id)).size).toBe(videos.length);
    for (const v of videos) expect(parseMediaRequest("series", v.id), v.id).not.toBeNull();
    // 24 seasons, 1219 episodes: four parallel calls of at most 20 seasons
    expect(seasonCalls).toHaveLength(4);
    expect(seasonCalls.flat()).toHaveLength(24);
    for (const call of seasonCalls) expect(call.length).toBeLessThanOrEqual(20);
  });

  it("never puts an absolute number under the tt id when Cinemeta cannot be asked", async () => {
    const { videos } = await buildVideos(37854, "tt0388629", tmdb, "fail");
    expect(videos.filter((v) => (v.season ?? 0) > 0).every((v) => v.id.startsWith("tmdb:"))).toBe(
      true,
    );
  });
});

describe("episode mapping: Game of Thrones (same seasons, 300 TMDB specials)", () => {
  const tmdb = tmdbGameOfThrones();
  const imdb = imdbGameOfThrones();

  it("keeps seasons that match one to one and only the specials IMDb lists", async () => {
    const { videos } = await buildVideos(1399, "tt0944947", tmdb, imdb);
    expect(videos).toHaveLength(128);
    const specials = videos.filter((v) => v.season === 0).map((v) => v.id);
    expect(new Set(specials)).toEqual(
      new Set(imdb.filter((e) => e.season === 0).map((e) => `tt0944947:0:${e.episode}`)),
    );
    const regular = videos.filter((v) => (v.season ?? 0) > 0);
    for (const v of regular) expect(v.id).toBe(`tt0944947:${v.season}:${v.episode}`);
  });

  it("caps specials when IMDb's list is unknown", async () => {
    const { videos } = await buildVideos(1399, "tt0944947", tmdb, "fail");
    expect(videos.filter((v) => v.season === 0)).toHaveLength(MAX_UNMAPPED_SPECIALS);
    expect(videos.find((v) => v.season === 8 && v.episode === 6)?.id).toBe("tt0944947:8:6");
  });

  it("splits a long specials season into its own call", () => {
    const show = showOf(1399, "tt0944947", tmdb);
    const chunks = seasonChunks(show.tv);
    expect(chunks.flat()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(chunks[0]).toEqual([0]);
  });
});

describe("episode mapping rules", () => {
  const ep = (season: number, episode: number, day: string | null): EpisodeRef => ({
    season,
    episode,
    day: dayOf(day),
  });

  it("does not trust equal numbering when the air dates disagree", () => {
    // TMDB's season 2 is IMDb's season 2 shifted by one episode
    const tmdb = [ep(2, 1, "2020-01-08"), ep(2, 2, "2020-01-15"), ep(2, 3, "2020-01-22")];
    const imdb = [
      ep(1, 9, "2020-01-08"),
      ep(2, 1, "2020-01-15"),
      ep(2, 2, "2020-01-22"),
      ep(2, 3, "2020-01-29"),
    ];
    const map = mapEpisodes(tmdb, imdb);
    expect(map.get("2:1")).toEqual({ season: 1, episode: 9 });
    expect(map.get("2:3")).toEqual({ season: 2, episode: 2 });
  });

  it("fills an undated run between two dated pairs in order when the lengths agree", () => {
    const tmdb = [ep(1, 1, "2020-01-01"), ep(1, 2, null), ep(1, 3, null), ep(1, 4, "2020-01-22")];
    const imdb = [
      ep(1, 1, "2020-01-01"),
      ep(2, 1, "2020-01-08"),
      ep(2, 2, null),
      ep(2, 3, "2020-01-22"),
    ];
    const map = mapEpisodes(tmdb, imdb);
    expect([...map.values()]).toEqual([
      { season: 1, episode: 1 },
      { season: 2, episode: 1 },
      { season: 2, episode: 2 },
      { season: 2, episode: 3 },
    ]);
  });

  it("reads TMDB days and Cinemeta timestamps as UTC days", () => {
    expect(dayOf("2011-04-17")).toBe(dayOf("2011-04-17T23:59:00.000Z"));
    expect(dayOf("soon")).toBeNull();
    expect(dayOf(null)).toBeNull();
  });
});
