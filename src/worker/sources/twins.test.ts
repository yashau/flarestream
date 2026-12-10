import { describe, expect, it } from "vite-plus/test";
import type { SourceResult } from "../core/types.ts";
import { engine } from "../engine/index.ts";
import { poolWithTwins, preCollapse } from "./twins.ts";

function c(
  id: string,
  title: string,
  over: Partial<SourceResult> = {},
  cached: boolean | null = null,
) {
  const result: SourceResult = {
    infoHash: null,
    title,
    sizeBytes: 1000,
    seeders: 1,
    origin: "idx",
    magnet: null,
    downloadUrl: null,
    ...over,
  };
  return { infoHash: id, result, parsed: engine.parseRelease(title), cached };
}

const h = (n: number) => String(n).repeat(40);
const ids = (list: { infoHash: string }[]) => list.map((x) => x.infoHash);

describe("preCollapse", () => {
  it("lets each release take one slot of the cap; hashed twins come along for free", () => {
    const items = [
      c(h(1), "Show.S01E02.1080p.WEB-GRP", { seeders: 9 }),
      c("pending:1", "Show S01E02 1080p WEB GRP [eztv]", { seeders: 3 }),
      c(h(2), "Show.S01E02.1080p.WEB-GRP.mkv", { seeders: 5 }),
      c(h(3), "Show.S01E02.720p.WEB-GRP"),
      c(h(4), "Show.S01E02.2160p.WEB-GRP"),
    ];
    // a cap of 2: without the collapse the duplicates would fill it
    const out = preCollapse(items, (kept) => kept.slice(0, 2));
    expect(ids(out)).toEqual([h(1), h(2), h(3)]);
    // the kept one carries what its twins knew
    expect(out[0]?.result.seeders).toBe(9);
  });
});

describe("poolWithTwins", () => {
  const a = c(h(1), "Movie.2020.1080p-GRP", { origins: ["x", "y"] });
  const a2 = c(h(2), "Movie.2020.1080p-GRP.mkv", { origins: ["y"] });
  const a3 = c(h(3), "Movie 2020 1080p GRP", { origins: ["x"] }, false);
  const b = c(h(5), "Movie.2020.720p-GRP");

  it("follows each kept item with its allowed twins under one group, within the cap", () => {
    const groups = [[a, a2, a3], [b]];
    const out = poolWithTwins(groups, [a, b], (t) => t.cached !== false, 10);
    expect(out.map((e) => [e.item.infoHash, e.group])).toEqual([
      [h(1), 0],
      [h(2), 0],
      [h(5), 1],
    ]);
    // a twin stands in for the whole release
    expect(out[1]?.item.result.origins).toEqual(["x", "y"]);
    // distinct releases first: no room left for twins
    expect(poolWithTwins(groups, [a, b], () => true, 2).map((e) => e.item.infoHash)).toEqual([
      h(1),
      h(5),
    ]);
  });
});
