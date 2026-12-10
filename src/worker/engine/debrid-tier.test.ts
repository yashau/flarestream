/**
 * The debrid tier ahead of every profile's sort: in the account's library, then cached, then
 * unknown, then not cached; the profile's own keys order each tier.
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
  it("scores library, cached, unknown, not cached", () => {
    expect(debridTier({ cached: false, inLibrary: true })).toBe(3);
    expect(debridTier({ cached: true })).toBe(2);
    expect(debridTier({ cached: null })).toBe(1);
    expect(debridTier({ cached: false })).toBe(0);
  });

  it("puts library, then cached, then the rest first whatever the sort, sorted within", () => {
    const pool = [
      candidate(`${M}.2160p.BluRay-UNCACHED`, { cached: false }),
      candidate(`${M}.2160p.BluRay-UNKNOWN`, { cached: null }),
      candidate(`${M}.720p.BluRay-CACHED720`, { cached: true }),
      candidate(`${M}.1080p.BluRay-CACHED1080`, { cached: true }),
      inLibrary(candidate(`${M}.720p.BluRay-LIB`, { cached: null })),
    ];
    // the sort doesn't name "cached" at all
    const p = profile({ cachedOnly: false, sort: ["resolution"] });
    expect(titles(applyFilters(pool, p, movieReq, movieMeta))).toEqual([
      `${M}.720p.BluRay-LIB`,
      `${M}.1080p.BluRay-CACHED1080`,
      `${M}.720p.BluRay-CACHED720`,
      `${M}.2160p.BluRay-UNKNOWN`,
      `${M}.2160p.BluRay-UNCACHED`,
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
