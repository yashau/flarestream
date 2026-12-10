import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import { parseRelease } from "./engine/title.ts";
import { coversEpisode, precacheNext, type PrecacheInput } from "./precache-next.ts";
import {
  fakeEngine,
  HASH_A,
  harness,
  seedAccount,
  seedAddon,
  T0,
  TEST_ORIGIN,
} from "./routes/test-fakes.ts";

const ON: FilterProfile = { ...DEFAULT_FILTERS, precacheNext: true, cachedOnly: false };

async function setup(opts: { filters?: FilterProfile; provider?: "torbox" | "realdebrid" } = {}) {
  const h = harness({ deps: { engine: { ...fakeEngine, parseRelease } } });
  if (opts.provider) await seedAccount(h.repo, { provider: opts.provider });
  const addon = await seedAddon(h.repo, { filters: opts.filters ?? ON });
  const input = (over: Partial<PrecacheInput> = {}): PrecacheInput => ({
    addon,
    repo: h.repo,
    env: h.env,
    deps: h.deps,
    origin: TEST_ORIGIN,
    now: () => T0,
    titleId: "tt0903747",
    season: 1,
    episode: 2,
    release: "Breaking.Bad.S01E02.1080p.WEB-DL",
    underPersonCap: async () => true,
    ...over,
  });
  const uncached = () =>
    h.integ.availability.mockImplementation(
      async (hashes) => new Map(hashes.map((x) => [x, { cached: false }])),
    );
  return { h, addon, input, uncached };
}

describe("coversEpisode", () => {
  it("season packs, complete series and multi-episode releases hold the next episode", () => {
    expect(coversEpisode(parseRelease("Show.S01.1080p.WEB-DL"), 1, 3)).toBe(true);
    expect(coversEpisode(parseRelease("Show.S01E02-E03.1080p"), 1, 3)).toBe(true);
    expect(coversEpisode(parseRelease("Show.S01E02.1080p"), 1, 3)).toBe(false);
    expect(coversEpisode(parseRelease("Show.S02.1080p"), 1, 3)).toBe(false);
  });
});

describe("precacheNext", () => {
  it("does nothing unless the addon switched it on", async () => {
    const { h, input } = await setup({ filters: DEFAULT_FILTERS });
    expect(await precacheNext(input())).toBe("off");
    expect(h.integ.search).not.toHaveBeenCalled();
  });

  it("does nothing when the played pack holds the next episode", async () => {
    const { h, input } = await setup();
    expect(await precacheNext(input({ release: "Breaking.Bad.S01.1080p.WEB-DL" }))).toBe(
      "same-pack",
    );
    expect(h.integ.search).not.toHaveBeenCalled();
  });

  it("does nothing when the next episode's first stream is cached", async () => {
    const { h, input } = await setup();
    expect(await precacheNext(input())).toBe("cached");
    // the search was for episode 3
    expect(h.integ.resolveMeta).toHaveBeenCalledWith(
      expect.objectContaining({ season: 1, episode: 3 }),
    );
    expect(h.integ.resolve).not.toHaveBeenCalled();
  });

  it("queues an uncached TorBox next episode and counts it toward the person's allowance", async () => {
    const { h, input, uncached, addon } = await setup();
    uncached();
    h.integ.resolve.mockResolvedValueOnce({ status: "downloading", progress: null, queued: true });
    expect(await precacheNext(input())).toBe("queued");
    expect(h.integ.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ season: 1, episode: 3, allowUncached: true }),
    );
    expect(h.repo.events.filter((e) => e.kind === "queued")).toEqual([
      expect.objectContaining({ addonId: addon.id, season: 1, episode: 3, imdbId: "tt0903747" }),
    ]);
  });

  it("stays within the person's hourly allowance", async () => {
    const { h, input, uncached } = await setup();
    uncached();
    expect(await precacheNext(input({ underPersonCap: async () => false }))).toBe("person-limit");
    expect(h.integ.resolve).not.toHaveBeenCalled();
  });

  it("reports busy slots / budget as failed, without recording a queued event", async () => {
    const { h, input, uncached } = await setup();
    uncached();
    h.integ.resolve.mockResolvedValueOnce({ status: "error", message: "busy", code: "no_slot" });
    expect(await precacheNext(input())).toBe("failed");
    expect(h.repo.events.filter((e) => e.kind === "queued")).toEqual([]);
  });

  it("never asks Real-Debrid to download", async () => {
    const { h, input } = await setup({ provider: "realdebrid" });
    h.integ.availability.mockImplementation(
      async (hashes) => new Map(hashes.map((x) => [x, { cached: null }])),
    );
    expect(await precacheNext(input())).toBe("unknown");
    expect(h.integ.resolve).not.toHaveBeenCalled();
  });
});

describe("play route", () => {
  it("a play of an episode prepares the next one when switched on", async () => {
    const { h, addon, uncached } = await setup();
    uncached();
    // the play itself resolves fine; the background precache then queues episode 3
    h.integ.resolve
      .mockResolvedValueOnce({
        status: "ok",
        url: "https://cdn.debrid.example/2.mkv",
        filename: "2.mkv",
      })
      .mockResolvedValueOnce({ status: "downloading", progress: null, queued: true });
    await h.call(
      `/u/${addon.token}/play/${HASH_A}/Breaking.Bad.S01E02.1080p?s=1&e=2&m=tt0903747`,
      {},
      TEST_ORIGIN,
    );
    expect(h.integ.resolve).toHaveBeenCalledTimes(2);
    expect(h.integ.resolve).toHaveBeenLastCalledWith(
      expect.objectContaining({ episode: 3, allowUncached: true }),
    );
  });

  it("does nothing after a play when switched off", async () => {
    const { h, addon } = await setup({ filters: DEFAULT_FILTERS });
    await h.call(
      `/u/${addon.token}/play/${HASH_A}/Breaking.Bad.S01E02.1080p?s=1&e=2&m=tt0903747`,
      {},
      TEST_ORIGIN,
    );
    expect(h.integ.resolve).toHaveBeenCalledTimes(1);
    expect(h.integ.search).not.toHaveBeenCalled();
  });
});
