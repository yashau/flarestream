import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { ANIME_IDS_PREFIX, bucketOf, type AnimeEntry } from "../anime/ids.ts";
import type { MediaMeta, MediaRequest, SourceContext } from "../core/types.ts";
import {
  anidbTarget,
  ANIMETOSHO_PAGE_SIZE,
  buildAidQueries,
  buildTitleQueries,
  coversAnimeRequest,
  mapAnimeToshoRows,
  type AnimeToshoRow,
} from "./animetosho.ts";
import { json } from "./fetch-mock.ts";
import { createSource } from "./registry.ts";
import { signal, spec, testContext } from "./source-testing.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const H1 = "05bd3a45348e1338117e89cf1e25fd76b7a30de3";
const H2 = "07a748304e430ed0367e293cab7c3f0d8d89175e";
const H3 = "1e2b6c8f7d0a4b3c9e8f7a6b5c4d3e2f1a0b9c8d";

/** rows as the feed sends them (trimmed from a live answer for aid=18886&q=05) */
const row = (title: string, over: Partial<AnimeToshoRow> & Record<string, unknown> = {}) => ({
  is_seadex: false,
  anidb_aid: 18886,
  anidb_eid: null,
  id: 700001,
  info_hash: H1,
  leechers: 3,
  link: "https://animetosho.example/view/700001",
  magnet_uri: `magnet:?xt=urn:btih:${H1}&dn=x`,
  nyaa_id: 2100402,
  seeders: 15,
  status: "complete",
  timestamp: 1789156573,
  title,
  torrent_name: title,
  total_size: 3341826895,
  ...over,
});

const meta: MediaMeta = {
  type: "series",
  imdbId: "tt22248376",
  tmdbId: 209867,
  tvdbId: 424536,
  title: "Sousou no Frieren",
  aliases: ["Frieren: Beyond Journey's End", "葬送のフリーレン"],
  year: 2023,
  absoluteEpisode: 33,
};
const req: MediaRequest = {
  type: "series",
  rawId: "tt22248376:2:5",
  imdbId: "tt22248376",
  tmdbId: null,
  season: 2,
  episode: 5,
};

const entry = (over: Partial<AnimeEntry>): AnimeEntry => ({
  anidb: 0,
  tvdb: 424536,
  season: 1,
  offset: 0,
  imdb: null,
  tmdbMovie: null,
  tmdbShow: null,
  mal: [],
  anilist: [],
  ...over,
});

/** puts a built anime id index for one TVDB series into a source cache */
async function seedIndex(ctx: SourceContext, tvdb: number, entries: AnimeEntry[]) {
  const key = `t${tvdb}`;
  await ctx.cache.put(`${ANIME_IDS_PREFIX}built`, { at: ctx.now() }, 3600);
  await ctx.cache.put(`${ANIME_IDS_PREFIX}b${bucketOf(key)}`, { [key]: entries }, 3600);
}

const FRIEREN = [
  entry({ anidb: 17617, season: 1 }),
  entry({ anidb: 18886, season: 2 }),
  entry({ anidb: 18000, season: 0 }),
];

describe("animetosho mapping", () => {
  it("keeps finished entries with a hash; maps size and seeders exactly", () => {
    const out = mapAnimeToshoRows([
      row("[9volt] Sousou no Frieren - 33 (S02E05) (WEB 1080p HEVC EAC-3)"),
      row("[SubsPlease] Sousou no Frieren (01-28) (1080p) [Batch]", {
        status: "skipped",
        info_hash: H2.toUpperCase(),
        seeders: "7",
      }),
      row("[Salieri] Frieren S2 - BD (1080p)", {
        status: "unknown",
        info_hash: null,
        magnet_uri: "magnet:?xt=urn:btih:A6VMNEQRC3XNNVN6PBSETJ3T5RNAXDFH&dn=x",
      }),
      row("still being fetched", { status: "processing", info_hash: H3 }),
      row("NZB only", { info_hash: null, magnet_uri: null }),
      row("", { info_hash: H3 }),
    ]);
    expect(out).toEqual([
      {
        infoHash: H1,
        title: "[9volt] Sousou no Frieren - 33 (S02E05) (WEB 1080p HEVC EAC-3)",
        sizeBytes: 3341826895,
        seeders: 15,
        origin: "AnimeTosho",
        magnet: null,
        downloadUrl: null,
      },
      expect.objectContaining({ infoHash: H2, seeders: 7 }),
      // the base32 hash of the magnet, as hex
      expect.objectContaining({ infoHash: "07aac6921116eed6d5be786449a773ec5a0b8ca7" }),
    ]);
    expect(out[0]).not.toHaveProperty("sizeTolerance");
  });
});

