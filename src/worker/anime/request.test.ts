import { describe, expect, it, vi } from "vite-plus/test";
import type { MediaMeta, MediaRequest } from "../core/types.ts";
import { parseMediaRequest } from "../meta/request.ts";
import type { AnimeIdIndex, AnimeIds } from "./ids.ts";
import { resolveKitsuRequest } from "./request.ts";

const base: AnimeIds = {
  kitsuId: 7442,
  anidbId: 3,
  malId: 1225,
  anilistId: 1225,
  tvdbId: 70973,
  tvdbSeason: 1,
  episodeOffset: 0,
  imdbId: "tt2560140",
  tmdbMovieId: null,
  tmdbShowId: 1429,
};

const kitsuReq = (episode: number | null): MediaRequest => ({
  type: episode === null ? "movie" : "series",
  rawId: episode === null ? "kitsu:7442" : `kitsu:7442:${episode}`,
  imdbId: null,
  tmdbId: null,
  tvdbId: null,
  kitsuId: 7442,
  season: null,
  episode,
});

function deps(ids: Partial<AnimeIds> | null, counts?: Record<number, number>) {
  const found = async () => (ids ? { ...base, ...ids, kitsuId: null } : null);
  const byKitsu = vi.fn(async () => (ids ? { ...base, ...ids } : null));
  const byMal = vi.fn(found);
  const resolver: AnimeIdIndex = {
    byKitsu,
    byTvdb: vi.fn(async () => []),
    byMal,
    byAnilist: vi.fn(found),
    warm: vi.fn(async () => "fresh" as const),
  };
  const resolve = vi.fn(async (): Promise<MediaMeta> => ({
    type: "series",
    imdbId: "tt2560140",
    tmdbId: 1429,
    title: "Attack on Titan",
    aliases: [],
    year: 2013,
    seasonEpisodeCounts: counts,
  }));
  return { ids: resolver, meta: { resolve }, resolve, byKitsu, byMal };
}

describe("resolveKitsuRequest", () => {
  it("maps a first-season episode without a metadata lookup", async () => {
    const d = deps({});
    expect(await resolveKitsuRequest(kitsuReq(5), d)).toEqual({
      type: "series",
      rawId: "kitsu:7442:5",
      imdbId: "tt2560140",
      tmdbId: 1429,
      tvdbId: 70973,
      kitsuId: 7442,
      season: 1,
      episode: 5,
      anime: { anilistId: 1225, malId: 1225, anidbId: 3, absoluteEpisode: 5 },
    });
    expect(d.resolve).not.toHaveBeenCalled();
  });

  it("uses the season counts for later seasons and absolute shows", async () => {
    const counts = { 1: 25, 2: 12, 3: 22 };
    const later = deps({ tvdbSeason: 3, episodeOffset: 10 }, counts);
    expect(await resolveKitsuRequest(kitsuReq(2), later)).toMatchObject({
      season: 3,
      episode: 12,
      anime: { absoluteEpisode: 49 },
    });
    expect(later.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ tvdbId: 70973, season: 3 }),
    );
    const absolute = deps({ tvdbSeason: -1 }, counts);
    expect(await resolveKitsuRequest(kitsuReq(30), absolute)).toMatchObject({
      season: 2,
      episode: 5,
      anime: { absoluteEpisode: 30 },
    });
  });

  it("maps episode-less ids to movies and refuses what it can't map", async () => {
    expect(
      await resolveKitsuRequest(kitsuReq(null), deps({ tmdbMovieId: 9, tvdbSeason: 0 })),
    ).toMatchObject({ type: "movie", imdbId: "tt2560140", tmdbId: 9, tvdbId: null, season: null });
    expect(
      await resolveKitsuRequest(kitsuReq(null), deps({ imdbId: null, tmdbMovieId: null })),
    ).toBeNull();
    expect(await resolveKitsuRequest(kitsuReq(1), deps(null))).toBeNull();
    expect(
      await resolveKitsuRequest(
        kitsuReq(1),
        deps({ tvdbId: null, imdbId: null, tmdbShowId: null }),
      ),
    ).toBeNull();
  });

  it("maps mal: and anilist: requests through the index like kitsu ones", async () => {
    const d = deps({ tvdbSeason: 3, episodeOffset: 10 }, { 1: 25, 2: 12, 3: 22 });
    const mal = parseMediaRequest("series", "mal:1225:2") as MediaRequest;
    expect(await resolveKitsuRequest(mal, d)).toEqual({
      type: "series",
      rawId: "mal:1225:2",
      imdbId: "tt2560140",
      tmdbId: 1429,
      tvdbId: 70973,
      kitsuId: null,
      season: 3,
      episode: 12,
      anime: { anilistId: 1225, malId: 1225, anidbId: 3, absoluteEpisode: 49 },
    });
    expect(d.byMal).toHaveBeenCalledWith(1225, expect.anything());
    expect(d.byKitsu).not.toHaveBeenCalled();
    const movie = parseMediaRequest("movie", "anilist:99") as MediaRequest;
    expect(await resolveKitsuRequest(movie, deps({ tmdbMovieId: 5 }))).toMatchObject({
      type: "movie",
      imdbId: "tt2560140",
      tmdbId: 5,
      kitsuId: null,
    });
    expect(await resolveKitsuRequest(movie, deps(null))).toBeNull();
  });

  it("leaves other requests alone", async () => {
    const req = { ...kitsuReq(1), kitsuId: null, imdbId: "tt1" };
    expect(await resolveKitsuRequest(req, deps({}))).toBe(req);
  });
});
