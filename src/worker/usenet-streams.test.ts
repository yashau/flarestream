import { describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import type {
  ResolveResult,
  StremioStream,
  UsenetPlayTarget,
  UsenetProvider,
  UsenetResult,
} from "./core/types.ts";
import { harness, seedAccount, seedAddon, TEST_ORIGIN } from "./routes/test-fakes.ts";
import { labelUsenet, USENET_NOTE, usenetInsertAt } from "./usenet-streams.ts";

const O = TEST_ORIGIN;
const U1 = "0e4aeffbe9ddd9c97ab571e103343166";
const U2 = "71fa5bde319326eb5d35a61bbf086573";
const nzb = (h: string) => `https://search-api.torbox.app/usenet/download/0/${h}`;
const nzbResult = (hash: string, title: string): UsenetResult => ({
  hash,
  title,
  sizeBytes: 1000,
  nzb: nzb(hash),
  age: "2d",
});

function fakeUsenet(opts: { pro?: boolean; cached?: string[] } = {}) {
  const resolve = vi.fn(async (_t: UsenetPlayTarget): Promise<ResolveResult> => ({
    status: "ok",
    url: "https://cdn.torbox.example/usenet.mkv",
    filename: "Breaking.Bad.S01E02.1080p.mkv",
  }));
  const search = vi.fn(async () => [
    nzbResult(U1, "Breaking.Bad.S01E02.1080p.WEB-DL.NZB"),
    nzbResult(U2, "Breaking.Bad.S01E02.720p.HDTV.NZB"),
    nzbResult("f".repeat(32), "Wrong.Show.S01E02.1080p"),
  ]);
  const checkCached = vi.fn(
    async (hashes: string[]) =>
      new Map(
        hashes
          .filter((h) => (opts.cached ?? [U1]).includes(h))
          .map((h) => [h, [{ id: "9", name: "ep2.mkv", sizeBytes: 900 }]]),
      ),
  );
  const provider: UsenetProvider = {
    enabled: async () => opts.pro ?? true,
    search,
    checkCached,
    resolve,
  };
  return { provider, search, checkCached, resolve };
}

function usenetHarness(u: ReturnType<typeof fakeUsenet>) {
  const h = harness();
  h.deps.integrations = {
    ...h.integ.factories,
    createUsenetProvider: (provider) => (provider === "torbox" ? u.provider : null),
  };
  h.newIsolate();
  return h;
}

const streamPath = (token: string) => `/u/${token}/stream/series/tt0903747:1:2.json`;
const streamsOf = async (res: Response) =>
  ((await res.json()) as { streams: StremioStream[] }).streams;

describe("usenet streams in the stream list", () => {
  it("adds cached, matching NZBs after the cached torrent rows, labelled as Usenet", async () => {
    const u = fakeUsenet();
    const h = usenetHarness(u);
    // the second torrent is not cached: usenet rows go between the two
    h.integ.availability.mockImplementation(
      async (hashes) =>
        new Map(hashes.map((x, i) => [x, i === 0 ? { cached: true } : { cached: false }])),
    );
    const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS, cachedOnly: false } });
    const streams = await streamsOf(await h.call(streamPath(addon.token), {}, O));
    const usenet = streams.filter((s) => s.description.includes(USENET_NOTE));
    expect(usenet).toHaveLength(1);
    expect(streams.indexOf(usenet[0] as StremioStream)).toBe(1);
    expect(usenet[0]?.name).toContain("📰");
    const url = new URL(usenet[0]?.url ?? "");
    expect(url.pathname).toBe(
      `/u/${addon.token}/usenet/${U1}/${encodeURIComponent("Breaking.Bad.S01E02.1080p.WEB-DL.NZB")}`,
    );
    expect(url.searchParams.get("n")).toBe(nzb(U1));
    expect(url.searchParams.get("f")).toBe("9");
    // only matching titles are cache-checked
    expect(u.checkCached).toHaveBeenCalledWith([U1, U2]);
  });

  it("adds nothing for accounts without Usenet (not Pro)", async () => {
    const u = fakeUsenet({ pro: false });
    const h = usenetHarness(u);
    const addon = await seedAddon(h.repo);
    const streams = await streamsOf(await h.call(streamPath(addon.token), {}, O));
    expect(streams.some((s) => s.description.includes(USENET_NOTE))).toBe(false);
    expect(u.search).not.toHaveBeenCalled();
  });

  it("skips Usenet silently for Real-Debrid accounts", async () => {
    const u = fakeUsenet();
    const h = usenetHarness(u);
    await seedAccount(h.repo, { provider: "realdebrid" });
    const addon = await seedAddon(h.repo);
    const streams = await streamsOf(await h.call(streamPath(addon.token), {}, O));
    expect(streams.some((s) => s.description.includes(USENET_NOTE))).toBe(false);
  });

  it("records a failing usenet search as an error event, torrent rows unaffected", async () => {
    const u = fakeUsenet();
    u.search.mockRejectedValueOnce(new Error("TorBox did not respond (timeout)"));
    const h = usenetHarness(u);
    const addon = await seedAddon(h.repo);
    const streams = await streamsOf(await h.call(streamPath(addon.token), {}, O));
    expect(streams.length).toBeGreaterThan(0);
    expect(h.repo.events.filter((e) => e.kind === "error").map((e) => e.detail)).toContain(
      "usenet search failed: TorBox did not respond (timeout)",
    );
  });

  it("reuses a request's cached NZBs from KV", async () => {
    const u = fakeUsenet();
    const h = usenetHarness(u);
    const addon = await seedAddon(h.repo);
    await h.call(streamPath(addon.token), {}, O);
    await h.call(streamPath(addon.token), {}, O);
    expect(u.search).toHaveBeenCalledTimes(1);
  });
});

