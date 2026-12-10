import { describe, expect, it } from "vite-plus/test";
import type { FilterProfile } from "@shared/filters.ts";
import type { MediaMeta } from "../core/types.ts";
import { applyFilters, ruleDropReason } from "./filter.ts";
import {
  candidate,
  episodeReq,
  GB,
  movieMeta,
  movieReq,
  profile,
  showMeta,
  titles,
} from "./testing.ts";

const M = "Inception.2010";

describe("applyFilters: hdrMode", () => {
  const pool = () => [
    candidate(`${M}.2160p.WEB-DL.DV.x265`),
    candidate(`${M}.2160p.BluRay.DV.HDR10.x265`),
    candidate(`${M}.2160p.WEB-DL.DV.HDR10+.x265`),
    candidate(`${M}.2160p.WEB-DL.HDR10.x265`),
    candidate(`${M}.2160p.WEB-DL.HDR.x265`),
    candidate(`${M}.2160p.HDTV.HLG.x265`),
    candidate(`${M}.1080p.BluRay.x264`),
  ];
  const run = (hdrMode: "any" | "no-dv-only" | "no-dv" | "sdr-only") =>
    titles(applyFilters(pool(), profile({ hdrMode, sort: ["seeders"] }), movieReq, movieMeta));

  it("any keeps everything", () => {
    expect(run("any")).toHaveLength(7);
  });
  it("no-dv-only drops DV without an HDR10/HDR10+ layer but keeps hybrids", () => {
    expect(run("no-dv-only")).toEqual([
      `${M}.2160p.BluRay.DV.HDR10.x265`,
      `${M}.2160p.WEB-DL.DV.HDR10+.x265`,
      `${M}.2160p.WEB-DL.HDR10.x265`,
      `${M}.2160p.WEB-DL.HDR.x265`,
      `${M}.2160p.HDTV.HLG.x265`,
      `${M}.1080p.BluRay.x264`,
    ]);
  });
  it("no-dv drops anything Dolby Vision", () => {
    expect(run("no-dv")).toEqual([
      `${M}.2160p.WEB-DL.HDR10.x265`,
      `${M}.2160p.WEB-DL.HDR.x265`,
      `${M}.2160p.HDTV.HLG.x265`,
      `${M}.1080p.BluRay.x264`,
    ]);
  });
  it("sdr-only drops DV, HDR, HDR10, HDR10+ and HLG", () => {
    expect(run("sdr-only")).toEqual([`${M}.1080p.BluRay.x264`]);
  });
});

describe("applyFilters: cachedOnly", () => {
  const pool = () => [
    candidate(`${M}.1080p.BluRay.x264-A`, { cached: true }),
    candidate(`${M}.1080p.BluRay.x264-B`, { cached: null }),
    candidate(`${M}.1080p.BluRay.x264-C`, { cached: false }),
  ];
  it("drops cached === false but keeps unknown (null)", () => {
    const out = applyFilters(pool(), profile({ cachedOnly: true }), movieReq, movieMeta);
    expect(titles(out)).toEqual([`${M}.1080p.BluRay.x264-A`, `${M}.1080p.BluRay.x264-B`]);
  });
  it("keeps everything when off, ranking cached > unknown > uncached", () => {
    const shuffled = pool().reverse();
    const out = applyFilters(shuffled, profile({ sort: ["cached"] }), movieReq, movieMeta);
    expect(titles(out)).toEqual([
      `${M}.1080p.BluRay.x264-A`,
      `${M}.1080p.BluRay.x264-B`,
      `${M}.1080p.BluRay.x264-C`,
    ]);
  });
});

