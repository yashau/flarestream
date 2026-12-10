import { describe, expect, it, vi } from "vite-plus/test";
import type { MediaMeta, MediaRequest, SourceCache } from "../core/types.ts";
import { parseRelease } from "../engine/title.ts";
import { createAnimeIdResolver } from "../anime/ids.ts";
import { anilistIdFor, createSeadexClient, seadexRankHint } from "./seadex.ts";
import { testSourceCtx } from "./test-ctx.ts";

const H1 = "4bbbbf109278448aab03abab49608c7bfe34d3a4";
const H2 = "98b93566867dad64053811ae5da3a032cb2edfa5";

const body = {
  page: 1,
  perPage: 30,
  totalItems: 1,
  totalPages: 1,
  items: [
    {
      alID: 154587,
      incomplete: false,
      notes: "",
      expand: {
        trs: [
          {
            releaseGroup: "GroupA",
            tracker: "Nyaa",
            infoHash: H1.toUpperCase(),
            isBest: true,
            dualAudio: true,
            url: "https://nyaa.example/view/1",
            tags: [],
            files: [
              {
                name: "Show/[GroupA] Show - 01 (BD 1080p HEVC) [Multi-Subs] [F161A3B0].mkv",
                length: 1000,
              },
              {
                name: "Show/[GroupA] Show - 02 (BD 1080p HEVC) [Multi-Subs] [16606850].mkv",
                length: 1100,
              },
              { name: "Show/Extras/NCOP.mkv", length: 10 },
            ],
          },
          {
            releaseGroup: "GroupB",
            tracker: "AB",
            infoHash: "<redacted>",
            isBest: true,
            dualAudio: false,
            url: "/torrents.php?id=1",
            tags: [],
            files: [{ name: "x.mkv", length: 5 }],
          },
          {
            releaseGroup: "GroupC",
            tracker: "Nyaa",
            infoHash: H2,
            isBest: false,
            dualAudio: false,
            url: "https://nyaa.example/view/2",
            tags: [],
            files: [{ name: "[GroupC] Show - The Movie (1080p).mkv", length: 4000 }],
          },
        ],
      },
    },
  ],
};

const meta: MediaMeta = {
  type: "series",
  imdbId: null,
  tmdbId: null,
  title: "Show",
  aliases: [],
  year: 2023,
  anilistId: 154587,
};
const req: MediaRequest = {
  type: "series",
  rawId: "kitsu:1:2",
  imdbId: null,
  tmdbId: null,
  season: 1,
  episode: 2,
};

function memoryCache(): SourceCache {
  const store = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => (store.get(k) as T | undefined) ?? null,
    put: async (k, v) => void store.set(k, v),
  };
}

function source() {
  const fetch = vi.fn(async () => Response.json(body));
  const src = createSeadexClient(
    { url: "https://seadex.example/" },
    { fetch: fetch as unknown as typeof globalThis.fetch, cache: memoryCache() },
  );
  return { fetch, src };
}

describe("seadex source", () => {
  it("returns public torrents as results with parseable titles, skipping private ones", async () => {
    const { fetch, src } = source();
    const out = await src.search(meta, req, new AbortController().signal);
    const url = new URL(String((fetch.mock.calls[0] as unknown[] | undefined)?.[0]));
    expect(url.origin + url.pathname).toBe(
      "https://seadex.example/api/collections/entries/records",
    );
    expect(url.searchParams.get("filter")).toBe("(alID=154587)");
    expect(url.searchParams.get("expand")).toBe("trs");
    expect(out).toEqual([
      {
        infoHash: H1,
        title: "[GroupA] Show [Batch] [BD 1080p HEVC] [Multi-Subs] [Dual Audio]",
        sizeBytes: 2110,
        seeders: null,
        origin: "Nyaa",
        magnet: null,
        downloadUrl: null,
      },
      {
        infoHash: H2,
        title: "[GroupC] Show - The Movie (1080p).mkv",
        sizeBytes: 4000,
        seeders: null,
        origin: "Nyaa",
        magnet: null,
        downloadUrl: null,
        fileIdx: 0,
      },
    ]);
    // the batch title reads as a complete pack in the requested quality
    const p = parseRelease(out[0]?.title ?? "");
    expect(p).toMatchObject({
      title: "Show",
      isComplete: true,
      resolution: "1080p",
      group: "GroupA",
    });
    expect(p.languages).toContain("multi");
  });

  it("asks the current SeaDex host by default", async () => {
    const fetch = vi.fn(async () => Response.json(body));
    const src = createSeadexClient(
      {},
      { fetch: fetch as unknown as typeof globalThis.fetch, cache: memoryCache() },
    );
    await src.bestGroups(154587);
    const url = new URL(String((fetch.mock.calls[0] as unknown[] | undefined)?.[0]));
    expect(url.origin + url.pathname).toBe("https://seadex.moe/api/collections/entries/records");
  });

  it("exposes best / alternative groups (private ones included) and caches the entry", async () => {
    const { fetch, src } = source();
    expect(await src.bestGroups(154587)).toEqual({
      best: ["GroupA", "GroupB"],
      alternatives: ["GroupC"],
    });
    await src.search(meta, req, new AbortController().signal);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does nothing without an AniList id and throws on HTTP errors", async () => {
    const { fetch, src } = source();
    expect(
      await src.search({ ...meta, anilistId: null }, req, new AbortController().signal),
    ).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    const failing = createSeadexClient(
      {},
      {
        fetch: (async () => new Response("no", { status: 500 })) as typeof globalThis.fetch,
        cache: memoryCache(),
      },
    );
    await expect(failing.search(meta, req, new AbortController().signal)).rejects.toThrow(/SeaDex/);
  });
});

describe("seadex rank hint", () => {
  function ctxWith() {
    const cache = memoryCache();
    const fetch = vi.fn(async (input: string | URL) =>
      String(input).startsWith("https://data.example/")
        ? Response.json({ "5": { tvdb_id: 81189, tvdb_season: 2, anilist_id: 154587 } })
        : Response.json(body),
    );
    const ctx = { fetch: fetch as unknown as typeof globalThis.fetch, cache };
    return { ctx, fetch };
  }

  it("gives SeaDex groups for the AniList id of the meta", async () => {
    const { ctx } = ctxWith();
    const hint = await seadexRankHint(
      { id: "s", kind: "seadex", name: "SeaDex", config: {}, secret: null },
      testSourceCtx(ctx).ctx,
      meta,
      req,
      new AbortController().signal,
    );
    expect(hint).toEqual({
      preferGroups: { best: ["GroupA", "GroupB"], alternatives: ["GroupC"] },
    });
  });

  it("finds the AniList id of a tvdb series season only in an already built index", async () => {
    const { ctx, fetch } = ctxWith();
    const plain = { ...meta, anilistId: null, tvdbId: 81189 };
    const ttReq = { ...req, rawId: "tt0903747:2:3", imdbId: "tt0903747", season: 2, episode: 3 };
    expect(await anilistIdFor(ctx, plain, ttReq)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    await createAnimeIdResolver({
      store: ctx.cache,
      fetch: ctx.fetch,
      datasetUrl: "https://data.example/anime_ids.json",
    }).byTvdb(81189);
    expect(await anilistIdFor(ctx, plain, ttReq)).toBe(154587);
    expect(await anilistIdFor(ctx, plain, { ...ttReq, season: 1 })).toBeNull();
    expect(await anilistIdFor(ctx, { ...plain, tvdbId: null }, ttReq)).toBeNull();
  });
});
