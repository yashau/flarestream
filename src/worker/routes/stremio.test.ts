import { describe, expect, it } from "vite-plus/test";
import { deployKvKey } from "../lib/deploy-cache.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import type { MediaRequest, StremioStream } from "../core/types.ts";
import { parseMediaRequest } from "../meta/request.ts";
import { ADDON_ID_PREFIXES, manifestCatalogs } from "../browse/manifest.ts";
import { ADDON_VERSION } from "./stremio.ts";
import {
  API_KEY,
  HASH_A,
  HASH_B,
  harness,
  INDEXER_LABEL,
  SAMPLE_META,
  seedAddon,
  sourceResult,
  T0,
  TEST_ORIGIN,
} from "./test-fakes.ts";

const O = TEST_ORIGIN;

describe("manifest", () => {
  it("has the Stremio shape and records one (deduped) manifest event", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const res = await h.call(`/u/${addon.token}/manifest.json`, {}, O);
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await res.json()).toEqual({
      id: "dev.flarestream.0f8fad5bd9cb",
      version: ADDON_VERSION,
      name: "FlareStream",
      description: expect.stringContaining("Alice"),
      logo: `${O}/favicon.svg`,
      resources: [
        "stream",
        "catalog",
        { name: "meta", types: ["movie", "series"], idPrefixes: [...ADDON_ID_PREFIXES] },
      ],
      types: ["movie", "series", "anime"],
      idPrefixes: [...ADDON_ID_PREFIXES],
      catalogs: manifestCatalogs(T0),
      behaviorHints: { configurable: false, configurationRequired: false },
    });
    await h.call(`/u/${addon.token}/manifest.json`, {}, O);
    expect(h.repo.events.filter((e) => e.kind === "manifest")).toHaveLength(1);
    expect(h.repo.addons.get(addon.id)?.lastSeenAt).toBe(new Date(T0).toISOString());
  });

  it("is the same whatever the addon's settings (no reinstall after a settings change)", async () => {
    const h = harness();
    const plain = await seedAddon(h.repo);
    const tuned = await seedAddon(h.repo, {
      id: "1f8fad5b-d9cb-469f-a165-70867728950e",
      token: "tok_zyxwvutsrqponmlkjihgfedcba9876543210ABCDE",
      filters: {
        ...DEFAULT_FILTERS,
        libraryCatalog: false,
        cachedOnly: false,
        sources: ["src-indexer"],
        browse: {
          language: "ja-JP",
          region: "JP",
          meta: false,
          includeAdult: true,
          catalogs: { "movie/fs.tmdb.trending": false, "series/fs.tmdb.genre": false },
          slots: [{ slot: 1, type: "movie", source: "tmdb-list", ref: "8136" }],
        },
      },
    });
    const shape = async (token: string) => {
      const m = (await (await h.call(`/u/${token}/manifest.json`, {}, O)).json()) as Record<
        string,
        unknown
      >;
      return [m.version, m.logo, m.resources, m.types, m.catalogs, m.idPrefixes, m.behaviorHints];
    };
    expect(await shape(tuned.token)).toEqual(await shape(plain.token));
  });

  it("answers CORS preflight", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const res = await h.call(`/u/${addon.token}/manifest.json`, { method: "OPTIONS" }, O);
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("returns the same 404 for unknown and disabled tokens", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo, { enabled: false });
    const disabled = await h.call(`/u/${addon.token}/manifest.json`, {}, O);
    const unknown = await h.call(`/u/${"x".repeat(43)}/manifest.json`, {}, O);
    expect(disabled.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await disabled.json()).toEqual(await unknown.json());
    expect(disabled.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("throttles last_seen_at updates", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo, { lastSeenAt: new Date(T0 - 60_000).toISOString() });
    await h.call(`/u/${addon.token}/manifest.json`, {}, O);
    expect(h.repo.addons.get(addon.id)?.lastSeenAt).toBe(new Date(T0 - 60_000).toISOString());
    h.setNow(T0 + 10 * 60_000);
    await h.call(`/u/${addon.token}/manifest.json`, {}, O);
    expect(h.repo.addons.get(addon.id)?.lastSeenAt).toBe(new Date(T0 + 10 * 60_000).toISOString());
  });
});

