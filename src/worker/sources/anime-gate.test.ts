import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { SOURCE_KINDS, type SourceKind } from "@shared/sources.ts";
import { ANIME_IDS_PREFIX, bucketOf, type AnimeEntry } from "../anime/ids.ts";
import type { MediaMeta, MediaRequest, SourceContext } from "../core/types.ts";
import { isAnimeOnlyKind, isAnimeRequest } from "./anime-gate.ts";
import { json, mockFetch } from "./fetch-mock.ts";
import { sourceLabel, type LoadedSource } from "./load.ts";
import { createSource } from "./registry.ts";
import { runSources } from "./run.ts";
import { MOVIE_META, MOVIE_REQ, SERIES_META, SERIES_REQ, testSourceCtx } from "./test-ctx.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** puts a built anime id index for one TVDB series into a source cache */
async function seedIndex(ctx: SourceContext, tvdb: number, entries: AnimeEntry[]) {
  const key = `t${tvdb}`;
  await ctx.cache.put(`${ANIME_IDS_PREFIX}built`, { at: ctx.now() }, 3600);
  await ctx.cache.put(`${ANIME_IDS_PREFIX}b${bucketOf(key)}`, { [key]: entries }, 3600);
}

const FRIEREN_TVDB = 424536;
const FRIEREN_ENTRY: AnimeEntry = {
  anidb: 17617,
  tvdb: FRIEREN_TVDB,
  season: 1,
  offset: 0,
  imdb: null,
  tmdbMovie: null,
  tmdbShow: null,
  mal: [52991],
  anilist: [154587],
};

/** Frieren asked for by IMDb id: TMDB knows it as Japanese animation, no anime ids */
const ANIME_BY_TT_META: MediaMeta = {
  type: "series",
  imdbId: "tt22248376",
  tmdbId: 209867,
  title: "Frieren: Beyond Journey's End",
  // no other Latin title: Knaben's paced (2 s) follow-up query stays out of these tests
  aliases: [],
  year: 2023,
  animation: true,
  originalLanguage: "ja",
};
const ANIME_BY_TT_REQ: MediaRequest = {
  type: "series",
  rawId: "tt22248376:1:5",
  imdbId: "tt22248376",
  tmdbId: null,
  season: 1,
  episode: 5,
};
/** the same show asked for by Kitsu id (the request's mapping put the ids on the meta) */
const ANIME_BY_KITSU_META: MediaMeta = {
  ...ANIME_BY_TT_META,
  animation: undefined,
  originalLanguage: undefined,
  kitsuId: 46474,
  anilistId: 154587,
};
const ANIME_BY_KITSU_REQ: MediaRequest = {
  ...ANIME_BY_TT_REQ,
  rawId: "kitsu:46474:5",
  imdbId: null,
  kitsuId: 46474,
};

const ANIME_HOSTS = ["feed.animetosho.net", "nekobt.to", "www.tokyotosho.info", "seadex.moe"];

