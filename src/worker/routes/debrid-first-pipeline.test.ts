/**
 * End to end through the stream route: what the person's debrid account can play now comes
 * first (cached or in the library, then the rest) whatever the addon's sort, library torrents
 * rank above other cached ones only when the sort names "library", and one release from the
 * debrid library, an indexer and the learned database is one stream.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import type { Availability, SourceResult, StremioStream } from "../core/types.ts";
import { engine } from "../engine/index.ts";
import { LIBRARY_NOTE } from "../engine/format.ts";
import { json, mockFetch } from "../sources/fetch-mock.ts";
import { LEARNED_SOURCE_NAME, LIBRARY_SOURCE_NAME } from "../sources/load.ts";
import { createSource } from "../sources/registry.ts";
import {
  harness,
  INDEXER_SOURCE_ID,
  seedAccount,
  seedAddon,
  T0,
  TEST_ORIGIN,
} from "./test-fakes.ts";

/** in the library; the indexer and the learned database return it too */
const LIB = "1".repeat(40);
/** another torrent of the same release, only in the learned database (cached on TorBox) */
const LIB_TWIN = "2".repeat(40);
/** in the library under a name that doesn't pass the title pre-match; the indexer has it */
const LIB_ODD = "3".repeat(40);
const CACHED = "4".repeat(40);
const UNCACHED = "5".repeat(40);
const SIZE = 1_500_000_000;

const LIB_TITLE = "Breaking.Bad.S01E02.720p.WEB-DL.x264-GRP";

const res = (infoHash: string, title: string): SourceResult => ({
  infoHash,
  title,
  sizeBytes: SIZE,
  seeders: 20,
  origin: "idx",
  magnet: null,
  downloadUrl: null,
});

/** what the configured indexer returns */
const INDEXER: SourceResult[] = [
  res(LIB, "Breaking Bad S01E02 720p WEB-DL x264-GRP"),
  res(LIB_ODD, "Breaking.Bad.S01E02.1080p.HDTV.x264-OTHER"),
  res(CACHED, "Breaking.Bad.S01E02.1080p.WEB-DL.x264-GRP2"),
  res(UNCACHED, "Breaking.Bad.S01E02.2160p.WEB-DL.x265-GRP3"),
];

const AVAILABILITY: Record<string, boolean | null> = {
  // evicted from the service's cache, but finished in the account
  [LIB]: false,
  [LIB_TWIN]: true,
  [LIB_ODD]: null,
  [CACHED]: true,
  [UNCACHED]: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

async function setup(provider: "torbox" | "realdebrid", filters: FilterProfile) {
  // the debrid library is built in: no source row to configure
  const h = harness({ deps: { engine } });
  const at = new Date(T0 - 86_400_000).toISOString();
  await h.repo.learnHashes(
    [LIB, LIB_TWIN].map((infoHash) => ({
      infoHash,
      title: LIB_TITLE,
      sizeBytes: SIZE,
      seeders: 5,
      resolution: "720p",
      source: "webdl",
      codec: "avc",
      group: "GRP",
      origins: ["Old indexer"],
      matches: [{ mediaKey: "imdb:tt0903747", season: 1, episode: 2 }],
    })),
    at,
    at,
  );
  const f = h.integ.factories;
  f.createSource = (spec, ctx) =>
    spec.kind === "learned" || spec.kind === "debrid-library"
      ? createSource(spec, ctx)
      : { id: spec.id, search: async () => INDEXER };
  h.integ.availability.mockImplementation(
    async (hashes) =>
      new Map<string, Availability>(
        hashes.map((x) => [
          x,
          { cached: provider === "torbox" ? (AVAILABILITY[x] ?? null) : null },
        ]),
      ),
  );
  const library = [
    { hash: LIB, name: LIB_TITLE, size: SIZE },
    { hash: LIB_ODD, name: "bb102.mkv", size: SIZE },
  ];
  const calls = mockFetch((req) => {
    if (req.url.pathname.endsWith("/torrents/mylist")) {
      return json({
        success: true,
        data: library.map((i) => ({ ...i, download_finished: true, download_present: true })),
      });
    }
    if (req.url.pathname === "/rest/1.0/torrents") {
      return json(
        library.map((i) => ({
          hash: i.hash,
          filename: i.name,
          bytes: i.size,
          status: "downloaded",
        })),
      );
    }
    return new Response("unexpected", { status: 500 });
  });
  await seedAccount(h.repo, { provider });
  const addon = await seedAddon(h.repo, { filters });
  const res = await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, TEST_ORIGIN);
  const body = (await res.json()) as { streams: StremioStream[] };
  return { body, calls, h };
}

