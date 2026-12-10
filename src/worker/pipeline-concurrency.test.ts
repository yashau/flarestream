/**
 * Runs one stream search through the REAL engine and integrations (meta → Prowlarr → hash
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
import { makeEnv } from "./routes/test-fakes.ts";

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

const RELEASES = 30;
const hashFor = (i: number) => i.toString(16).padStart(40, "0");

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
    if (host === "prowlarr.example.com" && pathname === "/api/v1/search") {
      // every query returns the same releases, none with a hash: all need resolving
      return json(
        Array.from({ length: RELEASES }, (_, i) => ({
          title: `Breaking.Bad.S01E02.1080p.WEB-DL.x264-GRP${i}`,
          size: 1_000_000_000 + i,
          seeders: 50 + i,
          protocol: "torrent",
          indexer: "idx",
          downloadUrl: `https://prowlarr.example.com/dl/${i}`,
        })),
      );
    }
    if (host === "prowlarr.example.com" && pathname.startsWith("/dl/")) {
      const i = Number(pathname.slice(4));
      return new Response(null, {
        status: 302,
        headers: { location: `magnet:?xt=urn:btih:${hashFor(i)}` },
      });
    }
    if (host === "api.torbox.app" && pathname.endsWith("/torrents/checkcached")) {
      return json({ success: true, error: null, data: [] });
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
    const req: MediaRequest = {
      type: "series",
      rawId: "tt0903747:1:2",
      imdbId: "tt0903747",
      tmdbId: null,
      tvdbId: null,
      season: 1,
      episode: 2,
    };
    const out = await searchStreams({
      addon: ADDON,
      account: { id: "acc1", provider: "torbox", apiKey: "tb-key-123456" },
      req,
      env: makeEnv({ TMDB_API_KEY: "" }),
      deps: { engine, integrations, builtinTemplates: [] },
      origin: "https://flare.example.com",
      useCache: false,
    });
    // every stage really ran
    expect([...net.hosts].sort()).toEqual([
      "api.torbox.app",
      "prowlarr.example.com",
      "v3-cinemeta.strem.io",
    ]);
    expect(out.totalFound).toBe(RELEASES);
    expect(out.warnings).toEqual([]);
    expect(net.peak()).toBe(MAX_OUTBOUND_CONNECTIONS);
  });
});
