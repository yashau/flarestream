/**
 * End to end over the Neagley torrent database answer (neagley-fixture.ts) grown to the size
 * the person saw (288 matching torrents for S01E08): which candidates reach the debrid cache
 * check, how many check requests a search makes, and what the person is shown per
 * resolution. The real TorBox / Premiumize / Real-Debrid clients run over a mocked network.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { PreviewExplainRow, PreviewResult } from "@shared/api.ts";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import { CHECK_REQUESTS_MAX, checkBudget } from "../check-select.ts";
import type { MediaMeta } from "../core/types.ts";
import { clearBudgetMemory } from "../debrid/budget.ts";
import { engine } from "../engine/index.ts";
import { integrations } from "../integrations.ts";
import { json, mockFetch, type RecordedRequest } from "../sources/fetch-mock.ts";
import { createSource } from "../sources/registry.ts";
import type { TorrentDbItem } from "../sources/torrent-db.ts";
import { BLACKTV_DV, BLACKTV_HDR, FRQC_PACK, NEAGLEY_ITEMS, NTB_PACK } from "./neagley-fixture.ts";
import { harness, seedAccount, seedAddon, T0 } from "./test-fakes.ts";

const META: MediaMeta = {
  type: "series",
  imdbId: "tt33539520",
  tmdbId: 1,
  title: "Neagley",
  aliases: [],
  year: 2026,
  seasonEpisodeCounts: { 1: 8 },
  originalLanguage: "en",
};

/** the reporting person's template: cached first, then resolution, source, codec, size */
const PROFILE: FilterProfile = {
  ...DEFAULT_FILTERS,
  sort: ["cached", "resolution", "source", "codec", "size"],
  maxResults: 20,
  maxPerResolution: 5,
};

const GB = 1024 ** 3;
const hashOf = (item: TorrentDbItem) => item.hash ?? "";

/** single-episode S01E08 torrents at one resolution, distinct groups, largest first */
function episodes(res: string, count: number, tag: string, from = 0): TorrentDbItem[] {
  return Array.from({ length: count }, (_, i) => {
    const name = `Neagley.S01E08.${res}.WEB-DL.DDP5.1.H.264-${tag}${from + i}`;
    const size = Math.round((9 - (from + i) / 100) * GB);
    return {
      hash: `${tag.toLowerCase().charCodeAt(0).toString(16)}${(from + i).toString(16).padStart(38, "0")}`,
      name,
      size,
      seeders: 10,
      files: [{ n: `${name}.mkv`, i: 0, s: size, sid: "tt33539520:1:8" }],
    };
  });
}

/**
 * What the database answered for the show (288 torrents match S01E08): the fixture's
 * releases plus single episodes, 2160p 40 in all, 1080p 150, 720p 98. Under a cut of the
 * first 100 by rank, 2160p and 1080p fill it and no 720p reaches the check.
 */
const CROWD: TorrentDbItem[] = [
  ...NEAGLEY_ITEMS,
  ...episodes("2160p", 32, "U"),
  ...episodes("1080p", 150, "F"),
  ...episodes("720p", 98, "S"),
];

type Provider = "torbox" | "premiumize" | "realdebrid";

interface Net {
  /** cache-check requests, each with its number of hashes */
  checks: number[];
}

/** TorBox / Premiumize cache checks answered from `cached`; nothing else is reachable */
function network(items: TorrentDbItem[], cached: (hash: string) => boolean): Net {
  const byHash = new Map(items.map((i) => [hashOf(i), i]));
  const checks: number[] = [];
  mockFetch(async (req: RecordedRequest) => {
    const { host, pathname } = req.url;
    if (host === "api.torbox.app" && pathname.endsWith("/torrents/checkcached")) {
      const hashes = (JSON.parse(req.body ?? "{}") as { hashes: string[] }).hashes;
      checks.push(hashes.length);
      return json({
        success: true,
        data: hashes.filter(cached).map((hash) => ({
          hash,
          files: (byHash.get(hash)?.files ?? []).map((f) => ({ name: f.n, size: f.s })),
        })),
      });
    }
    if (host === "www.premiumize.me" && pathname === "/api/cache/check") {
      const items = new URLSearchParams(req.body ?? "").getAll("items[]");
      checks.push(items.length);
      return json({ status: "success", response: items.map((m) => cached(m.slice(20, 60))) });
    }
    throw new Error(`unexpected request ${req.method} ${host}${pathname}`);
  });
  return { checks };
}

