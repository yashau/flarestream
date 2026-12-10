import { describe, expect, it } from "vite-plus/test";
import type { SourceResult } from "../core/types.ts";
import { engine } from "../engine/index.ts";
import { mergeDuplicates, mergeSourceResults, normalizeTitle } from "./merge.ts";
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

  it("prefers an exact size over a rounded one, whichever source came first", () => {
    const out = mergeSourceResults(
      [
        { source: "addon", results: [r({ infoHash: H, sizeBytes: 1.4e9, sizeTolerance: 1.6e8 })] },
        { source: "torznab", results: [r({ infoHash: H, sizeBytes: 1_431_655_765 })] },
      ],
      score,
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.sizeBytes).toBe(1_431_655_765);
    expect(out[0]?.sizeTolerance).toBeUndefined();
  });
});

describe("mergeDuplicates", () => {
  it("merges results that resolved to one hash, keeping every origin", () => {
    const out = mergeDuplicates(
      [
        r({ infoHash: H, origins: ["torznab:A"], seeders: 4 }),
        r({ infoHash: H, origins: ["torznab:B"], seeders: 9, title: "Show S01E02" }),
      ],
      score,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      origins: ["torznab:A", "torznab:B"],
      seeders: 9,
      title: "Show.S01E02.1080p.WEB-DL.x264-GRP",
    });
  });

  it("normalises separators and case only", () => {
    expect(normalizeTitle("Show.S01E02_1080p-GRP")).toBe("show s01e02 1080p grp");
  });
});
