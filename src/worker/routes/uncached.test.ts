import { describe, expect, it } from "vite-plus/test";
import type { AddonStats } from "@shared/api.ts";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import type { Availability, StremioStream } from "../core/types.ts";
import { queuesUncached, UNCACHED_ADDS_PER_PERSON_PER_HOUR } from "../debrid/uncached.ts";
import { engine } from "../engine/index.ts";
import { STATUS_VIDEOS } from "./play.ts";
import { HASH_A, HASH_B, harness, seedAccount, seedAddon, T0, TEST_ORIGIN } from "./test-fakes.ts";

const O = TEST_ORIGIN;
const UNCACHED: FilterProfile = { ...DEFAULT_FILTERS, cachedOnly: false };
const playPath = (token: string) =>
  `/u/${token}/play/${HASH_A}/Breaking.Bad.S01E02.2160p.WEB-DL?s=1&e=2&m=tt0903747`;

describe("uncached policy", () => {
  it("queues uncached only on TorBox with cachedOnly off", () => {
    expect(queuesUncached("torbox", { cachedOnly: false })).toBe(true);
    expect(queuesUncached("torbox", { cachedOnly: true })).toBe(false);
    expect(queuesUncached("realdebrid", { cachedOnly: false })).toBe(false);
  });
});

describe("stream lists with uncached TorBox results", () => {
  // HASH_A is the 2160p release (uncached), HASH_B the 1080p one (cached)
  async function streamHashes(provider: "torbox" | "realdebrid", filters: FilterProfile) {
    const h = harness({ deps: { engine } });
    h.integ.availability.mockImplementation(
      async (hashes: string[]) =>
        new Map<string, Availability>(hashes.map((x) => [x, { cached: x === HASH_B }])),
    );
    await seedAccount(h.repo, { provider });
    const addon = await seedAddon(h.repo, { filters });
    const res = await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, O);
    const body = (await res.json()) as { streams: StremioStream[] };
    return body.streams.map((s) => (s.url.includes(HASH_A) ? "A" : "B"));
  }

  it("lists uncached results after cached ones even when the profile sorts by resolution", async () => {
    expect(await streamHashes("torbox", { ...UNCACHED, sort: ["resolution"] })).toEqual(["B", "A"]);
  });

  it("hides them when cachedOnly is on", async () => {
    expect(await streamHashes("torbox", { ...DEFAULT_FILTERS, sort: ["resolution"] })).toEqual([
      "B",
    ]);
  });

  it("ranks known-cached results first on Real-Debrid too (debrid tiers apply to every addon)", async () => {
    expect(await streamHashes("realdebrid", { ...UNCACHED, sort: ["resolution"] })).toEqual([
      "B",
      "A",
    ]);
  });
});

