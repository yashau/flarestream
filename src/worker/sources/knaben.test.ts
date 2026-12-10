import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { MediaMeta, MediaRequest } from "../core/types.ts";
import { PUBLIC_SOURCE_USER_AGENT } from "./cooldown.ts";
import { json, type RecordedRequest } from "./fetch-mock.ts";
import {
  buildKnabenQueries,
  isAnimeRequest,
  knabenCategories,
  KNABEN_MIN_INTERVAL_MS,
  KNABEN_PAGE_SIZE,
  knabenBody,
  mapKnabenHits,
  type KnabenHit,
} from "./knaben.ts";
import { createSource } from "./registry.ts";
import {
  movieMeta,
  movieReq,
  seriesMeta,
  seriesReq,
  signal,
  spec,
  testContext,
} from "./source-testing.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

// trimmed from a live answer (magnet trackers cut)
const LIVE_HITS: KnabenHit[] = [
  {
    bytes: 7422854428,
    hash: "450DE97A0C347AD8FD641F45B2D045BF67C7E740",
    link: null,
    liveSeeders: 376,
    magnetUrl:
      "magnet:?xt=urn:btih:450DE97A0C347AD8FD641F45B2D045BF67C7E740&dn=Breaking+Bad+S02+S02+1080p+BluRay+ReEnc-DeeJayAhmed+%5BLittle",
    seeders: 437,
    title: "Breaking Bad S02 S02 1080p BluRay ReEnc-DeeJayAhmed [Little",
    tracker: "The Pirate Bay",
  },
  {
    bytes: 23800000000,
    hash: null,
    link: null,
    liveSeeders: null,
    magnetUrl:
      "magnet:?xt=urn:btih:A80E486DC2FADD0539CF0D2C3D8B23866592FB73&dn=Breaking.Bad.S02E01-13.1080p.NF.WEB-DL.ITA-ENG.DDP5.1.AV1-G66",
    seeders: 0,
    title: "Breaking.Bad.S02E01-13.1080p.NF.WEB-DL.ITA-ENG.DDP5.1.AV1-G66",
    tracker: "1337x",
  },
  {
    bytes: 76902560,
    hash: null,
    link: "https://knaben.example/live/dl/1337x/?path=abc",
    magnetUrl: null,
    seeders: 4,
    title: "Breaking  Bad   S02 720p",
    tracker: "",
  },
  { bytes: 1, hash: null, link: "ftp://nope", magnetUrl: null, title: "No hash, no link" },
  { bytes: 1, hash: "B".repeat(40), title: "   " },
];

const ANIME_META: MediaMeta = {
  type: "series",
  imdbId: "tt22248376",
  tmdbId: 209867,
  title: "Frieren: Beyond Journey's End",
  aliases: ["Sousou no Frieren"],
  year: 2023,
  anilistId: 182255,
  absoluteEpisode: 33,
};
const ANIME_REQ: MediaRequest = { ...seriesReq, rawId: "tt22248376:2:5", season: 2, episode: 5 };

const H = (c: string) => c.repeat(40);
const hit = (hash: string, title: string): KnabenHit => ({
  hash,
  title,
  bytes: 1_000,
  seeders: 5,
  tracker: "The Pirate Bay",
});
const answer = (hits: KnabenHit[], total = hits.length) =>
  json({ max_score: null, total: { relation: "eq", value: total }, hits });
const bodyOf = (c: RecordedRequest | undefined) => JSON.parse(c?.body ?? "null") as unknown;
const errorOf = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
  );