describe("applyFilters: season packs", () => {
  const pool = () => [
    candidate("Breaking.Bad.S01E02.1080p.WEB.x264", { sizeGb: 1.5 }),
    candidate("Breaking.Bad.S01.1080p.WEB.x264", { sizeGb: 10 }),
    candidate("Breaking.Bad.S01-S05.1080p.WEB.x264", { sizeGb: 60 }),
    candidate("Breaking.Bad.S02.1080p.WEB.x264", { sizeGb: 10 }),
  ];
  const req = episodeReq(1, 2);
  it("include keeps singles and packs that cover the episode", () => {
    const out = applyFilters(pool(), profile({ sort: ["resolution"] }), req, showMeta);
    expect(titles(out)).toEqual([
      "Breaking.Bad.S01E02.1080p.WEB.x264",
      "Breaking.Bad.S01.1080p.WEB.x264",
      "Breaking.Bad.S01-S05.1080p.WEB.x264",
    ]);
  });
  it("prefer ranks packs above singles at equal keys", () => {
    const p = profile({ seasonPacks: "prefer", sort: ["resolution"] });
    expect(titles(applyFilters(pool(), p, req, showMeta))).toEqual([
      "Breaking.Bad.S01.1080p.WEB.x264",
      "Breaking.Bad.S01-S05.1080p.WEB.x264",
      "Breaking.Bad.S01E02.1080p.WEB.x264",
    ]);
  });
  it("exclude drops packs", () => {
    const p = profile({ seasonPacks: "exclude" });
    expect(titles(applyFilters(pool(), p, req, showMeta))).toEqual([
      "Breaking.Bad.S01E02.1080p.WEB.x264",
    ]);
  });
  it("drops packs without the requested season and keeps season-less complete packs", () => {
    const packs = [
      candidate("Breaking.Bad.S02-S05.1080p.WEB.x264"),
      candidate("Breaking.Bad.Complete.Series.S02-S05.1080p.WEB.x264"),
      candidate("Breaking.Bad.COMPLETE.1080p.WEB.x264"),
      candidate("Breaking.Bad.The.Complete.Series.720p.WEB.x264"),
    ];
    const p = profile({ sort: ["resolution"] });
    expect(titles(applyFilters(packs, p, req, showMeta))).toEqual([
      "Breaking.Bad.COMPLETE.1080p.WEB.x264",
      "Breaking.Bad.The.Complete.Series.720p.WEB.x264",
    ]);
  });
});

describe("applyFilters: size bounds", () => {
  it("applies movie bounds to movies", () => {
    const pool = [
      candidate(`${M}.1080p.BluRay.x264-SMALL`, { sizeGb: 0.7 }),
      candidate(`${M}.1080p.BluRay.x264-MID`, { sizeGb: 8 }),
      candidate(`${M}.1080p.BluRay.x264-HUGE`, { sizeGb: 80 }),
      candidate(`${M}.1080p.BluRay.x264-NOSIZE`, { sizeGb: null }),
    ];
    const p = profile({ movieSizeGb: { min: 1, max: 40 }, episodeSizeGb: { min: 50, max: 60 } });
    expect(titles(applyFilters(pool, p, movieReq, movieMeta))).toEqual([
      `${M}.1080p.BluRay.x264-MID`,
      `${M}.1080p.BluRay.x264-NOSIZE`,
    ]);
  });
  it("applies episode bounds to single episodes and skips packs without episode counts", () => {
    const pool = [
      candidate("Breaking.Bad.S01E02.1080p.WEB-BIG", { sizeGb: 6 }),
      candidate("Breaking.Bad.S01E02.1080p.WEB-OK", { sizeGb: 1 }),
      candidate("Breaking.Bad.S01.1080p.WEB-PACK", { sizeGb: 40 }),
    ];
    const p = profile({
      sort: ["seeders"],
      episodeSizeGb: { min: null, max: 2 },
      movieSizeGb: { min: 100, max: null },
    });
    expect(titles(applyFilters(pool, p, episodeReq(1, 2), showMeta))).toEqual([
      "Breaking.Bad.S01E02.1080p.WEB-OK",
      "Breaking.Bad.S01.1080p.WEB-PACK",
    ]);
  });
  it("estimates per-episode pack size from seasonEpisodeCounts", () => {
    const meta: MediaMeta = { ...showMeta, seasonEpisodeCounts: { 1: 7, 2: 13 } };
    const pool = [
      candidate("Breaking.Bad.S01.1080p.WEB-FAT", { sizeGb: 35 }), // 5 GB / episode
      candidate("Breaking.Bad.S01.1080p.WEB-LEAN", { sizeGb: 7 }), // 1 GB / episode
      candidate("Breaking.Bad.S01-S02.1080p.WEB-DUO", { sizeGb: 30 }), // 1.5 GB / episode
    ];
    const p = profile({ episodeSizeGb: { min: null, max: 2 } });
    expect(titles(applyFilters(pool, p, episodeReq(1, 2), meta))).toEqual([
      "Breaking.Bad.S01-S02.1080p.WEB-DUO",
      "Breaking.Bad.S01.1080p.WEB-LEAN",
    ]);
  });
  it("uses the selected file size for packs when known", () => {
    const file = { id: "1", name: "Breaking.Bad.S01E02.mkv", sizeBytes: 5 * GB };
    const pool = [candidate("Breaking.Bad.S01.1080p.WEB-PACK", { sizeGb: 20, file })];
    const p = profile({ episodeSizeGb: { min: null, max: 2 } });
    expect(applyFilters(pool, p, episodeReq(1, 2), showMeta)).toEqual([]);
  });
});