describe("animetosho queries", () => {
  it("asks the AniDB entry for each distinct episode number", () => {
    expect(buildAidQueries({ aid: 18886, episode: 5 }, meta, req)).toEqual([
      { aid: 18886, q: "05" },
      { aid: 18886, q: "33" },
    ]);
    expect(
      buildAidQueries({ aid: 17617, episode: 5 }, { ...meta, absoluteEpisode: 5 }, req),
    ).toEqual([{ aid: 17617, q: "05" }]);
    const film = { ...req, type: "movie" as const, season: null, episode: null };
    expect(buildAidQueries({ aid: 1, episode: null }, meta, film)).toEqual([{ aid: 1, q: null }]);
  });

  it("falls back to Latin-script titles with the episode", () => {
    expect(buildTitleQueries(meta, req)).toEqual([
      { aid: null, q: "Sousou no Frieren 33" },
      { aid: null, q: "Sousou no Frieren S02E05" },
      { aid: null, q: "Frieren Beyond Journey s End 33" },
    ]);
    const first = { ...meta, absoluteEpisode: undefined };
    expect(buildTitleQueries(first, { ...req, season: 1 }).map((q) => q.q)).toEqual([
      "Sousou no Frieren 05",
      "Sousou no Frieren S01E05",
      "Frieren Beyond Journey s End 05",
    ]);
    expect(buildTitleQueries({ ...meta, title: "葬送", aliases: [] }, req)).toEqual([]);
  });
});

describe("animetosho episode filter", () => {
  const target = { aid: 18886, episode: 5 };
  it("keeps the episode (SxxEyy, absolute, entry numbering) and batches", () => {
    const keep = (t: string, tg: typeof target | null = target) =>
      coversAnimeRequest(t, meta, req, tg);
    expect(keep("[EMBER] Frieren: Beyond Journey's End S02E05 [1080p]")).toBe(true);
    expect(keep("[9volt] Sousou no Frieren - 33 (WEB 1080p HEVC EAC-3)")).toBe(true);
    expect(keep("[ASW] Sousou no Frieren - 05 [1080p HEVC]")).toBe(true);
    expect(keep("[Ironclad] Frieren - S02 (BD 1080p AV1)")).toBe(true);
    expect(keep("[Polarwindz] Frieren Beyond Journey's End (BD 1080p HEVC)")).toBe(true);
    expect(keep("[EMBER] Frieren: Beyond Journey's End S02E06 [1080p]")).toBe(false);
    expect(keep("[ASW] Sousou no Frieren - 06 [1080p HEVC]")).toBe(false);
    expect(keep("[BlackRabbit] Frieren - S01 [Bluray-1080p]")).toBe(false);
    // by title (no AniDB entry): the entry's own numbering doesn't count
    expect(keep("[ASW] Sousou no Frieren - 05 [1080p HEVC]", null)).toBe(false);
    expect(keep("[Polarwindz] Frieren Beyond Journey's End (BD 1080p HEVC)", null)).toBe(false);
  });

  it("keeps everything for films", () => {
    const film = { ...req, type: "movie" as const, season: null, episode: null };
    expect(coversAnimeRequest("anything at all", meta, film, null)).toBe(true);
  });
});

