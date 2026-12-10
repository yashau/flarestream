import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ANIME_IDS_URL } from "../../anime/ids.ts";
import { airedFromTmdb } from "./aired.ts";
import { entry, fakeCtx, json429, mappings, NOW, seedIndex, type Route } from "./fake.ts";
import { malCertification } from "./mal.ts";
import { ageRatingOf, animeMeta, META_EPISODES_MS, META_SOFT_MS, PARTIAL_META_S } from "./meta.ts";
import { resetAnimeStore } from "./store.ts";

/** Kitsu's entry 7442 (MyAnimeList 1225): airing since 2026-10-01, 12 episodes planned. */
const detail = (over: Record<string, unknown> = {}) => ({
  data: {
    id: "7442",
    attributes: {
      canonicalTitle: "Romaji Title",
      titles: { en: "English Title", en_jp: "Romaji Title" },
      synopsis: "A story.",
      subtype: "TV",
      status: "current",
      startDate: "2026-10-01",
      episodeCount: 12,
      episodeLength: 24,
      posterImage: { large: "https://img.example/poster.jpg" },
      coverImage: { large: "https://img.example/cover.jpg" },
      youtubeVideoId: "yt123",
      ageRating: "PG",
      ageRatingGuide: "Teens 13 or older",
      nextRelease: "2026-12-11T09:30:00.000Z",
      ...over,
    },
  },
  included: [
    { type: "categories", attributes: { title: "Elf" } },
    { type: "categories", attributes: { title: "Science Fiction" } },
    { type: "categories", attributes: { title: "Action" } },
    { type: "mappings", attributes: { externalSite: "myanimelist/anime", externalId: "1225" } },
  ],
});

/** Kitsu lists all 12 planned episodes; only the first three carry dates (weekly). */
const KITSU_EPISODES = {
  data: Array.from({ length: 12 }, (_, i) => ({
    attributes: {
      number: i + 1,
      canonicalTitle: `Title ${i + 1}`,
      airdate: i < 3 ? `2026-10-${String(1 + 7 * i).padStart(2, "0")}` : null,
    },
  })),
  meta: { count: 12 },
};

const CASTINGS = {
  data: [
    { relationships: { character: { data: { id: "1" } }, person: { data: { id: "10" } } } },
    { relationships: { character: { data: { id: "2" } }, person: { data: null } } },
    { relationships: { character: { data: { id: "1" } }, person: { data: { id: "11" } } } },
  ],
  included: [
    {
      id: "1",
      type: "characters",
      attributes: { canonicalName: "Eren Yeager", image: { large: "https://img.example/e.jpg" } },
    },
    { id: "2", type: "characters", attributes: { canonicalName: "Kick Side", image: null } },
    { id: "10", type: "people", attributes: { name: "Yuuki Kaji" } },
    { id: "11", type: "people", attributes: { name: "Someone Else" } },
  ],
};

const MAL_DETAIL = {
  id: 1225,
  title: "Romaji Title",
  alternative_titles: { en: "MAL English Title" },
  num_episodes: 12,
  status: "currently_airing",
  rating: "r",
  genres: [{ name: "Action" }, { name: "Suspense" }],
};

/** Kitsu's own mappings of 7442 (what the id index looks a kitsu: id up by). */
const KITSU_OWN_MAPPINGS = {
  data: [{ attributes: { externalSite: "myanimelist/anime", externalId: "1225" } }],
};

const path = (u: URL) => `${u.host}${u.pathname}`;
const retired = (u: URL) => u.host === "graphql.anilist.co" || u.host === "api.jikan.moe";

function route(over: Route = () => undefined): Route {
  return (u, body) => {
    if (retired(u)) throw new Error(`asked a retired service: ${u.host}`);
    const hit = over(u, body);
    if (hit !== undefined) return hit;
    switch (path(u)) {
      case "kitsu.io/api/edge/anime/7442":
        return detail();
      case "kitsu.io/api/edge/anime/7442/episodes":
        return KITSU_EPISODES;
      case "kitsu.io/api/edge/anime/7442/mappings":
        return KITSU_OWN_MAPPINGS;
      case "kitsu.io/api/edge/castings":
        return CASTINGS;
      case "kitsu.io/api/edge/mappings":
        return u.searchParams.get("filter[externalSite]") === "anilist/anime"
          ? mappings([[50, 7442]], "anilist/anime")
          : mappings([[1225, 7442]]);
      case "api.myanimelist.net/v2/anime/1225":
        return MAL_DETAIL;
    }
    return undefined;
  };
}

