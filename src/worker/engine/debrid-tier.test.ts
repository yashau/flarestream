/**
 * The debrid tier ahead of every profile's sort: cached or in the account's library, then
 * unknown, then not cached; the profile's own keys order each tier ("library" is opt-in).
 */
import { describe, expect, it } from "vite-plus/test";
import type { Candidate, FormatContext } from "../core/types.ts";
import { applyFilters, ruleDropReason } from "./filter.ts";
import { formatStream, LIBRARY_NOTE } from "./format.ts";
import { debridTier } from "./rank.ts";
import { candidate, movieMeta, movieReq, profile, titles } from "./testing.ts";

const M = "Inception.2010";

const inLibrary = (c: Candidate): Candidate => ({ ...c, inLibrary: true });

describe("debrid tier", () => {
  it("scores cached or in the library, unknown, not cached", () => {
    expect(debridTier({ cached: false, inLibrary: true })).toBe(2);
    expect(debridTier({ cached: true })).toBe(2);
    expect(debridTier({ cached: null })).toBe(1);
    expect(debridTier({ cached: false })).toBe(0);
  });

  const pool = () => [
    candidate(`${M}.2160p.BluRay-UNCACHED`, { cached: false }),
    candidate(`${M}.2160p.BluRay-UNKNOWN`, { cached: null }),
    candidate(`${M}.720p.BluRay-CACHED720`, { cached: true }),
    candidate(`${M}.1080p.BluRay-CACHED1080`, { cached: true }),
    inLibrary(candidate(`${M}.720p.BluRay-LIB`, { cached: null })),
  ];

  it("puts cached and library, then the rest first whatever the sort, sorted within", () => {
    // the sort doesn't name "cached" at all; being in the library ranks nothing first
    const p = profile({ cachedOnly: false, sort: ["resolution"] });
    expect(titles(applyFilters(pool(), p, movieReq, movieMeta))).toEqual([
      `${M}.1080p.BluRay-CACHED1080`,
      `${M}.720p.BluRay-CACHED720`,
      `${M}.720p.BluRay-LIB`,
      `${M}.2160p.BluRay-UNKNOWN`,
      `${M}.2160p.BluRay-UNCACHED`,
    ]);
  });

  it("follows the sort: a better cached release outranks a library one", () => {
    const p = profile({ cachedOnly: false, sort: ["cached", "resolution", "source", "size"] });
    const lib = inLibrary(candidate(`${M}.1080p.WEB-DL-LIB`, { cached: true }));
    const uhd = candidate(`${M}.2160p.WEB-DL-UHD`, { cached: true });
    expect(titles(applyFilters([lib, uhd], p, movieReq, movieMeta))).toEqual([
      `${M}.2160p.WEB-DL-UHD`,
      `${M}.1080p.WEB-DL-LIB`,
    ]);
  });

  it("ranks library releases first among cached ones when the sort names library", () => {
    const p = profile({ cachedOnly: false, sort: ["library", "resolution"] });
    expect(titles(applyFilters(pool(), p, movieReq, movieMeta))).toEqual([
      `${M}.720p.BluRay-LIB`,
      `${M}.1080p.BluRay-CACHED1080`,
      `${M}.720p.BluRay-CACHED720`,
      `${M}.2160p.BluRay-UNKNOWN`,
      `${M}.2160p.BluRay-UNCACHED`,
    ]);
    // where the person places it: below resolution, it only breaks resolution ties
    const below = profile({ cachedOnly: false, sort: ["resolution", "library"] });
    expect(titles(applyFilters(pool(), below, movieReq, movieMeta)).slice(0, 3)).toEqual([
      `${M}.1080p.BluRay-CACHED1080`,
      `${M}.720p.BluRay-LIB`,
      `${M}.720p.BluRay-CACHED720`,
    ]);
  });

  it("scores a library torrent the service reports uncached as cached on the cached key", () => {
    const p = profile({ cachedOnly: false, sort: ["cached", "resolution"] });
    const lib = inLibrary(candidate(`${M}.2160p.BluRay-LIB`, { cached: false }));
    const cached = candidate(`${M}.1080p.BluRay-CACHED`, { cached: true });
    expect(titles(applyFilters([cached, lib], p, movieReq, movieMeta))).toEqual([
      `${M}.2160p.BluRay-LIB`,
      `${M}.1080p.BluRay-CACHED`,
    ]);
  });

  it("keeps a library torrent the service reports uncached, also under cachedOnly", () => {
    const lib = inLibrary(candidate(`${M}.1080p.BluRay-LIB`, { cached: false, seeders: 0 }));
    const p = profile({ cachedOnly: true, minSeeders: 5 });
    expect(ruleDropReason(lib, p, movieReq, movieMeta)).toBeNull();
    expect(ruleDropReason({ ...lib, inLibrary: false }, p, movieReq, movieMeta)).toBe("uncached");
  });
});

describe("library marker", () => {
  const ctx: FormatContext = {
    addonName: "FlareStream",
    playUrl: "https://stream.example.com/u/tok/play/abc/x",
    meta: movieMeta,
    req: movieReq,
    debrid: "realdebrid",
  };

  it("counts as cached in the name and adds a library line to the description", () => {
    const s = formatStream(inLibrary(candidate(`${M}.1080p.BluRay`, { cached: null })), ctx);
    expect(s.name).toBe("[RD⚡] FlareStream\n1080p");
    expect(s.description.split("\n")).toContain(LIBRARY_NOTE);
    const reportedUncached = inLibrary(candidate(`${M}.1080p.BluRay`, { cached: false }));
    expect(formatStream(reportedUncached, { ...ctx, debrid: "torbox" }).name).toBe(
      "[TB⚡] FlareStream\n1080p",
    );
  });

  it("leaves other streams unmarked", () => {
    const s = formatStream(candidate(`${M}.1080p.BluRay`, { cached: true }), ctx);
    expect(s.name).toBe("[RD⚡] FlareStream\n1080p");
    expect(s.description).not.toContain(LIBRARY_NOTE);
  });
});
