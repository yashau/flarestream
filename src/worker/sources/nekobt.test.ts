import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { MediaMeta, MediaRequest } from "../core/types.ts";
import { json } from "./fetch-mock.ts";
import {
  mapNekoTorrents,
  mediaMatches,
  NEKOBT_MAX_PAGES,
  nekoEpisodeQuery,
  type NekoTorrent,
} from "./nekobt.ts";
import { createSource } from "./registry.ts";
import { signal, spec, testContext } from "./source-testing.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const H1 = "07a748304e430ed0367e293cab7c3f0d8d89175e";
const H2 = "05bd3a45348e1338117e89cf1e25fd76b7a30de3";
const H3 = "1e2b6c8f7d0a4b3c9e8f7a6b5c4d3e2f1a0b9c8d";

/** a result row as the API sends it (trimmed from a live answer) */
const torrent = (title: string, hash: string, over: Partial<NekoTorrent> = {}) => ({
  id: "13161015825677",
  uploaded_at: 1787099818069,
  title,
  auto_title: `${title} {Tags:OTL;L3;V12;C3;A=ja;F=en;}`,
  infohash: hash,
  magnet: `magnet:?xt=urn:btih:${hash}&dn=x`,
  private_magnet: null,
  media_id: "s462",
  media_episode_ids: ["52737"],
  filesize: "3341826895",
  category: 1,
  deleted: null,
  hidden: false,
  seeders: 6,
  leechers: 0,
  ...over,
});
const MEDIA = {
  id: "s462",
  title: "Frieren",
  tvdbId: 424536,
  tmdbId: 209867,
  imdbId: "tt22248376",
};
const answer = (results: unknown[], more = false, media: unknown = MEDIA) =>
  json({ error: false, data: { results, more, recommended_media: media, similar_media: [] } });

const meta: MediaMeta = {
  type: "series",
  imdbId: "tt22248376",
  tmdbId: 209867,
  tvdbId: 424536,
  title: "Sousou no Frieren",
  aliases: [],
  year: 2023,
};
const req: MediaRequest = {
  type: "series",
  rawId: "tt22248376:2:5",
  imdbId: "tt22248376",
  tmdbId: null,
  season: 2,
  episode: 5,
};

