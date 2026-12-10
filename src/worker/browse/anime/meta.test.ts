import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { entry, fakeCtx, json429, mappings, NOW, seedIndex, type Route } from "./fake.ts";
import { ageRatingOf, animeMeta, META_SOFT_MS, PARTIAL_META_S } from "./meta.ts";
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

const CHARACTERS = {
  data: [
    {
      role: "Supporting",
      character: {
        name: "Side, Kick",
        images: { jpg: { image_url: "https://img.example/questionmark_23.gif" } },
      },
    },
    {
      role: "Main",
      character: {
        name: "Yeager, Eren",
        images: { jpg: { image_url: "https://img.example/e.jpg" } },
      },
      voice_actors: [
        { person: { name: "Smith, Ann" }, language: "English" },
        { person: { name: "Kaji, Yuuki" }, language: "Japanese" },
      ],
    },
  ],
};

/** MyAnimeList has listed 10 episodes (it lists an episode once it airs). */
const JIKAN_EPISODES = {
  data: Array.from({ length: 10 }, (_, i) => ({ mal_id: i + 1, aired: "2026-10-01T00:00:00Z" })),
  pagination: { last_visible_page: 1 },
};

const path = (u: URL) => `${u.host}${u.pathname}`;

function route(over: Route = () => undefined): Route {
  return (u, body) => {
    const hit = over(u, body);
    if (hit !== undefined) return hit;
    switch (path(u)) {
      case "kitsu.io/api/edge/anime/7442":
        return detail();
      case "kitsu.io/api/edge/anime/7442/episodes":
        return KITSU_EPISODES;
      case "kitsu.io/api/edge/mappings":
        return u.searchParams.get("filter[externalSite]") === "anilist/anime"
          ? mappings([[50, 7442]], "anilist/anime")
          : mappings([[1225, 7442]]);
      case "api.jikan.moe/v4/anime/1225/characters":
        return CHARACTERS;
      case "api.jikan.moe/v4/anime/1225/episodes":
        return JIKAN_EPISODES;
    }
    return undefined;
  };
}

