/**
 * Runs one stream search through the REAL engine and integrations (meta → Torznab → hash
 * resolution → TorBox availability) over a mocked network, and records how many fetches
 * are in flight at once. Workers allow 6 simultaneous connections per request; the
 * pipeline must stay at or below MAX_OUTBOUND_CONNECTIONS (5).
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import type { MediaRequest } from "./core/types.ts";
import { engine } from "./engine/index.ts";
import { integrations } from "./integrations.ts";
import { MAX_OUTBOUND_CONNECTIONS } from "./lib/http.ts";
import { searchStreams } from "./pipeline.ts";
import { json, mockFetch, type RecordedRequest } from "./sources/fetch-mock.ts";
import type { AddonRecord } from "./db/repo.ts";
import { MemoryRepo } from "./db/memory-repo.ts";
import { encryptSecret } from "./lib/crypto.ts";
import { makeEnv, TEST_ENCRYPTION_KEY } from "./routes/test-fakes.ts";

const ADDON: AddonRecord = {
  id: "ad1",
  token: "tok_abcdefghijklmnopqrstuvwxyz0123456789ABCDE",
  name: "FlareStream",
  recipient: "Alice",
  note: "",
  enabled: true,
  debridAccountId: "acc1",
  templateId: null,
  filters: { ...DEFAULT_FILTERS, cachedOnly: false },
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
  lastSeenAt: null,
};

const REQ: MediaRequest = {
  type: "series",
  rawId: "tt0903747:1:2",
  imdbId: "tt0903747",
  tmdbId: null,
  tvdbId: null,
  season: 1,
  episode: 2,
};
const RELEASES = 30;
const hashFor = (i: number) => i.toString(16).padStart(40, "0");

const TORZNAB_CAPS =
  '<caps><searching><search available="yes" supportedParams="q"/>' +
  '<tv-search available="yes" supportedParams="q,season,ep,imdbid"/></searching></caps>';
const TORZNAB_RSS = `<rss><channel>${Array.from(
  { length: 10 },
  (_, i) =>
    `<item><title>Breaking.Bad.S01E02.720p.HDTV-T${i}</title><size>${5e8 + i}</size>` +
    `<torznab:attr name="infohash" value="${(0x1000 + i).toString(16).padStart(40, "0")}"/>` +
    `<torznab:attr name="seeders" value="${i}"/></item>`,
).join("")}</channel></rss>`;
const INDEXER_RSS = `<rss><channel>${Array.from(
  { length: RELEASES },
  (_, i) =>
    `<item><title>Breaking.Bad.S01E02.1080p.WEB-DL.x264-GRP${i}</title>` +
    `<size>${1_000_000_000 + i}</size><link>https://indexer.example.com/dl/${i}</link>` +
    `<torznab:attr name="seeders" value="${50 + i}"/></item>`,
).join("")}</channel></rss>`;

const AT = "2026-12-10T00:00:00.000Z";
const BASE = { enabled: true, keyHint: null, createdAt: AT, updatedAt: AT, secretEnc: null };

/** a repo with a Torznab indexer whose releases all need hash resolution */
async function repoWithIndexer(): Promise<MemoryRepo> {
  const repo = new MemoryRepo();
  await repo.insertSource({
    ...BASE,
    id: "s-i",
    kind: "torznab",
    name: "Indexer",
    position: 0,
    config: { url: "https://indexer.example.com/torznab" },
  });
  return repo;
}

