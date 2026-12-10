import { describe, expect, it } from "vite-plus/test";
import type { SourceResult } from "../core/types.ts";
import { dedupeResults, searchTitle } from "./source-helpers.ts";

const HASH = "c9e15763f722f23e98a29decdfae341b98d53056";

const result = (over: Partial<SourceResult>): SourceResult => ({
  infoHash: null,
  title: "Breaking.Bad.S01E02.1080p.BluRay.x264-GRP",
  sizeBytes: 1_500_000_000,
  seeders: 10,
  origin: "IndexerA",
  magnet: null,
  downloadUrl: null,
  ...over,
});

describe("searchTitle", () => {
  it("cleans titles for text search", () => {
    expect(searchTitle("Marvel's Agents of S.H.I.E.L.D.")).toBe("Marvel s Agents of S H I E L D");
    expect(searchTitle("Law & Order: SVU")).toBe("Law and Order SVU");
  });
});

describe("dedupeResults", () => {
  it("dedupes by hash (keeping the best seeders) and by title+size", () => {
    const mapped = [
      result({ infoHash: HASH }),
      result({ infoHash: HASH, origin: "IndexerB", seeders: 50 }),
      result({ title: "Breaking.Bad.S01.720p.WEB", sizeBytes: 9_000_000_000, seeders: null }),
    ];
    const deduped = dedupeResults([...mapped, ...mapped]);
    expect(deduped).toHaveLength(2);
    expect(deduped[0]).toMatchObject({ infoHash: HASH, origin: "IndexerA", seeders: 50 });
    expect(deduped[1]).toMatchObject({ title: "Breaking.Bad.S01.720p.WEB" });
  });
});