const hashOf = (s: StremioStream) => s.url.split("/play/")[1]?.slice(0, 40);

describe("debrid tiers first, one stream per release", () => {
  // the sort never names "cached": resolution, then source, then size
  const filters: FilterProfile = {
    ...DEFAULT_FILTERS,
    cachedOnly: false,
    sort: ["resolution", "source", "size"],
  };
  // the opt-in key: library torrents first among those the account plays now
  const libraryFirst: FilterProfile = { ...filters, sort: ["library", ...filters.sort] };

  it("TorBox: library torrents follow the sort among cached ones, still marked", async () => {
    const { body } = await setup("torbox", filters);
    // 1080p WEB-DL (cached), 1080p HDTV (library), 720p (library), then uncached
    expect(body.streams.map(hashOf)).toEqual([CACHED, LIB_ODD, LIB, UNCACHED]);
    expect(body.streams[0]?.description).not.toContain(LIBRARY_NOTE);
    expect(body.streams[1]?.description).toContain(LIBRARY_NOTE);
    expect(body.streams[2]?.description).toContain(LIBRARY_NOTE);
  });

  it("TorBox, library key: library, then cached, then uncached; the library release once", async () => {
    const { body, calls } = await setup("torbox", libraryFirst);
    expect(body.streams.map(hashOf)).toEqual([LIB_ODD, LIB, CACHED, UNCACHED]);

    // the library release: one stream from three sources (and its learned twin hidden)
    const lib = body.streams[1];
    expect(lib?.name.split("\n")[0]).toBe("[TB⚡] FlareStream");
    expect(lib?.description).toContain(LIBRARY_NOTE);
    for (const source of [LEARNED_SOURCE_NAME, "Indexer", LIBRARY_SOURCE_NAME]) {
      expect(lib?.description).toContain(source);
    }
    expect(body.streams.map(hashOf)).not.toContain(LIB_TWIN);

    // in the library through its hash alone (its library name matched nothing)
    expect(body.streams[0]?.name.split("\n")[0]).toBe("[TB⚡] FlareStream");
    expect(body.streams[2]?.name.split("\n")[0]).toBe("[TB⚡] FlareStream");
    expect(body.streams[2]?.description).not.toContain(LIBRARY_NOTE);
    expect(body.streams[3]?.name.split("\n")[0]).toBe("[TB⬇️] FlareStream");

    // no extra request for the tier: the library source's one listing call
    expect(calls).toHaveLength(1);
  });

  it("TorBox cached-only: a library torrent the service reports uncached still shows", async () => {
    const { body } = await setup("torbox", { ...filters, cachedOnly: true });
    expect(body.streams.map(hashOf)).toEqual([CACHED, LIB_ODD, LIB]);
  });

  it("Real-Debrid (no availability API): library torrents first, then the rest", async () => {
    const { body, calls } = await setup("realdebrid", filters);
    expect(body.streams.map(hashOf)).toEqual([LIB_ODD, LIB, UNCACHED, CACHED]);
    expect(body.streams[1]?.name.split("\n")[0]).toBe("[RD⚡] FlareStream");
    expect(body.streams[2]?.name.split("\n")[0]).toBe("[RD❓] FlareStream");
    expect(calls.map((c) => c.url.pathname)).toEqual(["/rest/1.0/torrents"]);
  });

  it("is built in: a template that picks only the indexer still knows the library", async () => {
    const { body } = await setup("torbox", { ...libraryFirst, sources: [INDEXER_SOURCE_ID] });
    expect(body.streams.map(hashOf)).toEqual([LIB_ODD, LIB, CACHED, UNCACHED]);
    expect(body.streams[1]?.description).toContain(LIBRARY_SOURCE_NAME);
  });
});
