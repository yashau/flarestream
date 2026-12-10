import { describe, expect, it, vi } from "vite-plus/test";
import type { ResolveErrorCode, ResolveResult } from "../core/types.ts";
import {
  FAILED_HASH_TTL_DAYS,
  failedHashMark,
  PLAY_COALESCE_S,
  STATUS_VIDEOS,
  statusVideoFor,
} from "./play.ts";
import { API_KEY, HASH_A, harness, seedAddon, T0, TEST_ORIGIN } from "./test-fakes.ts";

const O = TEST_ORIGIN;
const IP = { "CF-Connecting-IP": "203.0.113.7" };
const playPath = (token: string) =>
  `/u/${token}/play/${HASH_A}/Breaking.Bad.S01E02.2160p.WEB-DL?s=1&e=2&f=7&a=62&d=2008-01-27&m=tt0903747`;

describe("play route", () => {
  it("307-redirects to the debrid link with the full play target", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const res = await h.call(playPath(addon.token), { headers: IP }, O);
    expect(res.status).toBe(307);
    expect(res.headers.get("Location")).toBe("https://cdn.debrid.example/file.mkv");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(h.integ.resolve).toHaveBeenCalledWith({
      infoHash: HASH_A,
      type: "series",
      season: 1,
      episode: 2,
      fileId: "7",
      title: "Breaking.Bad.S01E02.2160p.WEB-DL",
      absoluteEpisode: 62,
      airDate: "2008-01-27",
      clientIp: "203.0.113.7",
    });
    const plays = h.repo.events.filter((e) => e.kind === "play");
    expect(plays).toEqual([
      expect.objectContaining({
        mediaType: "series",
        imdbId: "tt0903747",
        season: 1,
        episode: 2,
        title: "Breaking",
        detail: "Breaking.Bad.S01E02.2160p.WEB-DL.mkv",
      }),
    ]);
  });

  it("counts a successful play on the learned hash (once per coalesced burst)", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await h.repo.learnHashes(
      [
        {
          infoHash: HASH_A,
          title: "Breaking.Bad.S01E02.2160p.WEB-DL",
          sizeBytes: null,
          seeders: null,
          resolution: "2160p",
          source: "webdl",
          codec: "unknown",
          group: null,
          origins: [],
          matches: [],
        },
      ],
      "2026-01-01T00:00:00.000Z",
      "2025-12-31T00:00:00.000Z",
    );
    await h.call(playPath(addon.token), { headers: IP }, O);
    await h.call(playPath(addon.token), { method: "HEAD", headers: IP }, O);
    expect(h.repo.learned.hashes.get(HASH_A)).toMatchObject({
      plays: 1,
      lastSeenAt: new Date(T0).toISOString(),
    });
    h.integ.resolve.mockResolvedValueOnce({ status: "error", message: "dead", code: "failed" });
    await h.call(playPath(addon.token).replace("e=2", "e=3"), { headers: IP }, O);
    expect(h.repo.learned.hashes.get(HASH_A)?.plays).toBe(1);
  });

  it("ignores malformed optional params", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await h.call(`/u/${addon.token}/play/${HASH_A}/x?d=yesterday&m=javascript:1&a=x`, {}, O);
    expect(h.integ.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ airDate: null, absoluteEpisode: null, clientIp: null }),
    );
    expect(h.repo.events.find((e) => e.kind === "play")?.imdbId).toBeNull();
  });

  it("coalesces a player's burst (GET, HEAD, range) into one resolve and one play", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const path = playPath(addon.token);
    const responses = await Promise.all([
      h.call(path, { headers: IP }, O),
      h.call(path, { method: "HEAD", headers: IP }, O),
      h.call(path, { headers: { ...IP, Range: "bytes=0-1" } }, O),
    ]);
    h.setNow(T0 + 10_000);
    responses.push(await h.call(path, { headers: IP }, O));
    for (const r of responses) {
      expect(r.status).toBe(307);
      expect(r.headers.get("Location")).toBe("https://cdn.debrid.example/file.mkv");
    }
    expect(h.integ.resolve).toHaveBeenCalledTimes(1);
    expect(h.repo.events.filter((e) => e.kind === "play")).toHaveLength(1);

    // another viewer (IP) resolves separately; the same viewer after the window resolves again
    await h.call(path, { headers: { "CF-Connecting-IP": "198.51.100.1" } }, O);
    expect(h.integ.resolve).toHaveBeenCalledTimes(2);
    h.setNow(T0 + (PLAY_COALESCE_S + 1) * 1000);
    await h.call(path, { headers: IP }, O);
    expect(h.integ.resolve).toHaveBeenCalledTimes(3);
  });

  it("shares the outcome across isolates through the Cache API", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await h.call(playPath(addon.token), { headers: IP }, O);
    h.newIsolate();
    const res = await h.call(playPath(addon.token), { headers: IP }, O);
    expect(res.headers.get("Location")).toBe("https://cdn.debrid.example/file.mkv");
    expect(h.integ.resolve).toHaveBeenCalledTimes(1);
    expect(h.repo.events.filter((e) => e.kind === "play")).toHaveLength(1);
  });

  it("still coalesces on one isolate without the Cache API (workers.dev)", async () => {
    const h = harness({ edgeCache: false });
    const addon = await seedAddon(h.repo);
    await h.call(playPath(addon.token), { headers: IP }, O);
    await h.call(playPath(addon.token), { headers: IP }, O);
    expect(h.integ.resolve).toHaveBeenCalledTimes(1);
  });

  it("redirects to status videos instead of failing", async () => {
    const cases: [ResolveResult, string][] = [
      [{ status: "downloading", progress: 42 }, STATUS_VIDEOS.downloading],
      [{ status: "error", message: "no", code: "not_cached" }, STATUS_VIDEOS.unavailable],
      [{ status: "error", message: "slow", code: "rate_limited" }, STATUS_VIDEOS.busy],
      [{ status: "error", message: `bad key ${API_KEY}`, code: "auth" }, STATUS_VIDEOS.error],
    ];
    for (const [result, video] of cases) {
      const h = harness();
      h.integ.resolve.mockResolvedValueOnce(result);
      const addon = await seedAddon(h.repo);
      const res = await h.call(playPath(addon.token), {}, O);
      expect(res.status).toBe(307);
      expect(res.headers.get("Location")).toBe(`${O}${video}`);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(h.repo.events.filter((e) => e.kind === "play")).toHaveLength(0);
    }
  });

  it("remembers hashes that failed (7 days) or were blocked (90 days)", async () => {
    const day = 86_400_000;
    const cases: [ResolveErrorCode, number][] = [
      ["failed", FAILED_HASH_TTL_DAYS.failed ?? 0],
      ["blocked", FAILED_HASH_TTL_DAYS.blocked ?? 0],
    ];
    expect(cases.map(([, days]) => days)).toEqual([7, 90]);
    for (const [code, days] of cases) {
      const h = harness();
      h.integ.resolve.mockResolvedValueOnce({ status: "error", message: "dead", code });
      const addon = await seedAddon(h.repo);
      await h.call(playPath(addon.token), { headers: IP }, O);
      expect([...h.repo.failed.values()]).toEqual([
        {
          hash: HASH_A,
          reason: code,
          until: new Date(T0 + days * day).toISOString(),
          at: new Date(T0).toISOString(),
        },
      ]);
    }
  });

  it("does not mark hashes for failures that aren't about the torrent", async () => {
    for (const code of [
      "not_cached",
      "rate_limited",
      "account_limit",
      "auth",
      "no_file",
    ] as const) {
      const h = harness();
      h.integ.resolve.mockResolvedValueOnce({ status: "error", message: "x", code });
      const addon = await seedAddon(h.repo);
      await h.call(playPath(addon.token), {}, O);
      expect(h.repo.failed.size).toBe(0);
    }
    const ok = harness();
    const addon = await seedAddon(ok.repo);
    await ok.call(playPath(addon.token), {}, O);
    expect(ok.repo.failed.size).toBe(0);
    expect(failedHashMark(HASH_A, undefined, T0)).toBeNull();
  });

  it("records failures without the api key and redirects to the error video", async () => {
    const h = harness();
    h.integ.resolve.mockResolvedValueOnce({ status: "error", message: `bad key ${API_KEY}` });
    const addon = await seedAddon(h.repo);
    await h.call(playPath(addon.token), {}, O);
    expect(h.repo.events.find((e) => e.kind === "error")?.detail).toBe("play failed: bad key ***");

    const h2 = harness();
    h2.integ.resolve.mockRejectedValueOnce(new Error(`boom ${API_KEY}`));
    const addon2 = await seedAddon(h2.repo);
    const res = await h2.call(playPath(addon2.token), {}, O);
    expect(res.headers.get("Location")).toBe(`${O}${STATUS_VIDEOS.error}`);
    expect(h2.repo.events.find((e) => e.kind === "error")?.detail).toBe("play failed: boom ***");
  });

  it("hands a token-signed debrid link to the player only: never to events or logs", async () => {
    const link = `https://store-1.cdn.torbox.example/dl/abc?token=${API_KEY}`;
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    try {
      for (const filename of ["Breaking.Bad.S01E02.mkv", null]) {
        const h = harness();
        h.integ.resolve.mockResolvedValueOnce({ status: "ok", url: link, filename });
        const addon = await seedAddon(h.repo);
        const res = await h.call(playPath(addon.token), { headers: IP }, O);
        expect(res.status).toBe(307);
        expect(res.headers.get("Location")).toBe(link);
        const events = JSON.stringify(h.repo.events);
        expect(h.repo.events.some((e) => e.kind === "play")).toBe(true);
        expect(events).not.toContain(API_KEY);
        expect(events).not.toContain("cdn.torbox.example");
      }
      const logged = JSON.stringify(spies.map((s) => s.mock.calls));
      expect(logged).not.toContain(API_KEY);
      expect(logged).not.toContain("cdn.torbox.example");
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it("rejects malformed hashes and unknown tokens", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    expect((await h.call(`/u/${addon.token}/play/xyz/a.mkv`, {}, O)).status).toBe(404);
    expect((await h.call(playPath("y".repeat(43)), {}, O)).status).toBe(404);
    expect(h.integ.resolve).not.toHaveBeenCalled();
  });
});

describe("statusVideoFor", () => {
  it("maps every error code", () => {
    const expected: Record<ResolveErrorCode, keyof typeof STATUS_VIDEOS> = {
      not_cached: "unavailable",
      no_file: "unavailable",
      blocked: "unavailable",
      uncached_limit: "busy",
      account_limit: "busy",
      rate_limited: "busy",
      auth: "error",
      failed: "error",
      provider: "error",
      network: "error",
    };
    for (const [code, video] of Object.entries(expected)) {
      expect(
        statusVideoFor({ status: "error", message: "x", code: code as ResolveErrorCode }),
      ).toBe(video);
    }
    expect(statusVideoFor({ status: "error", message: "x" })).toBe("error");
    expect(statusVideoFor({ status: "downloading", progress: null })).toBe("downloading");
  });
});