describe("applyFilters: rules", () => {
  it("drops extras, unlisted resolutions and excluded tags", () => {
    const pool = [
      candidate(`${M}.1080p.BluRay.x264.Sample`),
      candidate(`${M}.480p.DVDRip.XviD`),
      candidate(`${M}.1080p.HDCAM.x264`),
      candidate(`${M}.1080p.WEB-DL.AV1`),
      candidate(`${M}.1080p.BluRay.Half-SBS.x264`),
      candidate(`${M}.1080p.BluRay.DTS.x264`),
      candidate(`${M}.1080p.BluRay.x264.KEEP`),
    ];
    const p = profile({
      resolutions: ["1080p"],
      excludeSources: ["cam"],
      excludeCodecs: ["av1"],
      excludeVisual: ["3d"],
      excludeAudio: ["dts"],
    });
    expect(titles(applyFilters(pool, p, movieReq, movieMeta))).toEqual([
      `${M}.1080p.BluRay.x264.KEEP`,
    ]);
  });
  it("drops releases that don't match the request", () => {
    const pool = [candidate("Interstellar.2014.1080p.BluRay"), candidate(`${M}.1080p.BluRay`)];
    expect(titles(applyFilters(pool, profile(), movieReq, movieMeta))).toEqual([
      `${M}.1080p.BluRay`,
    ]);
  });
  it("applies keywords case-insensitively", () => {
    const pool = [
      candidate(`${M}.1080p.BluRay.x264-YIFY`),
      candidate(`${M}.1080p.BluRay.x264-SPARKS`),
      candidate(`${M}.1080p.WEB.x264-NTb`),
    ];
    const p = profile({ requireKeywords: ["bluray"], excludeKeywords: ["yify"] });
    expect(titles(applyFilters(pool, p, movieReq, movieMeta))).toEqual([
      `${M}.1080p.BluRay.x264-SPARKS`,
    ]);
  });
  it("enforces minSeeders except for cached releases and unknown counts", () => {
    const pool = [
      candidate(`${M}.1080p.BluRay-A`, { seeders: 1, cached: false }),
      candidate(`${M}.1080p.BluRay-B`, { seeders: 1, cached: true }),
      candidate(`${M}.1080p.BluRay-C`, { seeders: null, cached: null }),
      candidate(`${M}.1080p.BluRay-D`, { seeders: 50, cached: false }),
    ];
    const p = profile({ minSeeders: 5, sort: ["seeders"] });
    // debrid tier first (cached, unknown, not cached), then seeders
    expect(titles(applyFilters(pool, p, movieReq, movieMeta))).toEqual([
      `${M}.1080p.BluRay-B`,
      `${M}.1080p.BluRay-C`,
      `${M}.1080p.BluRay-D`,
    ]);
  });
  it("dedupes by info hash (case-insensitive), keeping the best-seeded copy", () => {
    const hash = "ab".repeat(20);
    const pool = [
      candidate(`${M}.1080p.BluRay-X`, { hash, seeders: 3 }),
      candidate(`${M}.1080p.BluRay-Y`, { hash: hash.toUpperCase(), seeders: 30 }),
    ];
    expect(titles(applyFilters(pool, profile(), movieReq, movieMeta))).toEqual([
      `${M}.1080p.BluRay-Y`,
    ]);
  });
});