describe("playing an uncached TorBox result", () => {
  it("queues the download, plays the downloading video and records a queued event", async () => {
    const h = harness();
    h.integ.resolve.mockResolvedValueOnce({ status: "downloading", progress: 0, queued: true });
    const addon = await seedAddon(h.repo, { filters: UNCACHED });
    const res = await h.call(playPath(addon.token), {}, O);
    expect(res.status).toBe(307);
    expect(res.headers.get("Location")).toBe(`${O}${STATUS_VIDEOS.downloading}`);
    expect(h.integ.resolve).toHaveBeenCalledWith(expect.objectContaining({ allowUncached: true }));
    expect(h.repo.events.filter((e) => e.kind === "queued")).toEqual([
      expect.objectContaining({
        imdbId: "tt0903747",
        season: 1,
        episode: 2,
        detail: "Breaking.Bad.S01E02.2160p.WEB-DL",
      }),
    ]);
    const stats = (await (
      await h.call(`/api/addons/${addon.id}/stats?days=7`)
    ).json()) as AddonStats;
    expect(stats.queued).toBe(1);
    expect(stats.totals.plays).toBe(0);
  });

  it("a download already in progress plays the downloading video without counting again", async () => {
    const h = harness();
    h.integ.resolve.mockResolvedValueOnce({ status: "downloading", progress: 40 });
    const addon = await seedAddon(h.repo, { filters: UNCACHED });
    const res = await h.call(playPath(addon.token), {}, O);
    expect(res.headers.get("Location")).toBe(`${O}${STATUS_VIDEOS.downloading40}`);
    expect(h.repo.events.filter((e) => e.kind === "queued")).toHaveLength(0);
  });

  it("never allows uncached adds for cached-only addons or Real-Debrid accounts", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await h.call(playPath(addon.token), {}, O);
    expect(h.integ.resolve.mock.calls[0]).toEqual([
      expect.not.objectContaining({ allowUncached: true }),
    ]);

    const h2 = harness();
    await seedAccount(h2.repo, { provider: "realdebrid" });
    const addon2 = await seedAddon(h2.repo, { filters: UNCACHED });
    await h2.call(playPath(addon2.token), {}, O);
    expect(h2.integ.resolve.mock.calls[0]).toEqual([
      expect.not.objectContaining({ allowUncached: true }),
    ]);
  });

  it(`caps each person at ${UNCACHED_ADDS_PER_PERSON_PER_HOUR} new downloads per hour`, async () => {
    const h = harness();
    const addon = await seedAddon(h.repo, { filters: UNCACHED });
    const at = (msAgo: number) => new Date(T0 - msAgo).toISOString();
    for (let i = 0; i < UNCACHED_ADDS_PER_PERSON_PER_HOUR; i++) {
      // one of them is older than an hour and doesn't count
      await h.repo.insertEvent({
        addonId: addon.id,
        kind: "queued",
        at: at(i === 0 ? 3_601_000 : 60_000),
      });
    }
    // under the cap (4 in the last hour): uncached allowed
    await h.call(playPath(addon.token), { headers: { "CF-Connecting-IP": "192.0.2.1" } }, O);
    expect(h.integ.resolve).toHaveBeenLastCalledWith(
      expect.objectContaining({ allowUncached: true }),
    );

    await h.repo.insertEvent({ addonId: addon.id, kind: "queued", at: at(1000) });
    // at the cap: cached-only resolve; a not-cached answer becomes the hourly-limit video
    h.integ.resolve.mockResolvedValueOnce({
      status: "error",
      message: "Not cached on TorBox",
      code: "not_cached",
    });
    const res = await h.call(
      playPath(addon.token),
      { headers: { "CF-Connecting-IP": "192.0.2.2" } },
      O,
    );
    expect(h.integ.resolve.mock.calls[1]).toEqual([
      expect.not.objectContaining({ allowUncached: true }),
    ]);
    expect(res.headers.get("Location")).toBe(`${O}${STATUS_VIDEOS.hourlyLimit}`);
    expect(h.repo.events.find((e) => e.kind === "error")?.detail).toBe(
      `play failed: this addon reached its limit of ${UNCACHED_ADDS_PER_PERSON_PER_HOUR} new downloads per hour`,
    );

    // cached results still play at the cap
    const ok = await h.call(
      playPath(addon.token),
      { headers: { "CF-Connecting-IP": "192.0.2.3" } },
      O,
    );
    expect(ok.headers.get("Location")).toBe("https://cdn.debrid.example/file.mkv");
  });

  it("busy TorBox slots play the no-slot video; account limits the busy one", async () => {
    const cases = [
      ["no_slot", STATUS_VIDEOS.noSlot],
      ["account_limit", STATUS_VIDEOS.busy],
      ["uncached_limit", STATUS_VIDEOS.busy],
    ] as const;
    for (const [code, video] of cases) {
      const h = harness();
      h.integ.resolve.mockResolvedValueOnce({ status: "error", message: "busy", code });
      const addon = await seedAddon(h.repo, { filters: UNCACHED });
      const res = await h.call(playPath(addon.token), {}, O);
      expect(res.headers.get("Location")).toBe(`${O}${video}`);
    }
  });
});
