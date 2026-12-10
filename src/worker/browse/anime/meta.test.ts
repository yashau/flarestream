import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { entry, fakeCtx, json429, mappings, media, NOW, seedIndex, type Route } from "./fake.ts";
import { animeMeta } from "./meta.ts";
import { resetAnimeStore } from "./store.ts";

const KITSU_IDS = {
  data: [
    { attributes: { externalSite: "myanimelist/anime", externalId: "1225" } },
    { attributes: { externalSite: "anilist/anime", externalId: "1225" } },
  ],
};

const DETAIL = media(1225, {
  idMal: 1225,
  status: "RELEASING",
  episodes: 12,
  duration: 24,
  countryOfOrigin: "JP",
  startDate: { year: 2026, month: 10, day: 1 },
  bannerImage: "https://img.example/banner.jpg",
  trailer: { id: "yt123", site: "youtube" },
  nextAiringEpisode: { episode: 4, airingAt: NOW / 1000 + 86_400 },
  streamingEpisodes: [],
  characters: {
    edges: [
      {
        role: "MAIN",
        node: { name: { full: "Hero" }, image: { large: "https://img.example/hero.jpg" } },
        voiceActors: [{ name: { full: "Actor A" } }],
      },
    ],
  },
});

const EPISODES = {
  data: [1, 2, 3].map((n) => ({
    attributes: { number: n, canonicalTitle: `Title ${n}`, airdate: `2026-10-0${n}` },
  })),
  meta: { count: 3 },
};

function route(over: Route = () => undefined): Route {
  return (u, body) => {
    const hit = over(u, body);
    if (hit !== undefined) return hit;
    if (u.host === "graphql.anilist.co") return { data: { Media: DETAIL } };
    if (u.pathname.endsWith("/anime/7442/mappings")) return KITSU_IDS;
    if (u.pathname.endsWith("/anime/7442/episodes")) return EPISODES;
    if (u.pathname.endsWith("/mappings")) return mappings([[1225, 7442]]);
    return undefined;
  };
}

beforeEach(() => resetAnimeStore());
afterEach(() => vi.unstubAllGlobals());