/**
 * One Piece (kitsu:12) as Kitsu and TMDB answer it: Kitsu dates only its first episodes and
 * lists placeholders up to 1410; TMDB knows it under TVDB 81797 (TMDB 37854), 1155 aired.
 */
const onePiece: Route = (u) => {
  switch (path(u)) {
    case "kitsu.io/api/edge/anime/12":
      return {
        data: {
          id: "12",
          attributes: {
            canonicalTitle: "One Piece",
            titles: { en: "One Piece", en_jp: "One Piece", ja_jp: "ワンピース" },
            subtype: "TV",
            status: "current",
            startDate: "1999-10-20",
            episodeCount: null,
            nextRelease: "2026-12-13T00:15:00.000+09:00",
          },
        },
        included: [
          {
            type: "mappings",
            attributes: { externalSite: "myanimelist/anime", externalId: "21" },
          },
        ],
      };
    case "kitsu.io/api/edge/anime/12/mappings":
      return {
        data: [{ attributes: { externalSite: "myanimelist/anime", externalId: "21" } }],
      };
    case "kitsu.io/api/edge/anime/12/episodes": {
      // 1410 rows: dated at the start, undated placeholders at the end
      const offset = Number(u.searchParams.get("page[offset]"));
      const data = Array.from({ length: 20 }, (_, i) => ({
        attributes: {
          number: offset + i + 1,
          canonicalTitle: `Title ${offset + i + 1}`,
          airdate: offset === 0 ? "1999-10-20" : null,
        },
      }));
      return { data, meta: { count: 1410 } };
    }
    case "kitsu.io/api/edge/castings":
      return { data: [] };
    case "api.themoviedb.org/3/find/81797":
      return u.searchParams.get("external_source") === "tvdb_id"
        ? { tv_results: [{ id: 37854 }] }
        : undefined;
    case "api.themoviedb.org/3/tv/37854":
      return {
        seasons: [
          { season_number: 0, episode_count: 50 },
          { season_number: 1, episode_count: 1088 },
          { season_number: 2, episode_count: 80 },
        ],
        last_episode_to_air: { season_number: 2, episode_number: 67 },
      };
  }
  return undefined;
};

/** The dataset's real One Piece entry (anidb 69): TVDB id, season -1, no offset, no TMDB id. */
const ONE_PIECE_ENTRY = entry({
  anidb: 69,
  tvdb: 81797,
  season: -1,
  offset: 0,
  mal: [21],
  anilist: [21],
});

const MAL_KEY = { mal: "client-123" };