describe("knaben mapping", () => {
  it("maps hits: hash, else magnet, else link; tracker as origin; live seeders first", () => {
    expect(mapKnabenHits(LIVE_HITS)).toEqual([
      {
        infoHash: "450de97a0c347ad8fd641f45b2d045bf67c7e740",
        title: "Breaking Bad S02 S02 1080p BluRay ReEnc-DeeJayAhmed [Little",
        sizeBytes: 7_422_854_428,
        seeders: 376,
        origin: "The Pirate Bay",
        magnet: null,
        downloadUrl: null,
      },
      expect.objectContaining({
        infoHash: "a80e486dc2fadd0539cf0d2c3d8b23866592fb73",
        seeders: 0,
        origin: "1337x",
      }),
      {
        infoHash: null,
        title: "Breaking Bad S02 720p",
        sizeBytes: 76_902_560,
        seeders: 4,
        origin: "Knaben",
        magnet: null,
        downloadUrl: "https://knaben.example/live/dl/1337x/?path=abc",
      },
    ]);
  });

  it("builds queries: title + year, title + season with an episode fallback", () => {
    expect(buildKnabenQueries({ ...movieMeta, title: "Mission: Impossible" }, movieReq)).toEqual({
      query: "Mission Impossible 1999",
      followUp: null,
      followUpAlways: false,
    });
    expect(buildKnabenQueries({ ...movieMeta, year: null }, movieReq)?.query).toBe("The Matrix");
    expect(buildKnabenQueries(seriesMeta, seriesReq)).toEqual({
      query: "Breaking Bad S02",
      followUp: "Breaking Bad S02E03",
      followUpAlways: false,
    });
    expect(buildKnabenQueries(seriesMeta, { ...seriesReq, episode: null })).toEqual({
      query: "Breaking Bad S02",
      followUp: null,
      followUpAlways: false,
    });
    expect(
      buildKnabenQueries(seriesMeta, { ...seriesReq, season: null, episode: null })?.query,
    ).toBe("Breaking Bad");
    expect(buildKnabenQueries({ ...movieMeta, title: " ?! " }, movieReq)).toBeNull();
  });

  it("anime: title + episode (absolute when known), then the other Latin title", () => {
    expect(buildKnabenQueries(ANIME_META, ANIME_REQ, true)).toEqual({
      query: "Frieren Beyond Journey s End 33",
      followUp: "Sousou no Frieren 33",
      followUpAlways: true,
    });
    const noAbs = { ...ANIME_META, absoluteEpisode: undefined, aliases: ["葬送のフリーレン"] };
    expect(buildKnabenQueries(noAbs, ANIME_REQ, true)).toEqual({
      query: "Frieren Beyond Journey s End 05",
      followUp: null,
      followUpAlways: true,
    });
    expect(buildKnabenQueries({ ...movieMeta, title: "Akira" }, movieReq, true)?.query).toBe(
      "Akira",
    );
  });

  it("categories: films or TV, with Anime first for anime", () => {
    expect(knabenCategories(movieReq, false)).toEqual([3_000_000]);
    expect(knabenCategories(seriesReq, false)).toEqual([2_000_000]);
    expect(knabenCategories(seriesReq, true)).toEqual([6_000_000, 2_000_000]);
    expect(knabenCategories(movieReq, true)).toEqual([6_000_000, 3_000_000]);
  });

  it("knows anime by its ids; plain IMDb requests are not anime", async () => {
    const { ctx, calls } = testContext(() => json({}));
    // a show with a TVDB id is looked up in the anime id index only if it is already built
    expect(await isAnimeRequest(ctx, { ...seriesMeta, tvdbId: 81189 }, seriesReq)).toBe(false);
    expect(calls).toHaveLength(0);
    expect(await isAnimeRequest(ctx, ANIME_META, ANIME_REQ)).toBe(true);
    expect(await isAnimeRequest(ctx, seriesMeta, { ...seriesReq, kitsuId: 46474 })).toBe(true);
    expect(await isAnimeRequest(ctx, { ...seriesMeta, malId: 52991 }, seriesReq)).toBe(true);
    expect(await isAnimeRequest(ctx, seriesMeta, seriesReq)).toBe(false);
    expect(await isAnimeRequest(ctx, movieMeta, movieReq)).toBe(false);
  });

  it("asks for one seeder-ordered page; unsafe rows kept, adult rows hidden", () => {
    expect(knabenBody("The Matrix 1999", [3_000_000])).toEqual({
      search_field: "title",
      query: "The Matrix 1999",
      categories: [3_000_000],
      order_by: "seeders",
      order_direction: "desc",
      from: 0,
      size: KNABEN_PAGE_SIZE,
      hide_unsafe: false,
      hide_xxx: true,
    });
  });
});

