import { describe, expect, it } from "vite-plus/test";
import type { StremioStream } from "../core/types.ts";
import { ADDON_VERSION } from "./stremio.ts";
import { API_KEY, HASH_A, HASH_B, harness, seedAddon, T0, TEST_ORIGIN } from "./test-fakes.ts";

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
      resources: ["stream"],
      types: ["movie", "series"],
      idPrefixes: ["tt", "tmdb:", "tvdb:"],
      catalogs: [],
      behaviorHints: { configurable: false, configurationRequired: false },
    });
    await h.call(`/u/${addon.token}/manifest.json`, {}, O);
    expect(h.repo.events.filter((e) => e.kind === "manifest")).toHaveLength(1);
    expect(h.repo.addons.get(addon.id)?.lastSeenAt).toBe(new Date(T0).toISOString());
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
    expect(body.streams.map((s) => s.url)).toEqual([
      `${O}/u/${addon.token}/play/${HASH_A}/aaaa%20ep2.mkv?s=1&e=2&f=7`,
      `${O}/u/${addon.token}/play/${HASH_B}/bbbb%20ep2.mkv?s=1&e=2&f=7`,
    ]);
    expect(body.cacheMaxAge).toBeGreaterThan(0);
    expect(h.integ.resolveMeta.mock.calls[0]?.[0]).toMatchObject({
      imdbId: "tt0903747",
      season: 1,
    });
    expect(h.integ.debridKeys).toEqual([API_KEY]);
    const search = h.repo.events.find((e) => e.kind === "search");
    expect(search).toMatchObject({ title: "Breaking Bad", detail: "2", season: 1, episode: 2 });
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

  it("caches results in KV", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, O);
    await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, O);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
    const entry = [...h.env.kv.store.entries()].find(([k]) => k.startsWith("streams:"));
    expect(entry?.[1].ttl).toBe(15 * 60);
  });

  it("returns empty streams for unsupported ids and 404 for disabled addons", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const res = await h.call(`/u/${addon.token}/stream/series/kitsu:1.json`, {}, O);
    expect(await res.json()).toEqual({ streams: [] });
    await h.repo.updateAddon({ ...addon, enabled: false });
    const off = await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, O);
    expect(off.status).toBe(404);
  });

  it("records an error event without secrets when the search fails", async () => {
    const h = harness();
    h.integ.search.mockRejectedValueOnce(
      new Error("fetch https://prowlarr.example.com/api?apikey=prowlarr-secret failed"),
    );
    const addon = await seedAddon(h.repo);
    const res = await h.call(`/u/${addon.token}/stream/movie/tt1.json`, {}, O);
    expect(await res.json()).toEqual({ streams: [] });
    const err = h.repo.events.find((e) => e.kind === "error");
    expect(err?.detail).toContain("Prowlarr search failed");
    expect(err?.detail).not.toContain("prowlarr-secret");
    const entry = [...h.env.kv.store.entries()].find(([k]) => k.startsWith("streams:"));
    expect(entry?.[1].ttl).toBe(2 * 60);
  });
});

describe("play route", () => {
  const playPath = (token: string) =>
    `/u/${token}/play/${HASH_A}/Breaking.Bad.S01E02.2160p.WEB-DL.mkv?s=1&e=2&f=7`;

  it("redirects to the debrid link and records one play per 5 minutes", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const res = await h.call(playPath(addon.token), {}, O);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://cdn.debrid.example/file.mkv");
    expect(h.integ.resolve).toHaveBeenCalledWith({
      infoHash: HASH_A,
      type: "series",
      season: 1,
      episode: 2,
      fileId: "7",
      title: "Breaking.Bad.S01E02.2160p.WEB-DL.mkv",
    });
    await h.call(playPath(addon.token), {}, O);
    const plays = h.repo.events.filter((e) => e.kind === "play");
    expect(plays).toHaveLength(1);
    expect(plays[0]).toMatchObject({
      mediaType: "series",
      season: 1,
      episode: 2,
      title: "Breaking",
      detail: "Breaking.Bad.S01E02.2160p.WEB-DL.mkv",
    });
    const marker = [...h.env.kv.store.entries()].find(([k]) => k.startsWith("dedupe:play:"));
    expect(marker?.[1].ttl).toBe(300);
  });

  it("answers 503 with Retry-After while downloading", async () => {
    const h = harness();
    h.integ.resolve.mockResolvedValueOnce({ status: "downloading", progress: 42 });
    const addon = await seedAddon(h.repo);
    const res = await h.call(playPath(addon.token), {}, O);
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("30");
    expect(await res.text()).toContain("42%");
    expect(h.repo.events).toHaveLength(0);
  });

  it("records an error (without the api key) when resolving fails", async () => {
    const h = harness();
    h.integ.resolve.mockResolvedValueOnce({ status: "error", message: `bad key ${API_KEY}` });
    const addon = await seedAddon(h.repo);
    const res = await h.call(playPath(addon.token), {}, O);
    expect(res.status).toBe(502);
    const err = h.repo.events.find((e) => e.kind === "error");
    expect(err?.detail).toBe("play failed: bad key ***");
  });

  it("rejects malformed hashes and unknown tokens", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    expect((await h.call(`/u/${addon.token}/play/xyz/a.mkv`, {}, O)).status).toBe(404);
    expect((await h.call(playPath("y".repeat(43)), {}, O)).status).toBe(404);
    expect(h.integ.resolve).not.toHaveBeenCalled();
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