function network() {
  let inFlight = 0;
  let peak = 0;
  const hosts = new Set<string>();
  const route = (req: RecordedRequest): Response => {
    const { host, pathname } = req.url;
    hosts.add(host);
    if (host === "v3-cinemeta.strem.io") {
      return json({
        meta: {
          name: "Breaking Bad",
          year: "2008–2013",
          videos: [1, 2, 3, 4, 5, 6, 7].map((episode) => ({ season: 1, episode })),
        },
      });
    }
    if (host === "indexer.example.com" && pathname === "/torznab") {
      if (req.url.searchParams.get("t") === "caps") return new Response(TORZNAB_CAPS);
      // every query returns the same releases, none with a hash: all need resolving
      return new Response(INDEXER_RSS);
    }
    if (host === "indexer.example.com" && pathname.startsWith("/dl/")) {
      const i = Number(pathname.slice(4));
      return new Response(null, {
        status: 302,
        headers: { location: `magnet:?xt=urn:btih:${hashFor(i)}` },
      });
    }
    if (host === "api.torbox.app" && pathname.endsWith("/torrents/checkcached")) {
      return json({ success: true, error: null, data: [] });
    }
    if (host === "api.torbox.app" && pathname.endsWith("/torrents/mylist")) {
      return json({ success: true, data: [] });
    }
    if (host === "jackett.example") {
      if (req.url.searchParams.get("t") === "caps") return new Response(TORZNAB_CAPS);
      return new Response(TORZNAB_RSS);
    }
    if (host === "addon.example") {
      return json({
        streams: [
          { title: "Breaking.Bad.S01E02.2160p.WEB-DL\n👤 9 💾 4 GB", infoHash: hashFor(0) },
        ],
      });
    }
    throw new Error(`unexpected request ${req.method} ${host}${pathname}`);
  };
  mockFetch(async (req) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    try {
      await new Promise((r) => setTimeout(r, 5));
      return route(req);
    } finally {
      inFlight--;
    }
  });
  return { peak: () => peak, hosts };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("pipeline outbound concurrency", () => {
  it(`never has more than ${MAX_OUTBOUND_CONNECTIONS} fetches in flight`, async () => {
    expect(MAX_OUTBOUND_CONNECTIONS).toBeLessThan(6);
    const net = network();
    const req = REQ;
    const out = await searchStreams({
      addon: ADDON,
      account: { id: "acc1", provider: "torbox", apiKey: "tb-key-123456" },
      req,
      env: makeEnv({ TMDB_API_KEY: "" }),
      deps: { engine, integrations, builtinTemplates: [] },
      origin: "https://flare.example.com",
      useCache: false,
      repo: await repoWithIndexer(),
    });
    // every stage really ran
    expect([...net.hosts].sort()).toEqual([
      "api.torbox.app",
      "indexer.example.com",
      "v3-cinemeta.strem.io",
    ]);
    expect(out.totalFound).toBe(RELEASES);
    expect(out.warnings).toEqual([]);
    expect(net.peak()).toBe(MAX_OUTBOUND_CONNECTIONS);
  });

  it("stays within the limit with torznab, addon, library and learned sources too", async () => {
    const net = network();
    const repo = await repoWithIndexer();
    await repo.insertSource({
      ...BASE,
      id: "s-j",
      kind: "torznab",
      name: "Jackett",
      position: 1,
      config: { url: "https://jackett.example/torznab" },
      secretEnc: await encryptSecret("jk-0123456789", TEST_ENCRYPTION_KEY),
    });
    await repo.insertSource({
      ...BASE,
      id: "s-a",
      kind: "stremio-addon",
      name: "Public",
      position: 2,
      config: {},
      secretEnc: await encryptSecret("https://addon.example/manifest.json", TEST_ENCRYPTION_KEY),
    });
    await repo.insertSource({
      ...BASE,
      id: "s-l",
      kind: "debrid-library",
      name: "Library",
      position: 3,
      config: {},
    });
    const out = await searchStreams({
      addon: ADDON,
      account: { id: "acc1", provider: "torbox", apiKey: "tb-key-123456" },
      req: REQ,
      env: makeEnv({ TMDB_API_KEY: "" }),
      deps: { engine, integrations, builtinTemplates: [] },
      origin: "https://flare.example.com",
      useCache: false,
      repo,
    });
    expect([...net.hosts].sort()).toEqual([
      "addon.example",
      "api.torbox.app",
      "indexer.example.com",
      "jackett.example",
      "v3-cinemeta.strem.io",
    ]);
    expect(out.warnings).toEqual([]);
    expect(out.sourceRuns?.map((r) => [r.label, r.count])).toEqual([
      ["learned", 0],
      // four queries (like Jackett's 4 × 10), merged into RELEASES candidates later
      ["torznab:Indexer", RELEASES * 4],
      ["torznab:Jackett", 40],
      ["stremio-addon:Public", 1],
      ["debrid-library:Library", 0],
    ]);
    expect(net.peak()).toBe(MAX_OUTBOUND_CONNECTIONS);
  });
});