describe("animetosho AniDB id", () => {
  it("takes the request's AniDB id, with the entry's episode from the dataset", async () => {
    const { ctx } = testContext(() => json([]));
    await seedIndex(ctx, 424536, [entry({ anidb: 18886, season: 2, offset: 0 })]);
    expect(await anidbTarget(ctx, { ...meta, anidbId: 18886 }, req)).toEqual({
      aid: 18886,
      episode: 5,
    });
    expect(await anidbTarget(ctx, { ...meta, anidbId: 99, tvdbId: null }, req)).toEqual({
      aid: 99,
      episode: null,
    });
  });

  it("finds the AniDB entry of a TVDB season (split cours, absolute shows)", async () => {
    const { ctx } = testContext(() => json([]));
    await seedIndex(ctx, 424536, [
      entry({ anidb: 1, season: 2, offset: 0 }),
      entry({ anidb: 2, season: 2, offset: 12 }),
    ]);
    await seedIndex(ctx, 81797, [entry({ anidb: 69, tvdb: 81797, season: -1, offset: 0 })]);
    expect(await anidbTarget(ctx, meta, req)).toEqual({ aid: 1, episode: 5 });
    expect(await anidbTarget(ctx, meta, { ...req, episode: 15 })).toEqual({ aid: 2, episode: 3 });
    const piece = { ...meta, tvdbId: 81797, absoluteEpisode: 1100 };
    expect(await anidbTarget(ctx, piece, { ...req, season: 21 })).toEqual({
      aid: 69,
      episode: 1100,
    });
  });

  it("is unknown without an id index (never downloads it) or a season", async () => {
    const { ctx, calls } = testContext(() => json([]));
    expect(await anidbTarget(ctx, meta, req)).toBeNull();
    expect(await anidbTarget(ctx, meta, { ...req, type: "movie", season: null })).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("animetosho source", () => {
  it("searches by AniDB id first and filters to the episode", async () => {
    const { ctx, calls } = testContext((r) => {
      if (r.url.searchParams.get("aid") !== "18886") return json([]);
      return r.url.searchParams.get("q") === "05"
        ? json([
            row("[EMBER] Frieren S02E05 [1080p]"),
            row("[EMBER] Frieren S02E06 [1080p]", { info_hash: H2 }),
          ])
        : json([row("[SubsPlease] Sousou no Frieren - 33 (1080p)", { info_hash: H3 })]);
    });
    await seedIndex(ctx, 424536, FRIEREN);
    const src = createSource(spec("animetosho"), ctx);
    const out = await src.search(meta, req, signal());
    expect(out.map((r) => r.infoHash)).toEqual([H1, H3]);
    // the id stage's queries run in parallel, so the requests may go out in either order
    const urls = calls.map((c) => c.url.href);
    expect(urls).toHaveLength(2);
    expect(new Set(urls)).toEqual(
      new Set([
        "https://feed.animetosho.net/json?aid=18886&q=05",
        "https://feed.animetosho.net/json?aid=18886&q=33",
      ]),
    );
    for (const c of calls) expect(c.headers.get("user-agent")).toMatch(/^FlareStream\//);
  });

  it("falls back to the title when the AniDB id finds nothing for the episode", async () => {
    const { ctx, calls } = testContext((r) =>
      r.url.searchParams.has("aid")
        ? json([row("[EMBER] Frieren S02E09 [1080p]")])
        : json([row("[X] Sousou no Frieren - 33 [1080p]", { info_hash: H2 })]),
    );
    const src = createSource(spec("animetosho"), ctx);
    const out = await src.search({ ...meta, anidbId: 18886 }, req, signal());
    expect(out.map((r) => r.infoHash)).toEqual([H2]);
    // no id index here, so the entry's own episode number is unknown: absolute, then TVDB.
    // Each stage's queries run in parallel, so only the stages are ordered, not the queries.
    const qs = calls.map((c) => c.url.searchParams.get("q"));
    expect(qs).toHaveLength(5);
    expect(new Set(qs.slice(0, 2))).toEqual(new Set(["05", "33"]));
    expect(new Set(qs.slice(2))).toEqual(
      new Set([
        "Frieren Beyond Journey s End 33",
        "Sousou no Frieren 33",
        "Sousou no Frieren S02E05",
      ]),
    );
  });

  it("reads a second page only after a full one, and caches pages", async () => {
    const full = Array.from({ length: ANIMETOSHO_PAGE_SIZE }, (_, i) =>
      row(`[G] Frieren Movie ${i}`, { info_hash: i.toString(16).padStart(40, "0") }),
    );
    const { ctx, calls } = testContext((r) =>
      r.url.searchParams.get("page") === "2"
        ? json([row("[G] last", { info_hash: H2 })])
        : json(full),
    );
    const film = { ...req, type: "movie" as const, season: null, episode: null };
    const src = createSource(spec("animetosho"), ctx);
    const out = await src.search({ ...meta, type: "movie", anidbId: 5 }, film, signal());
    expect(out).toHaveLength(ANIMETOSHO_PAGE_SIZE + 1);
    expect(calls.map((c) => c.url.searchParams.toString())).toEqual(["aid=5", "aid=5&page=2"]);
    await src.search({ ...meta, type: "movie", anidbId: 5 }, film, signal());
    expect(calls).toHaveLength(2);
  });

  it("returns nothing when the feed has no match", async () => {
    const { ctx } = testContext(() => json([]));
    const src = createSource(spec("animetosho"), ctx);
    expect(await src.search(meta, req, signal())).toEqual([]);
  });

  it("pauses on HTTP 429 with a readable error, then asks nothing until it expires", async () => {
    const { ctx, calls } = testContext(
      () => new Response("slow down", { status: 429, headers: { "retry-after": "120" } }),
    );
    const src = createSource(spec("animetosho", { url: "https://at.example/" }), ctx);
    const err = await src.search({ ...meta, anidbId: 18886 }, req, signal()).catch((e) => e);
    expect(String(err)).toContain("at.example refused the request (HTTP 429); paused for 120 s");
    expect(String(err)).not.toContain("aid=");
    const before = calls.length;
    await expect(src.search(meta, req, signal())).rejects.toThrow(/paused/);
    expect(calls.length).toBe(before);
  });

  it("errors on an odd answer and on server errors (host and status only)", async () => {
    const odd = testContext(() => json({ nope: true }));
    await expect(
      createSource(spec("animetosho"), odd.ctx).search(meta, req, signal()),
    ).rejects.toThrow("odd answer from feed.animetosho.net");
    const down = testContext(() => new Response("x", { status: 502 }));
    const err = await createSource(spec("animetosho"), down.ctx)
      .search(meta, req, signal())
      .catch((e) => String(e));
    expect(err).toContain("feed.animetosho.net: HTTP 502");
    expect(err).not.toContain("Frieren");
  });
});