describe("nekobt mapping", () => {
  it("maps public hashes, sizes given as strings and seeders", () => {
    const out = mapNekoTorrents([
      torrent("[9volt] Sousou no Frieren - 33 (S02E05) (WEB 1080p)", H1.toUpperCase()),
      torrent("", H2, { infohash: null }),
      torrent("deleted", H3, { deleted: true }),
      torrent("hidden", H3, { hidden: true }),
      torrent("private only", H3, { infohash: null, magnet: null }),
    ]);
    expect(out).toEqual([
      {
        infoHash: H1,
        title: "[9volt] Sousou no Frieren - 33 (S02E05) (WEB 1080p)",
        sizeBytes: 3341826895,
        seeders: 6,
        origin: "nekoBT",
        magnet: null,
        downloadUrl: null,
      },
      // no title: the generated one; no hash field: the magnet's
      expect.objectContaining({ infoHash: H2, title: expect.stringMatching(/^\{Tags:/) }),
    ]);
  });

  it("builds the episode query and checks the recognised show", () => {
    expect(nekoEpisodeQuery(req)).toBe("S02E05");
    expect(nekoEpisodeQuery({ ...req, episode: null })).toBe("S02");
    expect(nekoEpisodeQuery({ ...req, type: "movie", season: null, episode: null })).toBeNull();
    expect(mediaMatches(MEDIA, meta, req)).toBe(true);
    expect(mediaMatches({ ...MEDIA, tvdbId: 1 }, meta, req)).toBe(false);
    expect(mediaMatches({ ...MEDIA, imdbId: "tt1" }, meta, req)).toBe(false);
    expect(mediaMatches({ id: "s1" }, meta, req)).toBe(true);
  });
});

describe("nekobt source", () => {
  it("searches the title, then the recognised show's episode", async () => {
    const { ctx, calls } = testContext((r) =>
      r.url.searchParams.has("media_id")
        ? answer([torrent("[Ironclad] Frieren - S02 (BD 1080p AV1)", H2)])
        : answer([
            torrent("[9volt] Sousou no Frieren - 33 (S02E05)", H1),
            torrent("[Ironclad] Frieren - S02 (BD 1080p AV1)", H2),
          ]),
    );
    const out = await createSource(spec("nekobt"), ctx).search(meta, req, signal());
    expect(out.map((r) => r.infoHash)).toEqual([H2, H1]);
    expect(calls.map((c) => `${c.url.origin}${c.url.pathname}?${c.url.searchParams}`)).toEqual([
      "https://nekobt.to/api/v1/torrents/search?query=Sousou+no+Frieren&limit=100&offset=0",
      "https://nekobt.to/api/v1/torrents/search?query=S02E05&media_id=s462&limit=100&offset=0",
    ]);
    expect(calls[1]?.headers.get("user-agent")).toMatch(/^FlareStream\//);
  });

  it("reads a bounded number of the show's pages while `more` says so", async () => {
    const { ctx, calls } = testContext((r) =>
      r.url.searchParams.has("media_id")
        ? answer([torrent(`page ${r.url.searchParams.get("offset")}`, H3)], true)
        : answer([], true),
    );
    await createSource(spec("nekobt"), ctx).search(meta, req, signal());
    expect(calls.map((c) => c.url.searchParams.get("offset"))).toEqual(["0", "0", "100"]);
    expect(calls).toHaveLength(1 + NEKOBT_MAX_PAGES);
  });

  it("skips the show pass when nekoBT recognised another show, or none", async () => {
    const other = testContext(() => answer([torrent("x", H1)], false, { ...MEDIA, tvdbId: 1 }));
    expect(await createSource(spec("nekobt"), other.ctx).search(meta, req, signal())).toHaveLength(
      1,
    );
    expect(other.calls).toHaveLength(1);
    const none = testContext(() => answer([], false, null));
    expect(await createSource(spec("nekobt"), none.ctx).search(meta, req, signal())).toEqual([]);
    expect(none.calls).toHaveLength(1);
  });

  it("caches answers", async () => {
    const { ctx, calls } = testContext(() => answer([torrent("x", H1)]));
    const src = createSource(spec("nekobt"), ctx);
    await src.search(meta, req, signal());
    await src.search(meta, req, signal());
    expect(calls).toHaveLength(2);
  });

  it("keeps the title results when the show pass fails", async () => {
    const { ctx } = testContext((r) =>
      r.url.searchParams.has("media_id")
        ? new Response("x", { status: 500 })
        : answer([torrent("[9volt] Sousou no Frieren - 33", H1)]),
    );
    const out = await createSource(spec("nekobt"), ctx).search(meta, req, signal());
    expect(out.map((r) => r.infoHash)).toEqual([H1]);
  });

  it("errors on {error: true} and pauses on HTTP 403, naming only the host", async () => {
    const bad = testContext(() => json({ error: true, message: "bad query" }));
    await expect(createSource(spec("nekobt"), bad.ctx).search(meta, req, signal())).rejects.toThrow(
      "Test nekobt: nekobt.to answered with an error",
    );
    const blocked = testContext(() => new Response("no", { status: 403 }));
    const src = createSource(spec("nekobt"), blocked.ctx);
    const err = String(await src.search(meta, req, signal()).catch((e) => e));
    expect(err).toContain("nekobt.to refused the request (HTTP 403); paused for 60 s");
    expect(err).not.toContain("Frieren");
    await expect(src.search(meta, req, signal())).rejects.toThrow(/paused/);
    expect(blocked.calls).toHaveLength(1);
  });

  it("asks nothing without a Latin-script title", async () => {
    const { ctx, calls } = testContext(() => answer([]));
    const src = createSource(spec("nekobt"), ctx);
    expect(await src.search({ ...meta, title: "葬送のフリーレン" }, req, signal())).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});