async function preview(
  filters: FilterProfile,
  opts: { provider?: Provider; items?: TorrentDbItem[]; cached?: (hash: string) => boolean } = {},
) {
  const items = opts.items ?? CROWD;
  const net = network(items, opts.cached ?? (() => true));
  const h = harness({ deps: { engine }, indexer: false });
  h.integ.resolveMeta.mockImplementation(async () => META);
  await h.repo.insertSource({
    id: "src-db",
    kind: "torrent-db",
    name: "HashDb",
    enabled: true,
    position: 0,
    config: { url: "https://hashdb.example.com" },
    secretEnc: null,
    keyHint: null,
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
  });
  const dbFetch: typeof fetch = async (input) =>
    (input instanceof Request ? input.url : input.toString()).startsWith(
      "https://hashdb.example.com/v0/torrents?sid=tt33539520",
    )
      ? Response.json({ data: { items, total_items: items.length } })
      : new Response("not found", { status: 404 });
  h.integ.factories.createSource = (spec, ctx) =>
    spec.kind === "torrent-db"
      ? createSource(spec, { ...ctx, fetch: dbFetch })
      : { id: spec.id, search: async () => [] };
  // the real debrid clients (their batching is what is measured)
  h.integ.factories.createDebridProvider = (id, key, deps) =>
    integrations.createDebridProvider(id, key, deps);
  const provider = opts.provider ?? "torbox";
  await seedAccount(h.repo, { provider, maxAddons: provider === "torbox" ? 10 : 1 });
  const addon = await seedAddon(h.repo, { filters });
  const res = await h.call(
    `/api/addons/${addon.id}/preview?type=series&id=tt33539520:1:8&explain=1`,
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as PreviewResult;
  const rows = body.explain?.rows ?? [];
  const reached = rows.filter((r) => !["no-match", "dropped", "prefilter-cap"].includes(r.fate));
  const shown = rows.filter((r) => r.fate === "shown");
  const perRes = (list: PreviewExplainRow[]) =>
    Object.fromEntries(
      ["2160p", "1080p", "720p"].map((r) => [r, list.filter((x) => x.resolution === r).length]),
    );
  return {
    body,
    rows,
    checks: net.checks,
    checkedHashes: net.checks.reduce((a, b) => a + b, 0),
    reachedPerRes: perRes(reached),
    shownPerRes: perRes(shown),
  };
}

const rowOf = (rows: PreviewExplainRow[], item: TorrentDbItem) =>
  rows.find((r) => r.infoHash === hashOf(item));

afterEach(() => {
  vi.unstubAllGlobals();
  clearBudgetMemory();
});

/** every release not sent to the check was left out by a cap of the addon's own, not a quota */
const CAP_CUT =
  /^#\d+ at (2160p|1080p|720p); enough better (\1 releases are checked to fill its 5 places|releases are checked to fill the 20 places)$/;

/** each resolution shows its best ranked releases: the caps cut the ranked list, nothing else */
function expectBestByRank(rows: PreviewExplainRow[]) {
  for (const res of ["2160p", "1080p", "720p"]) {
    const ranked = rows
      .filter((r) => r.resolution === res && r.rank !== null)
      .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
    const shown = ranked.filter((r) => r.fate === "shown");
    expect(shown.length).toBeGreaterThan(0);
    expect(shown).toEqual(ranked.slice(0, shown.length));
  }
}

describe("cache-check selection (Neagley S01E08, 288 torrents)", () => {
  it("checks best first, as many per resolution as its cap can show (TorBox, all cached)", async () => {
    const out = await preview(PROFILE);
    expect(out.checks).toHaveLength(1);
    // five places per resolution, three checked per place for cache misses (2160p: plus
    // the hashed twin of one of its releases, which rides along)
    expect(out.reachedPerRes).toEqual({ "2160p": 16, "1080p": 15, "720p": 15 });
    expect(out.shownPerRes).toEqual({ "2160p": 5, "1080p": 5, "720p": 5 });
    expect(out.body.streams).toHaveLength(15);
    expectBestByRank(out.rows);
    // the packs the person missed reach the check
    for (const pack of [NTB_PACK, BLACKTV_DV, BLACKTV_HDR, FRQC_PACK]) {
      expect(rowOf(out.rows, pack)?.cached).toBe(true);
    }
    const cut = out.rows.filter((r) => r.fate === "prefilter-cap");
    expect(cut.length).toBeGreaterThan(0);
    for (const r of cut) expect(r.detail).toMatch(CAP_CUT);
  });

  it("takes the same releases from a smaller batch (Premiumize, 100 per request)", async () => {
    const out = await preview(PROFILE, { provider: "premiumize" });
    expect(checkBudget("premiumize")).toBe(100);
    expect(out.checks).toEqual([46]);
    expect(out.reachedPerRes).toEqual({ "2160p": 16, "1080p": 15, "720p": 15 });
    expect(out.shownPerRes).toEqual({ "2160p": 5, "1080p": 5, "720p": 5 });
    expectBestByRank(out.rows);
    const cut = out.rows.find((r) => r.fate === "prefilter-cap" && r.resolution === "2160p");
    expect(cut?.detail).toBe(
      "#16 at 2160p; enough better 2160p releases are checked to fill its 5 places",
    );
  });

  it("without a per-resolution cap fills the list from the best resolution, checking no 720p", async () => {
    const out = await preview({ ...PROFILE, maxPerResolution: 0 });
    expect(out.checks).toHaveLength(1);
    expect(out.body.streams).toHaveLength(20);
    expect(out.shownPerRes).toEqual({ "2160p": 20, "1080p": 0, "720p": 0 });
    // the list's 20 places, three checked per place, best first: all 40 2160p (and one
    // twin), then 1080p
    expect(out.reachedPerRes).toEqual({ "2160p": 41, "1080p": 20, "720p": 0 });
    const cut720 = out.rows.find((r) => r.fate === "prefilter-cap" && r.resolution === "720p");
    expect(cut720?.detail).toBe(
      "#1 at 720p; enough better releases are checked to fill the 20 places",
    );
  });

  it("asks once more, best first, for places the uncached left open", async () => {
    // the first twenty 720p torrents are not cached
    const s720 = episodes("720p", 98, "S").map(hashOf);
    const uncached = new Set(s720.slice(0, 20));
    const out = await preview(PROFILE, {
      provider: "premiumize",
      cached: (h) => !uncached.has(h),
    });
    expect(out.checks).toHaveLength(2);
    expect(out.checks.length).toBeLessThanOrEqual(CHECK_REQUESTS_MAX);
    // the second asks only for 720p, the next ones by rank: five open places × the miss factor
    expect(out.checks[1]).toBe(15);
    expect(out.reachedPerRes["720p"]).toBe(30);
    expect(out.shownPerRes).toEqual({ "2160p": 5, "1080p": 5, "720p": 5 });
  });

  it("makes at most two requests however much is uncached", async () => {
    const many = [...CROWD, ...episodes("1080p", 900, "G", 150)];
    for (const provider of ["torbox", "premiumize"] as const) {
      const out = await preview(PROFILE, { provider, items: many, cached: () => false });
      expect(out.checks.length).toBeGreaterThan(0);
      expect(out.checks.length).toBeLessThanOrEqual(CHECK_REQUESTS_MAX);
      expect(Math.max(...out.checks)).toBeLessThanOrEqual(checkBudget(provider));
      expect(out.body.streams).toEqual([]);
      vi.unstubAllGlobals();
    }
  });

  it("sends nothing to a provider without a cache check, and shows the caps' best", async () => {
    const out = await preview(PROFILE, { provider: "realdebrid" });
    expect(out.checks).toEqual([]);
    expect(out.shownPerRes).toEqual({ "2160p": 5, "1080p": 5, "720p": 5 });
  });

  it("serves uncached streams without a second round when cachedOnly is off", async () => {
    const out = await preview(
      { ...PROFILE, cachedOnly: false },
      { provider: "premiumize", cached: () => false },
    );
    expect(out.checks).toEqual([46]);
    expect(out.shownPerRes).toEqual({ "2160p": 5, "1080p": 5, "720p": 5 });
  });
});
