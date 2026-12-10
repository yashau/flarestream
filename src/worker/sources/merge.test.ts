import { describe, expect, it } from "vite-plus/test";
import type { SourceResult } from "../core/types.ts";
import { engine } from "../engine/index.ts";
import {
  collapseSameRelease,
  COLLAPSE_SAME_RELEASE,
  mergeSourceResults,
  normalizeTitle,
} from "./merge.ts";
import { titleScore } from "./search.ts";

const score = (t: string) => titleScore(engine.parseRelease(t));
const H = `${"0".repeat(39)}1`;
// the same hash in base32
const H32 = `${"A".repeat(31)}B`;

function r(over: Partial<SourceResult>): SourceResult {
  return {
    infoHash: null,
    title: "Show.S01E02.1080p.WEB-DL.x264-GRP",
    sizeBytes: null,
    seeders: null,
    origin: "idx",
    magnet: null,
    downloadUrl: null,
    ...over,
  };
}

describe("mergeSourceResults", () => {
  it("merges one hash across sources: max seeders, known size, best title, all origins", () => {
    const out = mergeSourceResults(
      [
        { source: "learned", results: [r({ infoHash: H, title: "Show S01E02", seeders: 3 })] },
        {
          source: "zilean:Zilean",
          results: [r({ infoHash: H.toUpperCase(), sizeBytes: 1000, seeders: 1 })],
        },
        {
          source: "torznab:Jackett",
          results: [r({ magnet: `magnet:?xt=urn:btih:${H32}&dn=x`, seeders: null })],
        },
      ],
      score,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      infoHash: H,
      title: "Show.S01E02.1080p.WEB-DL.x264-GRP",
      sizeBytes: 1000,
      seeders: 3,
      origins: ["learned", "zilean:Zilean", "torznab:Jackett"],
      magnet: `magnet:?xt=urn:btih:${H32}&dn=x`,
    });
  });

  it("keeps hashless results apart by title + size until their hash is resolved", () => {
    const out = mergeSourceResults(
      [
        { source: "a", results: [r({ sizeBytes: 5, downloadUrl: "https://x/1" })] },
        { source: "b", results: [r({ sizeBytes: 5, downloadUrl: "https://x/2" })] },
        { source: "b", results: [r({ sizeBytes: 6, downloadUrl: "https://x/3" })] },
      ],
      score,
    );
    expect(out.map((x) => [x.sizeBytes, x.origins])).toEqual([
      [5, ["a", "b"]],
      [6, ["b"]],
    ]);
  });
});

describe("collapseSameRelease", () => {
  const c = (hash: string, over: Partial<SourceResult>, cached: boolean | null = null) => ({
    infoHash: hash,
    result: r(over),
    cached,
  });
  const A = "a".repeat(40);
  const B = "b".repeat(40);
  const C = "c".repeat(40);

  it("is on by default", () => {
    expect(COLLAPSE_SAME_RELEASE).toBe(true);
  });

  it("collapses the same title + size under different hashes, keeping the cached one", () => {
    const out = collapseSameRelease([
      c(A, { title: "Show.S01E02.1080p-GRP", sizeBytes: 100, seeders: 50, origins: ["x"] }),
      c(B, { title: "Show S01E02 1080p GRP", sizeBytes: 100, seeders: 1, origins: ["y"] }, true),
      c(C, { title: "Show.S01E02.1080p-GRP", sizeBytes: 101, seeders: 9 }),
    ]);
    expect(out.map((x) => x.infoHash)).toEqual([B, C]);
    expect(out[0]?.result.origins).toEqual(["y", "x"]);
  });

  it("keeps the most seeded when none is cached", () => {
    const out = collapseSameRelease([
      c(A, { title: "Movie.2020.2160p", sizeBytes: 9, seeders: 2 }),
      c(B, { title: "Movie.2020.2160p", sizeBytes: 9, seeders: 7 }),
    ]);
    expect(out.map((x) => x.infoHash)).toEqual([B]);
  });

  it("never merges different episodes, packs or unknown sizes", () => {
    const items = [
      c(A, { title: "Show.S01E01.1080p-GRP", sizeBytes: 100 }),
      c(B, { title: "Show.S01E02.1080p-GRP", sizeBytes: 100 }),
      c(C, { title: "Show.S01.1080p-GRP", sizeBytes: 100 }),
      c("d".repeat(40), { title: "Show.S01E01.1080p-GRP", sizeBytes: null }),
      c("e".repeat(40), { title: "Show.S01E01.1080p-GRP", sizeBytes: null }),
    ];
    expect(collapseSameRelease(items)).toHaveLength(5);
  });

  it("normalises separators and case only", () => {
    expect(normalizeTitle("Show.S01E02_1080p-GRP")).toBe("show s01e02 1080p grp");
  });
});
