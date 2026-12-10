import { describe, expect, it } from "vite-plus/test";
import type { DebridFile, SourceResult } from "../core/types.ts";
import { engine } from "../engine/index.ts";
import {
  collapseSameRelease,
  COLLAPSE_SAME_RELEASE,
  editions,
  sameRelease,
} from "./same-release.ts";
import { readDisplaySize, sizeFields } from "./size.ts";

const hash = (n: number) => n.toString(16).padStart(40, "0");
let next = 1;

function c(
  title: string,
  size: number | string | null,
  over: Partial<SourceResult> = {},
  cached: boolean | null = null,
  file?: DebridFile,
) {
  const sized =
    typeof size === "string"
      ? sizeFields(readDisplaySize(size.split(" ")[0] ?? "", size.split(" ")[1] ?? ""))
      : { sizeBytes: size };
  const result: SourceResult = {
    infoHash: null,
    title,
    seeders: null,
    origin: "idx",
    magnet: null,
    downloadUrl: null,
    ...sized,
    ...over,
  };
  return { infoHash: hash(next++), result, parsed: engine.parseRelease(title), cached, file };
}

const GiB14 = Math.round(1.4 * 1024 ** 3);

describe("collapseSameRelease: same release", () => {
  it("is on by default", () => {
    expect(COLLAPSE_SAME_RELEASE).toBe(true);
  });

  it("collapses site decorations and file extensions of one release", () => {
    const items = [
      c("Show.S01E02.1080p.WEB.h264-GRP[eztv]", 1000, { origins: ["eztv"] }),
      c("Show S01E02 1080p WEB h264-GRP", 1000, { origins: ["torznab"] }),
      c("www.Torrenting.com - Show.S01E02.1080p.WEB.h264-GRP.mkv", 1000, { origins: ["x"] }),
      c("Show.S01E02.1080p.WEB.h264-GRP [rarbg]", 1000, { origins: ["y"] }),
    ];
    const out = collapseSameRelease(items);
    expect(out).toHaveLength(1);
    expect(out[0]?.result.origins).toEqual(["eztv", "torznab", "x", "y"]);
  });

  it("matches an exact size with a rounded one (GB written for GiB)", () => {
    const out = collapseSameRelease([
      c("Movie Title (2020) [1080p] [BluRay] [YTS.MX]", "1.4 GB", { origins: ["addon"] }),
      c("Movie.Title.2020.1080p.BluRay.x264.AAC5.1-[YTS.MX]", GiB14, { origins: ["yts"] }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]?.result.origins).toEqual(["addon", "yts"]);
    // the more informative title wins
    expect(out[0]?.result.title).toBe("Movie.Title.2020.1080p.BluRay.x264.AAC5.1-[YTS.MX]");
    expect(out[0]?.parsed.codec).toBe("avc");
  });

  it("keeps sizes apart that disagree beyond the rounding", () => {
    const a = c("Movie.2020.1080p.BluRay.x264-GRP", "1.4 GB");
    const b = c("Movie.2020.1080p.BluRay.x264-GRP", 1_600_000_000);
    const d = c("Movie.2020.1080p.BluRay.x264-GRP", 1_400_000_001);
    const e = c("Movie.2020.1080p.BluRay.x264-GRP", 1_400_000_000);
    expect(sameRelease(a, b)).toBe(false);
    // two exact sizes must be equal
    expect(sameRelease(d, e)).toBe(false);
    expect(collapseSameRelease([a, b, d, e])).toHaveLength(3);
  });

  it("keeps the torrent already in the account over a cached one", () => {
    const lib = { ...c("Show S01E02 1080p GRP", 100, { seeders: 1 }, null), inLibrary: true };
    const cached = { ...c("Show.S01E02.1080p-GRP", 100, { seeders: 50 }, true), inLibrary: false };
    const out = collapseSameRelease([cached, lib]);
    expect(out.map((x) => x.infoHash)).toEqual([lib.infoHash]);
    expect(out[0]?.inLibrary).toBe(true);
  });

  it("keeps the cached one, else the most seeded, with the most seeders seen", () => {
    const out = collapseSameRelease([
      c("Show.S01E02.1080p-GRP", 100, { seeders: 50 }),
      c("Show S01E02 1080p GRP", 100, { seeders: 1 }, true),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]?.cached).toBe(true);
    expect(out[0]?.result.seeders).toBe(50);
    const seeded = collapseSameRelease([
      c("Movie.2020.2160p", 9, { seeders: 2 }),
      c("Movie.2020.2160p", 9, { seeders: 7 }),
    ]);
    expect(seeded.map((x) => x.result.seeders)).toEqual([7]);
  });

  it.each([
    ["different episodes", "Show.S01E01.1080p-GRP", "Show.S01E02.1080p-GRP"],
    ["pack vs single", "Show.S01.1080p.WEB-GRP", "Show.S01E01.1080p.WEB-GRP"],
    ["different seasons", "Show.S01.1080p-GRP", "Show.S02.1080p-GRP"],
    ["different groups", "Movie.2020.1080p.BluRay.x264-AAA", "Movie.2020.1080p.BluRay.x264-BBB"],
    ["different resolutions", "Movie.2020.1080p.BluRay-GRP", "Movie.2020.720p.BluRay-GRP"],
    ["different sources", "Movie.2020.1080p.BluRay-GRP", "Movie.2020.1080p.WEB-DL-GRP"],
    ["different codecs", "Movie.2020.1080p.x264-GRP", "Movie.2020.1080p.x265-GRP"],
    ["different visual tags", "Movie.2020.1080p.x265-GRP", "Movie.2020.1080p.10bit.x265-GRP"],
    ["PROPER vs original", "Show.S01E02.1080p.WEB-GRP", "Show.S01E02.PROPER.1080p.WEB-GRP"],
    ["Extended vs theatrical", "Movie.2020.1080p-GRP", "Movie.2020.Extended.1080p-GRP"],
    ["different years", "Movie.2019.1080p-GRP", "Movie.2020.1080p-GRP"],
    ["different titles", "Movie.One.2020.1080p-GRP", "Movie.Two.2020.1080p-GRP"],
  ])("never merges %s, even with equal sizes", (_, a, b) => {
    expect(collapseSameRelease([c(a, 100), c(b, 100)])).toHaveLength(2);
    expect(collapseSameRelease([c(a, "1.4 GB"), c(b, GiB14)])).toHaveLength(2);
  });

  it("never merges unknown sizes", () => {
    const t = "Show.S01E01.1080p-GRP";
    expect(collapseSameRelease([c(t, null), c(t, null), c(t, 100)])).toHaveLength(3);
  });

  it("lets a missing group match only on exact equal sizes", () => {
    const named = "Movie.2020.1080p.BluRay.x264-GRP";
    const bare = "Movie 2020 1080p BluRay x264";
    expect(collapseSameRelease([c(named, 100), c(bare, 100)])).toHaveLength(1);
    expect(collapseSameRelease([c(named, GiB14), c(bare, "1.4 GB")])).toHaveLength(2);
  });

  it("reads edition markers", () => {
    expect(editions("Movie.2020.Directors.Cut.REPACK.1080p")).toEqual(["repack", "directors"]);
    expect(editions("Movie.2020.1080p.x264-GRP")).toEqual([]);
  });
});

describe("collapseSameRelease: same file", () => {
  const file = (name: string, sizeBytes: number): DebridFile => ({ id: "1", name, sizeBytes });

  it("merges a pack and a single whose chosen file is byte-identical, keeping the cached", () => {
    const ep = file("Show.S01.1080p.WEB-GRP/Show.S01E02.1080p.WEB-GRP.mkv", 1_234_567);
    const pack = c("Show.S01.1080p.WEB-GRP", 9e9, { origins: ["a"], seeders: 3 }, true, ep);
    const single = c(
      "Show.S01E02.1080p.WEB-GRP",
      1_234_600,
      { origins: ["b"], seeders: 40 },
      true,
      file("show.s01e02.1080p.web-grp.mkv", 1_234_567),
    );
    const out = collapseSameRelease([single, pack]);
    expect(out).toHaveLength(1);
    expect(out[0]?.infoHash).toBe(single.infoHash);
    expect(out[0]?.result.title).toBe("Show.S01E02.1080p.WEB-GRP");
    expect(out[0]?.result.origins).toEqual(["b", "a"]);
    const uncachedSingle = { ...single, cached: false };
    const kept = collapseSameRelease([uncachedSingle, pack]);
    expect(kept.map((x) => x.infoHash)).toEqual([pack.infoHash]);
    // a pack keeps its own title: the file is the same, the torrent is not
    expect(kept[0]?.parsed.isPack).toBe(true);
  });

  it("keeps a pack and a single apart when the chosen files differ", () => {
    const pack = c("Show.S01.1080p.WEB-GRP", 9e9, {}, true, file("Show.S01E02.mkv", 1_000));
    const single = c("Show.S01E02.1080p.WEB-GRP", 2e9, {}, true, file("Show.S01E02.mkv", 1_001));
    const other = c("Show.S01E02.1080p.WEB-GRP", 2.1e9, {}, true, file("Other.mkv", 1_000));
    expect(collapseSameRelease([pack, single, other])).toHaveLength(3);
  });
});