describe("applyFilters: ranking", () => {
  it("orders by resolution, then source", () => {
    const pool = [
      candidate(`${M}.720p.BluRay.x264`),
      candidate(`${M}.1080p.WEB-DL.x264`),
      candidate(`${M}.2160p.WEB-DL.x265`),
      candidate(`${M}.1080p.BluRay.REMUX.AVC`),
      candidate(`${M}.1080p.BluRay.x264`),
    ];
    const out = applyFilters(
      pool,
      profile({ sort: ["resolution", "source"] }),
      movieReq,
      movieMeta,
    );
    expect(titles(out)).toEqual([
      `${M}.2160p.WEB-DL.x265`,
      `${M}.1080p.BluRay.REMUX.AVC`,
      `${M}.1080p.BluRay.x264`,
      `${M}.1080p.WEB-DL.x264`,
      `${M}.720p.BluRay.x264`,
    ]);
  });
  it("prefers HDR/DV over SDR only when preferHdr", () => {
    const pool = () => [
      candidate(`${M}.2160p.WEB-DL.x265-SDR`),
      candidate(`${M}.2160p.WEB-DL.HDR10.x265`),
      candidate(`${M}.2160p.WEB-DL.DV.HDR10.x265`),
    ];
    const on = applyFilters(pool(), profile({ sort: ["visual"] }), movieReq, movieMeta);
    expect(titles(on)).toEqual([
      `${M}.2160p.WEB-DL.DV.HDR10.x265`,
      `${M}.2160p.WEB-DL.HDR10.x265`,
      `${M}.2160p.WEB-DL.x265-SDR`,
    ]);
    const off = applyFilters(
      pool(),
      profile({ sort: ["visual"], preferHdr: false }),
      movieReq,
      movieMeta,
    );
    expect(titles(off)).toEqual(titles(pool()));
  });
  it("ranks codecs av1/hevc > avc > others, then audio richness", () => {
    const pool = [
      candidate(`${M}.1080p.BluRay.XviD`),
      candidate(`${M}.1080p.BluRay.x264`),
      candidate(`${M}.1080p.BluRay.x265.AAC`),
      candidate(`${M}.1080p.BluRay.x265.TrueHD.7.1.Atmos`),
    ];
    const out = applyFilters(pool, profile({ sort: ["codec", "audio"] }), movieReq, movieMeta);
    expect(titles(out)).toEqual([
      `${M}.1080p.BluRay.x265.TrueHD.7.1.Atmos`,
      `${M}.1080p.BluRay.x265.AAC`,
      `${M}.1080p.BluRay.x264`,
      `${M}.1080p.BluRay.XviD`,
    ]);
  });
  it("ranks size larger first and seeders higher first", () => {
    const pool = [
      candidate(`${M}.1080p-S`, { sizeGb: 2, seeders: 100 }),
      candidate(`${M}.1080p-L`, { sizeGb: 9, seeders: 1 }),
      candidate(`${M}.1080p-M`, { sizeGb: 5, seeders: 50 }),
    ];
    expect(titles(applyFilters(pool, profile({ sort: ["size"] }), movieReq, movieMeta))).toEqual([
      `${M}.1080p-L`,
      `${M}.1080p-M`,
      `${M}.1080p-S`,
    ]);
    expect(titles(applyFilters(pool, profile({ sort: ["seeders"] }), movieReq, movieMeta))).toEqual(
      [`${M}.1080p-S`, `${M}.1080p-M`, `${M}.1080p-L`],
    );
  });
  it("ranks preferred languages, then multi, then others", () => {
    const pool = [
      candidate(`${M}.1080p.WEB.GERMAN.x264`),
      candidate(`${M}.1080p.WEB.MULTi.x264`),
      candidate(`${M}.1080p.WEB.iTALiAN.x264`),
      candidate(`${M}.1080p.WEB.FRENCH.x264`),
    ];
    const p = profile({ sort: ["language"], preferredLanguages: ["fr", "it"] });
    expect(titles(applyFilters(pool, p, movieReq, movieMeta))).toEqual([
      `${M}.1080p.WEB.FRENCH.x264`,
      `${M}.1080p.WEB.iTALiAN.x264`,
      `${M}.1080p.WEB.MULTi.x264`,
      `${M}.1080p.WEB.GERMAN.x264`,
    ]);
  });
  it("treats untagged releases as English for language preference", () => {
    const pool = [candidate(`${M}.1080p.WEB.GERMAN.x264`), candidate(`${M}.1080p.WEB.x264`)];
    const p = profile({ sort: ["language"], preferredLanguages: ["en"] });
    expect(titles(applyFilters(pool, p, movieReq, movieMeta))[0]).toBe(`${M}.1080p.WEB.x264`);
  });
  it("lets the first sort key dominate", () => {
    const pool = [
      candidate(`${M}.2160p.WEB-DL.x265`, { cached: false }),
      candidate(`${M}.720p.WEB-DL.x264`, { cached: true }),
    ];
    const p = profile({ sort: ["cached", "resolution"] });
    expect(titles(applyFilters(pool, p, movieReq, movieMeta))).toEqual([
      `${M}.720p.WEB-DL.x264`,
      `${M}.2160p.WEB-DL.x265`,
    ]);
  });
});