describe("anime meta", () => {
  it("builds a kitsu: series from AniList details and Kitsu episodes", async () => {
    const f = fakeCtx(route());
    const res = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    const meta = res?.meta;
    expect(meta).toMatchObject({
      id: "kitsu:7442",
      type: "series",
      name: "Anime 1225",
      poster: "https://img.example/1225.jpg",
      background: "https://img.example/banner.jpg",
      description: "A story.\nMore & more.",
      releaseInfo: "2026–",
      runtime: "24 min",
      status: "Continuing",
      country: "JP",
      genres: ["Action"],
      trailers: [{ source: "yt123", type: "Trailer" }],
      trailerStreams: [{ ytId: "yt123", title: "Anime 1225 trailer" }],
      cast: ["Actor A"],
      app_extras: {
        cast: [{ name: "Actor A", character: "Hero", photo: "https://img.example/hero.jpg" }],
      },
      behaviorHints: { hasScheduledVideos: true },
    });
    expect(meta?.links?.map((l) => l.name)).toEqual(["AniList", "MyAnimeList", "Kitsu"]);
    expect(meta?.videos?.map((v) => [v.id, v.title, v.available])).toEqual([
      ["kitsu:7442:1", "Title 1", undefined],
      ["kitsu:7442:2", "Title 2", undefined],
      ["kitsu:7442:3", "Title 3", undefined],
      ["kitsu:7442:4", "Episode 4", false],
    ]);
    expect(res?.ttlSeconds).toBe(12 * 3600);
    // measured: a cold meta costs 3 remote calls (Kitsu ids, AniList, Kitsu episodes)
    expect(f.calls.map((c) => `${c.url.host}${c.url.pathname}`).sort()).toEqual([
      "graphql.anilist.co/",
      "kitsu.io/api/edge/anime/7442/episodes",
      "kitsu.io/api/edge/anime/7442/mappings",
    ]);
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
    // AniList is asked by MyAnimeList id right away, in parallel with Kitsu
    expect(f.calls.find((c) => c.body)?.body).toEqual({
      query: expect.any(String) as unknown,
      variables: { idMal: 1225 },
    });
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
    const down = await animeMeta.build({ type: "series", id: "mal:1225" }, f.ctx);
    expect(down?.meta.videos?.[0]?.id).toBe("mal:1225:1");
    kitsuUp = true;
    resetAnimeStore();
    const up = await animeMeta.build({ type: "series", id: "mal:1225" }, f.ctx);
    expect(up?.meta.videos?.[0]?.id).toBe("kitsu:7442:1");
  });

  it("takes genres from Kitsu and cast from MyAnimeList when AniList refuses", async () => {
    const f = fakeCtx(
      route((u) => {
        if (u.host === "graphql.anilist.co") return new Response("{}", { status: 403 });
        if (u.pathname === "/api/edge/anime/7442")
          return {
            data: { id: "7442", attributes: { canonicalTitle: "Shingeki", subtype: "TV" } },
            included: [
              { type: "categories", attributes: { title: "Elf" } },
              { type: "categories", attributes: { title: "Science Fiction" } },
              { type: "categories", attributes: { title: "Action" } },
            ],
          };
        if (u.host === "api.jikan.moe")
          return {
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
                  images: { jpg: { image_url: "https://img.example/eren.jpg" } },
                },
                voice_actors: [
                  { person: { name: "Smith, Ann" }, language: "English" },
                  { person: { name: "Kaji, Yuuki" }, language: "Japanese" },
                ],
              },
            ],
          };
        return undefined;
      }),
    );
    const meta = (await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx))?.meta;
    expect(meta?.name).toBe("Shingeki");
    expect(meta?.genres).toEqual(["Sci-Fi", "Action"]);
    expect(meta?.cast).toEqual(["Yuuki Kaji", "Kick Side"]);
    expect(meta?.app_extras?.cast).toEqual([
      { name: "Yuuki Kaji", character: "Eren Yeager", photo: "https://img.example/eren.jpg" },
      { name: "Kick Side", character: "Kick Side" },
    ]);
    const kitsuCall = f.calls.find((c) => c.url.pathname === "/api/edge/anime/7442")?.url;
    expect(kitsuCall?.searchParams.get("include")).toBe("categories");
    expect(f.calls.find((c) => c.url.host === "api.jikan.moe")?.url.pathname).toBe(
      "/v4/anime/1225/characters",
    );
  });

  it("points a movie at its IMDb id when the index knows it", async () => {
    const movie = media(50, { format: "MOVIE", status: "FINISHED", idMal: 51 });
    const f = fakeCtx(
      route((u) => (u.host === "graphql.anilist.co" ? { data: { Media: movie } } : undefined)),
    );
    await seedIndex(f.kv, [entry({ anidb: 9, anilist: [50], mal: [51], imdb: "tt0245429" })]);
    const res = await animeMeta.build({ type: "movie", id: "anilist:50" }, f.ctx);
    expect(res?.meta.behaviorHints).toEqual({ defaultVideoId: "tt0245429" });
    expect(res?.meta.videos).toBeUndefined();
    expect(res?.ttlSeconds).toBe(3 * 86_400);
    expect(f.calls.some((c) => c.url.pathname.includes("/episodes"))).toBe(false);
  });

  it("is null (404, clients fall back) for entries no service knows", async () => {
    const f = fakeCtx((u) =>
      u.host === "graphql.anilist.co"
        ? new Response('{"errors":[{"message":"Not Found."}]}', { status: 404 })
        : u.pathname.endsWith("/mappings")
          ? { data: [] }
          : undefined,
    );
    expect(await animeMeta.build({ type: "series", id: "anilist:999" }, f.ctx)).toBeNull();
    expect(await animeMeta.build({ type: "series", id: "kitsu:abc" }, f.ctx)).toBeNull();
  });

  it("keeps answering from stored details while AniList is rate-limited", async () => {
    let limited = false;
    const f = fakeCtx(
      route((u) => (limited && u.host === "graphql.anilist.co" ? json429() : undefined)),
    );
    await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    limited = true;
    f.ctx.now = NOW + 2 * 86_400_000;
    const res = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    expect(res?.meta.name).toBe("Anime 1225");
    await f.flush();
    const again = await animeMeta.build({ type: "series", id: "kitsu:7442" }, f.ctx);
    expect(again?.meta.name).toBe("Anime 1225");
  });
});