describe("stream route", () => {
  it("handles ids with colons and builds play urls", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const res = await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, O);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { streams: StremioStream[]; cacheMaxAge: number };
    // path = torrent name; m = title id for the play event
    expect(body.streams.map((s) => s.url)).toEqual([
      `${O}/u/${addon.token}/play/${HASH_A}/Breaking.Bad.S01E02.2160p.WEB-DL?s=1&e=2&f=7&m=tt0903747`,
      `${O}/u/${addon.token}/play/${HASH_B}/Breaking.Bad.S01E02.1080p.WEB-DL?s=1&e=2&f=7&m=tt0903747`,
    ]);
    // a cold title (no recent release / air date): the app may keep the list 2 minutes
    expect(body).toEqual({ streams: body.streams, cacheMaxAge: 120, staleError: 86400 });
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=120, stale-if-error=86400");
    expect(h.integ.resolveMeta.mock.calls[0]?.[0]).toMatchObject({
      imdbId: "tt0903747",
      season: 1,
    });
    expect(h.integ.debridKeys).toEqual([API_KEY]);
    const search = h.repo.events.find((e) => e.kind === "search");
    expect(search).toMatchObject({ title: "Breaking Bad", detail: "2", season: 1, episode: 2 });
  });

  it("drops failed hashes from fresh and cached lists with one lookup per request", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const path = `/u/${addon.token}/stream/series/tt0903747:1:2.json`;
    const hashesIn = async () => {
      const body = (await (await h.call(path, {}, O)).json()) as { streams: StremioStream[] };
      return body.streams.map((s) => /\/play\/([0-9a-f]{40})\//.exec(s.url)?.[1]);
    };
    expect(await hashesIn()).toEqual([HASH_A, HASH_B]);
    expect(h.repo.failedLookups).toBe(1);

    const day = 86_400_000;
    await h.repo.recordFailedHash({
      hash: HASH_A,
      reason: "failed",
      until: new Date(T0 + 7 * day).toISOString(),
      at: new Date(T0).toISOString(),
    });
    // served from the KV cache, still filtered
    expect(await hashesIn()).toEqual([HASH_B]);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
    expect(h.repo.failedLookups).toBe(2);

    // the mark expires: the stream comes back
    h.setNow(T0 + 7 * day + 1);
    expect(await hashesIn()).toContain(HASH_A);
  });

  it("drops failed hashes from a freshly computed list", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await h.repo.recordFailedHash({
      hash: HASH_B,
      reason: "blocked",
      until: new Date(T0 + 90 * 86_400_000).toISOString(),
      at: new Date(T0).toISOString(),
    });
    const res = await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, O);
    const body = (await res.json()) as { streams: StremioStream[] };
    expect(body.streams.map((s) => s.url.includes(HASH_A))).toEqual([true]);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
  });

  it("refills the list from the ranked pool when a hidden hash frees a slot", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS, maxResults: 1 } });
    const path = `/u/${addon.token}/stream/series/tt0903747:1:2.json`;
    const hashesIn = async () => {
      const body = (await (await h.call(path, {}, O)).json()) as { streams: StremioStream[] };
      return body.streams.map((s) => /\/play\/([0-9a-f]{40})\//.exec(s.url)?.[1]);
    };
    expect(await hashesIn()).toEqual([HASH_A]);
    await h.repo.recordFailedHash({
      hash: HASH_A,
      reason: "failed",
      until: new Date(T0 + 7 * 86_400_000).toISOString(),
      at: new Date(T0).toISOString(),
    });
    // served from the KV cache: the next-ranked stream takes the freed slot
    expect(await hashesIn()).toEqual([HASH_B]);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
    expect(h.repo.failedLookups).toBe(2);
  });

  it("refills a freshly computed list too", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS, maxResults: 1 } });
    await h.repo.recordFailedHash({
      hash: HASH_A,
      reason: "blocked",
      until: new Date(T0 + 90 * 86_400_000).toISOString(),
      at: new Date(T0).toISOString(),
    });
    const res = await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, O);
    const body = (await res.json()) as { streams: StremioStream[] };
    expect(body.streams.map((s) => s.url.includes(HASH_B))).toEqual([true]);
  });

  it("serves the list unfiltered when the failed-hash lookup fails", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    h.repo.failedHashes = async () => {
      throw new Error("D1 unavailable");
    };
    const res = await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, O);
    const body = (await res.json()) as { streams: StremioStream[] };
    expect(body.streams).toHaveLength(2);
  });

  it("maps kitsu ids before searching, and answers empty when they can't be mapped", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const seen: MediaRequest[] = [];
    h.integ.factories.parseMediaRequest = parseMediaRequest;
    h.integ.factories.resolveKitsu = async (req) => {
      seen.push(req);
      if (req.kitsuId !== 1376) return null;
      return { ...req, imdbId: "tt0903747", tvdbId: 81189, season: 1, episode: 2 };
    };
    const res = await h.call(`/u/${addon.token}/stream/anime/kitsu:1376:2.json`, {}, O);
    const body = (await res.json()) as { streams: StremioStream[] };
    expect(seen.map((r) => r.kitsuId)).toEqual([1376]);
    expect(h.integ.resolveMeta.mock.calls[0]?.[0]).toMatchObject({
      rawId: "kitsu:1376:2",
      imdbId: "tt0903747",
      season: 1,
      episode: 2,
    });
    expect(body.streams.length).toBeGreaterThan(0);
    expect(body.streams[0]?.url).toContain("?s=1&e=2");

    const none = await h.call(`/u/${addon.token}/stream/series/kitsu:9:1.json`, {}, O);
    expect(await none.json()).toEqual({ streams: [] });
    h.integ.factories.resolveKitsu = async () => {
      throw new Error("Kitsu down");
    };
    const down = await h.call(`/u/${addon.token}/stream/series/kitsu:9:1.json`, {}, O);
    expect(await down.json()).toEqual({ streams: [] });
    expect(h.integ.search).toHaveBeenCalledTimes(1);
  });

  it("hands mal: and anilist: ids to the anime mapper too", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const seen: MediaRequest[] = [];
    h.integ.factories.parseMediaRequest = parseMediaRequest;
    h.integ.factories.resolveKitsu = async (req) => {
      seen.push(req);
      return { ...req, imdbId: "tt0903747", tvdbId: 81189, season: 1, episode: 2 };
    };
    await h.call(`/u/${addon.token}/stream/series/mal:1225:2.json`, {}, O);
    await h.call(`/u/${addon.token}/stream/movie/anilist:199.json`, {}, O);
    expect(seen.map((r) => [r.rawId, r.kitsuId, r.anime?.malId, r.anime?.anilistId])).toEqual([
      ["mal:1225:2", null, 1225, null],
      ["anilist:199", null, null, 199],
    ]);
    await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, O);
    expect(seen).toHaveLength(2);
  });

  it("accepts tmdb ids and url-encoded colons", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const res = await h.call(`/u/${addon.token}/stream/movie/tmdb%3A1396.json`, {}, O);
    expect(res.status).toBe(200);
    expect(h.integ.resolveMeta.mock.calls[0]?.[0]).toMatchObject({
      tmdbId: 1396,
      rawId: "tmdb:1396",
    });
  });

  it("serves cached results immediately and refreshes stale ones in the background", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const path = `/u/${addon.token}/stream/series/tt0903747:1:2.json`;
    await h.call(path, {}, O);
    const entry = () =>
      [...h.env.kv.store.entries()].find(([k]) => k.startsWith(deployKvKey("dev", "streams:")));
    expect(entry()?.[1].ttl).toBe(24 * 3600);
    const kvWrites = () => h.env.kv.puts;
    const writesAfterFirst = kvWrites();

    // fresh (< 4 min for a cold title): served from KV, no search, no KV write
    h.setNow(T0 + 3 * 60_000);
    await h.call(path, {}, O);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
    expect(kvWrites()).toBe(writesAfterFirst);

    // stale (4-8 min): the cached list is returned as is, the search re-runs after the response
    h.setNow(T0 + 5 * 60_000);
    // forget what the first search taught the learned source, so only the new results count
    h.repo.learned.hashes.clear();
    h.integ.search.mockResolvedValueOnce([sourceResult("Breaking.Bad.S01E02.720p.WEB-DL", HASH_A)]);
    const stale = (await (await h.call(path, {}, O)).json()) as { streams: StremioStream[] };
    expect(stale.streams).toHaveLength(2);
    expect(h.integ.search).toHaveBeenCalledTimes(2);
    expect(kvWrites()).toBe(writesAfterFirst + 1);
    const fresh = (await (await h.call(path, {}, O)).json()) as { streams: StremioStream[] };
    expect(fresh.streams.map((s) => s.description)).toEqual(["Breaking.Bad.S01E02.720p.WEB-DL"]);
    expect(h.integ.search).toHaveBeenCalledTimes(2);

    // too old (>= 8 min): searched again before answering, so this very request is current
    h.setNow(T0 + 14 * 60_000);
    h.repo.learned.hashes.clear();
    h.integ.search.mockResolvedValueOnce([sourceResult("Breaking.Bad.S01E02.480p.WEB-DL", HASH_B)]);
    const now = (await (await h.call(path, {}, O)).json()) as { streams: StremioStream[] };
    expect(h.integ.search).toHaveBeenCalledTimes(3);
    expect(now.streams.map((s) => s.description)).toEqual(["Breaking.Bad.S01E02.480p.WEB-DL"]);
  });

  it("keeps a good cached list when a background refresh fails", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const path = `/u/${addon.token}/stream/series/tt0903747:1:2.json`;
    await h.call(path, {}, O);
    h.setNow(T0 + 5 * 60_000);
    h.integ.search.mockRejectedValueOnce(new Error("indexer down"));
    await h.call(path, {}, O);
    expect(h.integ.search).toHaveBeenCalledTimes(2);
    const body = (await (await h.call(path, {}, O)).json()) as { streams: StremioStream[] };
    expect(body.streams).toHaveLength(2);
  });

  it("returns empty streams for unsupported ids and a status row for disabled addons", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const res = await h.call(`/u/${addon.token}/stream/series/kitsu:1.json`, {}, O);
    expect(await res.json()).toEqual({ streams: [] });
    await h.repo.updateAddon({ ...addon, enabled: false });
    const off = await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, O);
    expect(off.status).toBe(200);
    const body = (await off.json()) as { streams: StremioStream[] };
    expect(body.streams.map((s) => s.url)).toEqual([`${O}/status/disabled-v1.mp4`]);
  });

  it("records an error event without secrets when the search fails", async () => {
    const h = harness();
    h.integ.search.mockRejectedValueOnce(
      new Error("fetch https://indexer.example.com/api?apikey=indexer-secret failed"),
    );
    const addon = await seedAddon(h.repo);
    const res = await h.call(`/u/${addon.token}/stream/movie/tt1.json`, {}, O);
    // only the "nothing found" status row
    expect(await res.json()).toEqual({
      streams: [expect.objectContaining({ url: `${O}/status/not-found-v1.mp4` })],
      cacheMaxAge: 60,
    });
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=60");
    const err = h.repo.events.find((e) => e.kind === "error");
    expect(err?.detail).toContain(`${INDEXER_LABEL} search failed`);
    expect(err?.detail).not.toContain("indexer-secret");
    const entry = [...h.env.kv.store.entries()].find(([k]) =>
      k.startsWith(deployKvKey("dev", "streams:")),
    );
    expect(entry?.[1].ttl).toBe(5 * 60);
    // the cached empty result is refreshed after a minute
    h.setNow(T0 + 30_000);
    await h.call(`/u/${addon.token}/stream/movie/tt1.json`, {}, O);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
    h.setNow(T0 + 61_000);
    await h.call(`/u/${addon.token}/stream/movie/tt1.json`, {}, O);
    expect(h.integ.search).toHaveBeenCalledTimes(2);
    // its warning was recorded once, not again for the cached copy
    expect(h.repo.events.filter((e) => e.kind === "error")).toHaveLength(1);
  });

  it("passes TVDB credentials to the meta provider and builds play urls for tvdb ids", async () => {
    const h = harness({ env: { TVDB_API_KEY: "tvdb-key", TVDB_PIN: "" } });
    h.integ.resolveMeta.mockResolvedValue({ ...SAMPLE_META, imdbId: null, absoluteEpisode: 62 });
    const addon = await seedAddon(h.repo);
    const res = await h.call(`/u/${addon.token}/stream/series/tvdb:81189:1:2.json`, {}, O);
    const body = (await res.json()) as { streams: StremioStream[] };
    expect(h.integ.resolveMeta.mock.calls[0]?.[0]).toMatchObject({ tvdbId: 81189, season: 1 });
    expect(h.integ.metaConfigs[0]).toMatchObject({ tvdbKey: "tvdb-key" });
    expect(h.integ.metaConfigs[0]).not.toHaveProperty("tvdbPin");
    expect(body.streams[0]?.url).toBe(
      `${O}/u/${addon.token}/play/${HASH_A}/Breaking.Bad.S01E02.2160p.WEB-DL?s=1&e=2&f=7&a=62&m=tvdb%3A81189`,
    );
  });
});

describe("install page", () => {
  it("escapes interpolated text and links to Stremio", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo, {
      name: `<script>alert(1)</script>`,
      recipient: `Bob "the" <b>`,
    });
    const res = await h.call(`/u/${addon.token}`, {}, O);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    const html = await res.text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Bob &quot;the&quot; &lt;b&gt;");
    expect(html).toContain(`href="stremio://flare.example.com/u/${addon.token}/manifest.json"`);
    const manifestUrl = `${O}/u/${addon.token}/manifest.json`;
    expect(html).toContain(
      `https://web.stremio.com/#/addons?addon=${encodeURIComponent(manifestUrl)}`,
    );
  });
});