beforeEach(() => resetAnimeStore());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("anime meta", () => {
  it("builds a kitsu: series from Kitsu and MyAnimeList, aired episodes only", async () => {
    const f = fakeCtx(route(), { keys: MAL_KEY });
    const res = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    const meta = res?.meta;
    expect(meta).toMatchObject({
      id: "kitsu:7442",
      type: "series",
      name: "MAL English Title",
      poster: "https://img.example/poster.jpg",
      background: "https://img.example/cover.jpg",
      description: "A story.",
      releaseInfo: "2026–",
      runtime: "24 min",
      status: "Continuing",
      genres: ["Action", "Suspense"],
      ageRating: "R",
      trailers: [{ source: "yt123", type: "Trailer" }],
      cast: ["Yuuki Kaji", "Kick Side"],
      app_extras: {
        certification: "R",
        cast: [
          { name: "Yuuki Kaji", character: "Eren Yeager", photo: "https://img.example/e.jpg" },
          { name: "Kick Side", character: "Kick Side" },
        ],
      },
      behaviorHints: { hasScheduledVideos: true },
    });
    expect(meta?.links?.map((l) => l.name)).toEqual(["MyAnimeList", "Kitsu"]);
    // episode 3 aired 2026-10-15, a week each since: 11 by now, 12 announced; never past 12
    const videos = meta?.videos ?? [];
    expect(videos.map((v) => v.episode)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(videos[11]).toMatchObject({
      id: "kitsu:7442:12",
      available: false,
      released: "2026-12-11T09:30:00.000Z",
    });
    expect(res?.ttlSeconds).toBe(12 * 3600);
    // measured: a cold meta costs 5 remote calls, all at once (the index asks Kitsu's mappings)
    expect(f.calls.map((c) => path(c.url)).sort()).toEqual([
      "api.myanimelist.net/v2/anime/1225",
      "kitsu.io/api/edge/anime/7442",
      "kitsu.io/api/edge/anime/7442/episodes",
      "kitsu.io/api/edge/anime/7442/mappings",
      "kitsu.io/api/edge/castings",
    ]);
    const mal = f.calls.find((c) => c.url.host === "api.myanimelist.net");
    expect(mal?.headers.get("X-MAL-CLIENT-ID")).toBe("client-123");
    expect(mal?.url.toString()).not.toContain("client-123");
    const kitsuCall = f.calls.find((c) => path(c.url) === "kitsu.io/api/edge/anime/7442")?.url;
    expect(kitsuCall?.searchParams.get("include")).toBe("categories,mappings");
    const cast = f.calls.find((c) => path(c.url) === "kitsu.io/api/edge/castings")?.url;
    expect(cast?.searchParams.get("filter[media_id]")).toBe("7442");
    expect(cast?.searchParams.get("filter[language]")).toBe("Japanese");
  });

  it("takes title, genres and age rating from Kitsu without MAL_CLIENT_ID", async () => {
    const f = fakeCtx(route());
    const meta = (await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx))?.meta;
    expect(meta).toMatchObject({
      name: "English Title",
      genres: ["Sci-Fi", "Action"],
      ageRating: "PG-13",
    });
    expect(f.calls.some((c) => c.url.host === "api.myanimelist.net")).toBe(false);
  });

  it("counts an airing long runner's episodes from TMDB through the id index", async () => {
    const f = fakeCtx(
      route((u) => {
        if (path(u) === "kitsu.io/api/edge/anime/7442")
          return detail({ startDate: "1999-10-20", episodeCount: null, nextRelease: null });
        // Kitsu lists placeholders far ahead
        if (path(u) === "kitsu.io/api/edge/anime/7442/episodes")
          return { data: [], meta: { count: 1410 } };
        if (path(u) === "api.themoviedb.org/3/tv/37854")
          return {
            seasons: [
              { season_number: 0, episode_count: 30 },
              { season_number: 1, episode_count: 1000 },
              { season_number: 2, episode_count: 200 },
            ],
            last_episode_to_air: { season_number: 2, episode_number: 180 },
          };
        return undefined;
      }),
      { keys: { tmdb: "tmdb-key" } },
    );
    await seedIndex(f.kv, [
      entry({ anidb: 69, mal: [1225], tvdb: 81797, season: -1, tmdbShow: 37854 }),
    ]);
    const res = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    const videos = res?.meta.videos ?? [];
    expect(videos).toHaveLength(1180);
    expect(videos.at(-1)?.episode).toBe(1180);
    expect(res?.ttlSeconds).toBe(12 * 3600);
  });

  it("lists only a long runner's dated Kitsu episodes without TMDB", async () => {
    const f = fakeCtx(
      route((u) => {
        if (path(u) === "kitsu.io/api/edge/anime/7442")
          return detail({ startDate: "1999-10-20", episodeCount: null, nextRelease: null });
        if (path(u) !== "kitsu.io/api/edge/anime/7442/episodes") return undefined;
        // pages of 20: the first dated, the newest ones undated placeholders up to 1410
        const offset = Number(u.searchParams.get("page[offset]"));
        const data = Array.from({ length: 20 }, (_, i) => ({
          attributes: { number: offset + i + 1, airdate: offset === 0 ? "1999-10-20" : null },
        }));
        return { data, meta: { count: 1410 } };
      }),
    );
    const res = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    expect(res?.meta.videos?.map((v) => v.episode).at(-1)).toBe(20);
    expect(res?.meta.videos).toHaveLength(20);
  });

  it("counts One Piece (kitsu:12) from TMDB by the TVDB id its real index entry holds", async () => {
    const f = fakeCtx(onePiece, { keys: { tmdb: "tmdb-key" } });
    await seedIndex(f.kv, [ONE_PIECE_ENTRY]);
    const res = await animeMeta.build({ type: "series", id: "kitsu:12" }, f.ctx);
    const videos = res?.meta.videos ?? [];
    // 1155 aired, and 1156 announced for 2026-12-13
    expect(videos).toHaveLength(1156);
    expect(videos.at(-1)).toMatchObject({
      id: "kitsu:12:1156",
      available: false,
      released: "2026-12-12T15:15:00.000Z",
    });
    expect(videos.slice(0, -1).every((v) => !v.released || Date.parse(v.released) <= NOW)).toBe(
      true,
    );
    expect(videos[0]?.title).toBe("Title 1");
    expect(res?.ttlSeconds).toBe(12 * 3600);
  });

  it("builds a missing id index for a kitsu: id too, from the dataset's real raw entry", async () => {
    const f = fakeCtx(
      (u, body) =>
        u.toString() === ANIME_IDS_URL
          ? // verbatim from the dataset
            JSON.parse(
              '{"69":{"tvdb_id":81797,"tvdb_season":-1,"tvdb_epoffset":0,"mal_id":21,"anilist_id":21}}',
            )
          : onePiece(u, body),
      { keys: { tmdb: "tmdb-key" } },
    );
    // no index yet: Kitsu's mappings alone hold no TVDB season, so no TMDB count this time
    const first = await animeMeta.build({ type: "series", id: "kitsu:12" }, f.ctx);
    expect(first?.meta.videos).toHaveLength(21);
    // ...and that build is kept minutes, not the 12 h of a complete airing meta
    expect(first?.ttlSeconds).toBe(PARTIAL_META_S);
    await f.flush();
    expect(f.calls.some((c) => c.url.toString() === ANIME_IDS_URL)).toBe(true);
    const again = await animeMeta.build({ type: "series", id: "kitsu:12" }, f.ctx);
    expect(again?.meta.videos).toHaveLength(1156);
  });

  it("finds a kitsu: id's index entry by its MyAnimeList id when Kitsu's mappings fail", async () => {
    const f = fakeCtx(
      (u, body) =>
        path(u) === "kitsu.io/api/edge/anime/12/mappings"
          ? new Response("{}", { status: 500 })
          : onePiece(u, body),
      { keys: { tmdb: "tmdb-key" } },
    );
    await seedIndex(f.kv, [ONE_PIECE_ENTRY]);
    const res = await animeMeta.build({ type: "series", id: "kitsu:12" }, f.ctx);
    expect(res?.meta.videos).toHaveLength(1156);
    expect(res?.meta.videos?.at(-1)?.id).toBe("kitsu:12:1156");
    expect(res?.ttlSeconds).toBe(12 * 3600);
  });

  it("starts aired counts fresh on every deploy; Kitsu's answers keep their keys", async () => {
    const f = fakeCtx(onePiece, { keys: { tmdb: "tmdb-key" } });
    await seedIndex(f.kv, [ONE_PIECE_ENTRY]);
    const count = (host: string) => f.calls.filter((c) => c.url.host === host).length;
    f.ctx.deployVersion = "version-1";
    await animeMeta.build({ type: "series", id: "kitsu:12" }, f.ctx);
    await animeMeta.build({ type: "series", id: "kitsu:12" }, f.ctx);
    // /find, then /tv: once for version-1
    expect(count("api.themoviedb.org")).toBe(2);
    const kitsu = count("kitsu.io");
    f.ctx.deployVersion = "version-2";
    const res = await animeMeta.build({ type: "series", id: "kitsu:12" }, f.ctx);
    expect(count("api.themoviedb.org")).toBe(4);
    expect(count("kitsu.io")).toBe(kitsu);
    expect(res?.meta.videos).toHaveLength(1156);
  });

  it("waits for Kitsu's episode titles past META_SOFT_MS, and names no year twice", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const late = (v: unknown) => new Promise((r) => setTimeout(() => r(v), META_SOFT_MS + 300));
    const f = fakeCtx(
      route((u) => {
        if (path(u) === "kitsu.io/api/edge/anime/7442")
          return detail({
            titles: { en_jp: "Doraemon (2005)" },
            canonicalTitle: "Doraemon (2005)",
            startDate: "2005-04-15",
            endDate: "2006-01-01",
            status: "finished",
          });
        if (path(u) !== "kitsu.io/api/edge/anime/7442/episodes") return undefined;
        const data = [
          { attributes: { number: 1, canonicalTitle: "Hagane", titles: { en_us: "Fullmetal" } } },
          { attributes: { number: 2, canonicalTitle: "The First Day" } },
        ];
        return late({ data, meta: { count: 2 } });
      }),
    );
    const pending = animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    await vi.advanceTimersByTimeAsync(META_EPISODES_MS);
    const res = await pending;
    expect(res?.meta.name).toBe("Doraemon");
    expect(res?.meta.releaseInfo).toBe("2005–2006");
    expect(res?.meta.videos?.slice(0, 2).map((v) => v.title)).toEqual([
      "Fullmetal",
      "The First Day",
    ]);
  });

  it("keeps an episode list missing a page fresh for minutes only", async () => {
    let pageUp = false;
    const f = fakeCtx(
      route((u) => {
        if (path(u) !== "kitsu.io/api/edge/anime/7442/episodes") return undefined;
        const offset = Number(u.searchParams.get("page[offset]"));
        if (offset > 0 && !pageUp) return new Response("{}", { status: 500 });
        const data = Array.from({ length: 20 }, (_, i) => ({
          attributes: { number: offset + i + 1, canonicalTitle: `Title ${offset + i + 1}` },
        }));
        return { data, meta: { count: 40 } };
      }),
    );
    await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    await f.flush();
    resetAnimeStore();
    pageUp = true;
    f.ctx.now = NOW + (PARTIAL_META_S + 1) * 1000;
    await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    await f.flush();
    const asked = f.calls.filter((c) => path(c.url) === "kitsu.io/api/edge/anime/7442/episodes");
    // the first list (page 2 failed) was refreshed after PARTIAL_META_S: 2 + 2 calls
    expect(asked).toHaveLength(4);
  });

  it("keeps a build made while MyAnimeList failed for minutes only", async () => {
    const f = fakeCtx(
      route((u) => (u.host === "api.myanimelist.net" ? json429() : undefined)),
      { keys: MAL_KEY },
    );
    const res = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    expect(res?.meta.name).toBe("English Title");
    expect(res?.meta.cast).toEqual(["Yuuki Kaji", "Kick Side"]);
    expect(res?.ttlSeconds).toBe(PARTIAL_META_S);
  });

  it("serves a cold meta without its slow parts by META_SOFT_MS, then fills them in", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const slow = (v: unknown) => new Promise((r) => setTimeout(() => r(v), META_SOFT_MS + 200));
    const f = fakeCtx(
      route((u) => (path(u) === "kitsu.io/api/edge/castings" ? slow(CASTINGS) : undefined)),
    );
    const pending = animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    await vi.advanceTimersByTimeAsync(META_SOFT_MS);
    const first = await pending;
    expect(first?.meta.name).toBe("English Title");
    expect(first?.meta.cast).toBeUndefined();
    expect(first?.ttlSeconds).toBe(PARTIAL_META_S);
    await vi.advanceTimersByTimeAsync(300);
    await f.flush();
    const again = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    expect(again?.meta.cast).toEqual(["Yuuki Kaji", "Kick Side"]);
    expect(again?.ttlSeconds).toBe(12 * 3600);
  });

  it("gives a mal: entry Kitsu episode ids and absolute numbers from the id index", async () => {
    const f = fakeCtx(route());
    await seedIndex(f.kv, [
      entry({ anidb: 3, mal: [1225], anilist: [1225], tvdb: 70973, season: -1, offset: 24 }),
    ]);
    const res = await animeMeta.build({ type: "series", id: "mal:1225" }, f.ctx);
    expect(res?.meta.id).toBe("mal:1225");
    expect(res?.meta.videos?.[0]).toMatchObject({ id: "kitsu:7442:1", title: "Title 1 (#25)" });
    const mapCall = f.calls.find((c) => c.url.pathname === "/api/edge/mappings");
    expect(mapCall?.url.searchParams.get("filter[externalSite]")).toBe("myanimelist/anime");
  });

  it("asks Kitsu again for a mal: entry's Kitsu id after a failed lookup", async () => {
    let kitsuUp = false;
    const f = fakeCtx(
      route((u) =>
        u.pathname === "/api/edge/mappings" && !kitsuUp
          ? new Response("{}", { status: 503 })
          : undefined,
      ),
    );
    expect(await animeMeta.build({ type: "series", id: "mal:1225" }, f.ctx)).toBeNull();
    kitsuUp = true;
    resetAnimeStore();
    const up = await animeMeta.build({ type: "series", id: "mal:1225" }, f.ctx);
    expect(up?.meta.videos?.[0]?.id).toBe("kitsu:7442:1");
  });

  it("resolves an anilist: movie through the index and Kitsu, pointing at its IMDb id", async () => {
    const f = fakeCtx(
      route((u) =>
        path(u) === "kitsu.io/api/edge/anime/7442"
          ? detail({ subtype: "movie", status: "finished", ageRating: "G" })
          : undefined,
      ),
    );
    await seedIndex(f.kv, [entry({ anidb: 9, anilist: [50], mal: [1225], imdb: "tt0245429" })]);
    const res = await animeMeta.build({ type: "movie", id: "anilist:50" }, f.ctx);
    expect(res?.meta.behaviorHints).toEqual({ defaultVideoId: "tt0245429" });
    expect(res?.meta.ageRating).toBe("G");
    expect(res?.meta.videos).toBeUndefined();
    expect(res?.ttlSeconds).toBe(3 * 86_400);
    const map = f.calls.find((c) => c.url.pathname === "/api/edge/mappings")?.url;
    expect(map?.searchParams.get("filter[externalSite]")).toBe("anilist/anime");
    expect(f.calls.some((c) => c.url.pathname.includes("/episodes"))).toBe(false);
  });

  it("is null (404, clients fall back) for entries no service knows", async () => {
    const f = fakeCtx((u) => (u.pathname.endsWith("/mappings") ? { data: [] } : undefined));
    expect(await animeMeta.build({ type: "series", id: "anilist:999" }, f.ctx)).toBeNull();
    expect(await animeMeta.build({ type: "series", id: "kitsu:abc" }, f.ctx)).toBeNull();
  });

  it("keeps answering from stored details while Kitsu is rate-limited", async () => {
    let limited = false;
    const f = fakeCtx(route((u) => (limited && u.host === "kitsu.io" ? json429() : undefined)));
    await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    limited = true;
    f.ctx.now = NOW + 2 * 86_400_000;
    const res = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    expect(res?.meta.name).toBe("English Title");
    await f.flush();
    const again = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    expect(again?.meta.name).toBe("English Title");
  });

  it("maps Kitsu's and MyAnimeList's age ratings to US-style certifications", () => {
    const rated = (ageRating: string, ageRatingGuide = "") =>
      ageRatingOf({ attributes: { ageRating, ageRatingGuide } });
    expect(rated("G")).toBe("G");
    expect(rated("PG", "Children")).toBe("PG");
    expect(rated("PG", "Teens 13 or older")).toBe("PG-13");
    expect(rated("R", "Violence, Profanity")).toBe("R");
    expect(rated("R18")).toBe("NC-17");
    expect(rated("")).toBeUndefined();
    expect(["g", "pg", "pg_13", "r", "r+", "rx", "x"].map(malCertification)).toEqual([
      "G",
      "PG",
      "PG-13",
      "R",
      "R",
      "NC-17",
      undefined,
    ]);
  });

  it("counts TMDB's aired episodes numbered per season or across the show", () => {
    const seasons = [
      { season_number: 1, episode_count: 61 },
      { season_number: 2, episode_count: 16 },
    ];
    expect(
      airedFromTmdb({ seasons, last_episode_to_air: { season_number: 2, episode_number: 5 } }),
    ).toBe(66);
    expect(
      airedFromTmdb({ seasons, last_episode_to_air: { season_number: 2, episode_number: 70 } }),
    ).toBe(70);
    expect(airedFromTmdb({ seasons, last_episode_to_air: null })).toBeNull();
  });
});