describe("usenet play route", () => {
  const playPath = (token: string, link = nzb(U1)) =>
    `/u/${token}/usenet/${U1}/Breaking.Bad.S01E02.1080p?n=${encodeURIComponent(link)}&s=1&e=2&f=9&m=tt0903747`;

  it("307-redirects to TorBox's link and records the play", async () => {
    const u = fakeUsenet();
    const h = usenetHarness(u);
    const addon = await seedAddon(h.repo);
    const res = await h.call(
      playPath(addon.token),
      { headers: { "CF-Connecting-IP": "203.0.113.7" } },
      O,
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("Location")).toBe("https://cdn.torbox.example/usenet.mkv");
    expect(u.resolve).toHaveBeenCalledWith(
      expect.objectContaining({
        infoHash: U1,
        nzb: nzb(U1),
        season: 1,
        episode: 2,
        fileId: "9",
        clientIp: "203.0.113.7",
      }),
    );
    expect(h.repo.events.filter((e) => e.kind === "play")).toHaveLength(1);
  });

  it("plays the status video when the item isn't cached", async () => {
    const u = fakeUsenet();
    u.resolve.mockResolvedValueOnce({ status: "error", message: "nope", code: "not_cached" });
    const h = usenetHarness(u);
    const addon = await seedAddon(h.repo);
    const res = await h.call(playPath(addon.token), {}, O);
    expect(res.status).toBe(307);
    expect(res.headers.get("Location")).toMatch(new RegExp(`^${O}/status/`));
  });

  it("404s for NZB links that aren't TorBox's", async () => {
    const u = fakeUsenet();
    const h = usenetHarness(u);
    const addon = await seedAddon(h.repo);
    const res = await h.call(playPath(addon.token, "https://evil.example/a.nzb"), {}, O);
    expect(res.status).toBe(404);
    expect(u.resolve).not.toHaveBeenCalled();
  });
});

describe("usenet helpers", () => {
  it("labels a stream: 📰 in the name, a note line, its own binge group", () => {
    expect(
      labelUsenet({
        name: "FlareStream ⚡\n1080p",
        description: "Show.S01E02.mkv",
        url: "u",
        behaviorHints: { bingeGroup: "flarestream|1080p" },
      }),
    ).toEqual({
      name: "FlareStream ⚡ 📰\n1080p",
      description: `Show.S01E02.mkv\n${USENET_NOTE}`,
      url: "u",
      behaviorHints: { bingeGroup: "usenet|flarestream|1080p" },
    });
  });

  it("inserts after the leading cached rows", () => {
    expect(usenetInsertAt([true, true, false, true])).toBe(2);
    expect(usenetInsertAt([true])).toBe(1);
    expect(usenetInsertAt([null, true])).toBe(0);
    expect(usenetInsertAt([])).toBe(0);
  });
});