describe("knaben source", () => {
  it("films: one POST in the movie categories; answers are cached", async () => {
    const { ctx, calls } = testContext(() => answer([hit(H("C"), "The.Matrix.1999.1080p")]));
    const source = createSource(spec("knaben"), ctx);
    const res = await source.search(movieMeta, movieReq, signal());
    expect(res.map((r) => r.infoHash)).toEqual([H("c")]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url.toString()).toBe("https://api.knaben.org/v1");
    expect(calls[0]?.headers.get("content-type")).toBe("application/json");
    expect(calls[0]?.headers.get("user-agent")).toBe(PUBLIC_SOURCE_USER_AGENT);
    expect(bodyOf(calls[0])).toMatchObject({ query: "The Matrix 1999", categories: [3_000_000] });
    await source.search(movieMeta, movieReq, signal());
    expect(calls).toHaveLength(1);
  });

  it("episodes: one season query in the TV categories when it fits a page", async () => {
    const { ctx, calls } = testContext(() =>
      answer([hit(H("D"), "Breaking Bad S02 1080p"), hit(H("D"), "dupe")]),
    );
    const res = await createSource(spec("knaben", { url: "https://kn.example/v1" }), ctx).search(
      seriesMeta,
      seriesReq,
      signal(),
    );
    expect(calls.map((c) => bodyOf(c))).toEqual([
      expect.objectContaining({ query: "Breaking Bad S02", categories: [2_000_000] }),
    ]);
    expect(calls[0]?.url.host).toBe("kn.example");
    expect(res.map((r) => r.title)).toEqual(["Breaking Bad S02 1080p"]);
  });

  it("episodes: also asks for SxxEyy, paced, when the season has more than a page", async () => {
    const at: number[] = [];
    const { ctx, calls } = testContext((req) => {
      at.push(performance.now());
      return (bodyOf(req) as { query: string }).query === "Breaking Bad S02"
        ? answer([hit(H("D"), "Breaking Bad S02 1080p")], 900)
        : answer([hit(H("E"), "Breaking Bad S02E03 720p"), hit(H("D"), "again")]);
    });
    const res = await createSource(spec("knaben"), ctx).search(seriesMeta, seriesReq, signal());
    expect(calls.map((c) => (bodyOf(c) as { query: string }).query)).toEqual([
      "Breaking Bad S02",
      "Breaking Bad S02E03",
    ]);
    // timers may fire a millisecond early
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeGreaterThanOrEqual(KNABEN_MIN_INTERVAL_MS - 5);
    expect(res.map((r) => r.infoHash)).toEqual([H("e"), H("d")]);
  });

  it("anime: both titles in the Anime + TV categories, the second paced", async () => {
    const at: number[] = [];
    const { ctx, calls } = testContext((req) => {
      at.push(performance.now());
      return (bodyOf(req) as { query: string }).query.startsWith("Sousou")
        ? answer([hit(H("A"), "[SubsPlease] Sousou no Frieren - 05 (1080p)")])
        : answer([hit(H("B"), "Frieren Beyond Journeys End S02E05 1080p")]);
    });
    const res = await createSource(spec("knaben"), ctx).search(ANIME_META, ANIME_REQ, signal());
    expect(calls.map((c) => bodyOf(c))).toEqual([
      expect.objectContaining({
        query: "Frieren Beyond Journey s End 33",
        categories: [6_000_000, 2_000_000],
      }),
      expect.objectContaining({
        query: "Sousou no Frieren 33",
        categories: [6_000_000, 2_000_000],
      }),
    ]);
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeGreaterThanOrEqual(KNABEN_MIN_INTERVAL_MS - 5);
    expect(res.map((r) => r.infoHash)).toEqual([H("a"), H("b")]);
  });

  it("keeps the season's results when the episode query fails; no pause after a cached page", async () => {
    const { ctx, calls } = testContext((req) =>
      (bodyOf(req) as { query: string }).query === "Breaking Bad S02"
        ? answer([hit(H("D"), "Breaking Bad S02 1080p")], 900)
        : new Response("busy", { status: 503 }),
    );
    const source = createSource(spec("knaben"), ctx);
    // the whole season: one query, cached
    await source.search(seriesMeta, { ...seriesReq, episode: null }, signal());
    const started = performance.now();
    const res = await source.search(seriesMeta, seriesReq, signal());
    expect(performance.now() - started).toBeLessThan(KNABEN_MIN_INTERVAL_MS / 2);
    expect(calls).toHaveLength(2);
    expect(res.map((r) => r.infoHash)).toEqual([H("d")]);
  });

  it("no hits: an empty list; nothing to search: no request", async () => {
    const { ctx, calls } = testContext(() => answer([]));
    expect(await createSource(spec("knaben"), ctx).search(movieMeta, movieReq, signal())).toEqual(
      [],
    );
    await createSource(spec("knaben"), ctx).search(
      { ...movieMeta, title: "..." },
      movieReq,
      signal(),
    );
    expect(calls).toHaveLength(1);
  });

  it("HTTP 429: a readable error, no retry, and a pause before asking again", async () => {
    const { ctx, calls } = testContext(
      () => new Response("slow down", { status: 429, headers: { "retry-after": "2" } }),
    );
    const source = createSource(spec("knaben"), ctx);
    const err = await errorOf(source.search(movieMeta, movieReq, signal()));
    expect(err).toBe("Test knaben: api.knaben.org refused the request (HTTP 429); paused for 60 s");
    expect(calls).toHaveLength(1);
    // a different search during the pause is refused without a request
    const again = await errorOf(source.search(seriesMeta, seriesReq, signal()));
    expect(again).toContain("HTTP 429");
    expect(calls).toHaveLength(1);
  });

  it("other errors carry the host and status only; odd answers are rejected", async () => {
    const { ctx } = testContext(() => new Response("down", { status: 502 }));
    const err = await errorOf(
      createSource(spec("knaben"), ctx).search(movieMeta, movieReq, signal()),
    );
    expect(err).toContain("api.knaben.org");
    expect(err).toContain("HTTP 502");
    expect(err).not.toContain("Matrix");
    expect(err).not.toContain("/v1");
    const odd = testContext(() => json({ error: "nope" }));
    const err2 = await errorOf(
      createSource(spec("knaben"), odd.ctx).search(movieMeta, movieReq, signal()),
    );
    expect(err2).toBe("Test knaben: api.knaben.org sent an odd answer");
  });
});