beforeEach(() => resetAnimeStore());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("anime meta", () => {
  it("builds a kitsu: series from Kitsu and MyAnimeList, aired episodes only", async () => {
    const f = fakeCtx(route());
    const res = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    const meta = res?.meta;
    expect(meta).toMatchObject({
      id: "kitsu:7442",
      type: "series",
      name: "English Title",
      poster: "https://img.example/poster.jpg",
      background: "https://img.example/cover.jpg",
      description: "A story.",
      releaseInfo: "2026–",
      runtime: "24 min",
      status: "Continuing",
      genres: ["Sci-Fi", "Action"],
      ageRating: "PG-13",
      trailers: [{ source: "yt123", type: "Trailer" }],
      cast: ["Yuuki Kaji", "Kick Side"],
      app_extras: {
        certification: "PG-13",
        cast: [
          { name: "Yuuki Kaji", character: "Eren Yeager", photo: "https://img.example/e.jpg" },
          { name: "Kick Side", character: "Kick Side" },
        ],
      },
      behaviorHints: { hasScheduledVideos: true },
    });
    expect(meta?.links?.map((l) => l.name)).toEqual(["MyAnimeList", "Kitsu"]);
    // MyAnimeList has 10 aired; Kitsu's placeholders 12 is not listed, 11 is announced
    const videos = meta?.videos ?? [];
    expect(videos.map((v) => v.episode)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(videos[10]).toMatchObject({
      id: "kitsu:7442:11",
      available: false,
      released: "2026-12-11T09:30:00.000Z",
    });
    expect(videos.every((v, i) => i === 10 || Date.parse(v.released ?? "") <= NOW)).toBe(true);
    expect(res?.ttlSeconds).toBe(12 * 3600);
    // measured: a cold meta costs 5 remote calls, all at once (the index asks Kitsu's mappings)
    expect(f.calls.map((c) => path(c.url)).sort()).toEqual([
      "api.jikan.moe/v4/anime/1225/characters",
      "api.jikan.moe/v4/anime/1225/episodes",
      "kitsu.io/api/edge/anime/7442",
      "kitsu.io/api/edge/anime/7442/episodes",
      "kitsu.io/api/edge/anime/7442/mappings",
    ]);
    const kitsuCall = f.calls.find((c) => path(c.url) === "kitsu.io/api/edge/anime/7442")?.url;
    expect(kitsuCall?.searchParams.get("include")).toBe("categories,mappings");
    expect(f.calls.some((c) => c.url.host === "graphql.anilist.co")).toBe(false);
  });

  it("counts a long runner's aired episodes from MyAnimeList's last episode page", async () => {
    const f = fakeCtx(
      route((u) => {
        if (path(u) === "kitsu.io/api/edge/anime/7442")
          return detail({ startDate: "1999-10-20", episodeCount: null, nextRelease: null });
        if (path(u) === "kitsu.io/api/edge/anime/7442/episodes")
          return { data: [], meta: { count: 1410 } };
        if (path(u) !== "api.jikan.moe/v4/anime/1225/episodes") return undefined;
        if (u.searchParams.get("page") === "1")
          return {
            data: [{ mal_id: 1, aired: "1999-10-20T00:00:00Z" }],
            pagination: { last_visible_page: 12 },
          };
        return {
          data: [
            { mal_id: 1180, aired: "2026-12-06T00:00:00Z" },
            { mal_id: 1181, aired: "2026-12-13T00:00:00Z" },
          ],
          pagination: { last_visible_page: 12 },
        };
      }),
    );
    const res = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    const videos = res?.meta.videos ?? [];
    expect(videos).toHaveLength(1180);
    expect(videos.at(-1)?.episode).toBe(1180);
    const pages = f.calls.filter((c) => path(c.url) === "api.jikan.moe/v4/anime/1225/episodes");
    expect(pages.map((c) => c.url.searchParams.get("page"))).toEqual(["1", "12"]);
  });

  it("estimates aired episodes weekly when MyAnimeList fails, and keeps that build briefly", async () => {
    const f = fakeCtx(route((u) => (u.host === "api.jikan.moe" ? json429() : undefined)));
    const res = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    // episode 3 aired 2026-10-15; a week each since: 11 by 2026-12-10, then 12 announced
    expect(res?.meta.videos?.map((v) => v.episode)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    expect(res?.meta.videos?.at(-1)?.available).toBe(false);
    expect(res?.meta.cast).toBeUndefined();
    expect(res?.meta.genres).toEqual(["Sci-Fi", "Action"]);
    expect(res?.ttlSeconds).toBe(PARTIAL_META_S);
  });

  it("lists only a long runner's dated Kitsu episodes when MyAnimeList fails", async () => {
    const f = fakeCtx(
      route((u) => {
        if (u.host === "api.jikan.moe") return json429();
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
    expect(res?.ttlSeconds).toBe(PARTIAL_META_S);
  });

  it("serves a cold meta without its slow parts by META_SOFT_MS, then fills them in", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const slow = (v: unknown) => new Promise((r) => setTimeout(() => r(v), META_SOFT_MS + 200));
    const f = fakeCtx(
      route((u) =>
        path(u) === "api.jikan.moe/v4/anime/1225/characters" ? slow(CHARACTERS) : undefined,
      ),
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
    expect(f.calls.some((c) => c.url.host === "graphql.anilist.co")).toBe(false);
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

  it("maps Kitsu's age ratings to US-style certifications", () => {
    const rated = (ageRating: string, ageRatingGuide = "") =>
      ageRatingOf({ attributes: { ageRating, ageRatingGuide } });
    expect(rated("G")).toBe("G");
    expect(rated("PG", "Children")).toBe("PG");
    expect(rated("PG", "Teens 13 or older")).toBe("PG-13");
    expect(rated("R", "Violence, Profanity")).toBe("R");
    expect(rated("R18")).toBe("NC-17");
    expect(rated("")).toBeUndefined();
  });
});