describe("isAnimeRequest", () => {
  it("knows anime by its ids, by TMDB's Japanese animation and by the anime id index", async () => {
    const { ctx } = testSourceCtx();
    const calls = mockFetch(() => json({}));
    expect(await isAnimeRequest(ctx, ANIME_BY_KITSU_META, ANIME_BY_KITSU_REQ)).toBe(true);
    expect(await isAnimeRequest(ctx, SERIES_META, { ...SERIES_REQ, kitsuId: 46474 })).toBe(true);
    expect(await isAnimeRequest(ctx, { ...SERIES_META, malId: 52991 }, SERIES_REQ)).toBe(true);
    expect(await isAnimeRequest(ctx, ANIME_BY_TT_META, ANIME_BY_TT_REQ)).toBe(true);
    // a film is anime the same way
    const film = { ...MOVIE_META, animation: true, originalLanguage: "ja" };
    expect(await isAnimeRequest(ctx, film, MOVIE_REQ)).toBe(true);
    // animation alone, or a Japanese original alone, is not anime
    expect(await isAnimeRequest(ctx, { ...film, originalLanguage: "en" }, MOVIE_REQ)).toBe(false);
    const drama = { ...SERIES_META, originalLanguage: "ja" };
    expect(await isAnimeRequest(ctx, drama, SERIES_REQ)).toBe(false);
    expect(await isAnimeRequest(ctx, MOVIE_META, MOVIE_REQ)).toBe(false);
    // the index is read only when it is already built: never downloaded for this
    expect(await isAnimeRequest(ctx, SERIES_META, SERIES_REQ)).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("finds an anime asked for by IMDb id with no metadata hint in the built index", async () => {
    const { ctx } = testSourceCtx();
    mockFetch(() => json({}));
    await seedIndex(ctx, FRIEREN_TVDB, [FRIEREN_ENTRY]);
    const meta = { ...ANIME_BY_TT_META, animation: undefined, tvdbId: FRIEREN_TVDB };
    expect(await isAnimeRequest(ctx, meta, ANIME_BY_TT_REQ)).toBe(true);
    expect(await isAnimeRequest(ctx, { ...SERIES_META, tvdbId: 81189 }, SERIES_REQ)).toBe(false);
  });

  it("marks exactly the anime-only kinds", () => {
    const animeOnly = SOURCE_KINDS.filter((k) => isAnimeOnlyKind(k));
    expect(animeOnly.sort()).toEqual(["animetosho", "nekobt", "seadex", "tokyotosho"]);
  });
});

describe("runSources and anime-only sources", () => {
  /** one source of every public kind that searches without settings, built by the registry */
  const KINDS: SourceKind[] = ["animetosho", "nekobt", "tokyotosho", "seadex", "knaben"];
  const loaded = (): LoadedSource[] =>
    KINDS.map((kind) => {
      const spec = { id: `id-${kind}`, kind, name: kind, config: {}, secret: null };
      return {
        spec,
        label: sourceLabel(spec),
        timeoutMs: 5000,
        create: (ctx) => createSource(spec, ctx),
      };
    });

  async function search(
    meta: MediaMeta,
    req: MediaRequest,
    prepare?: (c: SourceContext) => Promise<void>,
  ) {
    const { ctx } = testSourceCtx();
    const calls = mockFetch((r) => {
      if (r.url.host === "www.tokyotosho.info") {
        return new Response("<rss><channel></channel></rss>", { status: 200 });
      }
      if (r.url.host === "nekobt.to") return json({ error: false, data: { results: [] } });
      if (r.url.host === "seadex.moe") return json({ items: [] });
      if (r.url.host === "api.knaben.org") return json({ hits: [], total: { value: 0 } });
      return json([]);
    });
    await prepare?.(ctx);
    const out = await runSources({
      sources: loaded(),
      ctx,
      meta,
      req,
      budgetMs: 5000,
      score: () => 0,
    });
    const hosts = new Set(calls.map((c) => c.url.host));
    return { out, hosts };
  }

  it("asks no anime-only site about a live-action series or film, and lists none of them", async () => {
    for (const [meta, req] of [
      [SERIES_META, SERIES_REQ],
      [MOVIE_META, MOVIE_REQ],
    ] as const) {
      const { out, hosts } = await search(meta, req);
      for (const host of ANIME_HOSTS) expect(hosts.has(host)).toBe(false);
      expect(hosts.has("api.knaben.org")).toBe(true);
      expect(out.runs.map((r) => r.label)).toEqual(["knaben:knaben"]);
    }
  });

  it("still asks them about anime requested by IMDb id (metadata or the id index) or Kitsu id", async () => {
    const searched = ["feed.animetosho.net", "nekobt.to", "www.tokyotosho.info"];
    const byTt = await search(ANIME_BY_TT_META, ANIME_BY_TT_REQ);
    for (const host of searched) expect(byTt.hosts.has(host)).toBe(true);
    expect(byTt.out.runs).toHaveLength(KINDS.length);

    const indexed = await search(
      { ...ANIME_BY_TT_META, animation: undefined, tvdbId: FRIEREN_TVDB },
      ANIME_BY_TT_REQ,
      (ctx) => seedIndex(ctx, FRIEREN_TVDB, [FRIEREN_ENTRY]),
    );
    // SeaDex too: the index gave the AniList id
    for (const host of [...searched, "seadex.moe"]) expect(indexed.hosts.has(host)).toBe(true);

    const byKitsu = await search(ANIME_BY_KITSU_META, ANIME_BY_KITSU_REQ);
    for (const host of [...searched, "seadex.moe"]) expect(byKitsu.hosts.has(host)).toBe(true);
    expect(byKitsu.out.runs.map((r) => r.error)).toEqual(KINDS.map(() => null));
  });
});