describe("applyFilters: limits", () => {
  const pool = () => [
    candidate(`${M}.2160p.WEB-A`, { seeders: 9 }),
    candidate(`${M}.2160p.WEB-B`, { seeders: 8 }),
    candidate(`${M}.2160p.WEB-C`, { seeders: 7 }),
    candidate(`${M}.1080p.WEB-D`, { seeders: 6 }),
    candidate(`${M}.1080p.WEB-E`, { seeders: 5 }),
    candidate(`${M}.720p.WEB-F`, { seeders: 4 }),
  ];
  it("caps results per resolution", () => {
    const p = profile({ sort: ["seeders"], maxPerResolution: 1 });
    expect(titles(applyFilters(pool(), p, movieReq, movieMeta))).toEqual([
      `${M}.2160p.WEB-A`,
      `${M}.1080p.WEB-D`,
      `${M}.720p.WEB-F`,
    ]);
  });
  it("treats maxPerResolution 0 as unlimited and applies maxResults", () => {
    const p = profile({ sort: ["seeders"], maxPerResolution: 0, maxResults: 4 });
    expect(titles(applyFilters(pool(), p, movieReq, movieMeta))).toEqual([
      `${M}.2160p.WEB-A`,
      `${M}.2160p.WEB-B`,
      `${M}.2160p.WEB-C`,
      `${M}.1080p.WEB-D`,
    ]);
  });
  it("combines both limits", () => {
    const p = profile({ sort: ["seeders"], maxPerResolution: 2, maxResults: 3 });
    expect(titles(applyFilters(pool(), p, movieReq, movieMeta))).toEqual([
      `${M}.2160p.WEB-A`,
      `${M}.2160p.WEB-B`,
      `${M}.1080p.WEB-D`,
    ]);
  });
});

describe("ruleDropReason", () => {
  const reason = (
    title: string,
    over: Partial<FilterProfile> = {},
    opts: Parameters<typeof candidate>[1] = {},
  ) => ruleDropReason(candidate(title, opts), profile(over), movieReq, movieMeta);

  it("names the first rule that drops a release", () => {
    expect(reason(`${M}.1080p.BluRay.x264`)).toBeNull();
    expect(reason(`${M}.Trailer.1080p.WEB-DL`)).toBe("extra");
    expect(reason(`${M}.480p.WEB-DL.x264`, { resolutions: ["1080p"] })).toBe("resolution");
    expect(reason(`${M}.1080p.CAM.x264`, { excludeSources: ["cam"] })).toBe("source");
    expect(reason(`${M}.2160p.WEB-DL.DV.x265`, { hdrMode: "no-dv" })).toBe("hdr");
    expect(reason(`${M}.1080p.WEB-DL.x264`, { cachedOnly: true }, { cached: false })).toBe(
      "uncached",
    );
    expect(
      reason(`${M}.1080p.WEB-DL.x264`, { movieSizeGb: { min: null, max: 1 } }, { sizeGb: 5 }),
    ).toBe("size");
    expect(reason(`${M}.1080p.WEB-DL.x264`, { minSeeders: 5 }, { cached: null, seeders: 1 })).toBe(
      "seeders",
    );
    expect(reason(`${M}.1080p.WEB-DL.x264`, { excludeKeywords: ["web-dl"] })).toBe(
      "excluded-keyword",
    );
    expect(reason(`${M}.1080p.WEB-DL.x264`, { requireKeywords: ["remux"] })).toBe(
      "missing-keyword",
    );
  });
});
