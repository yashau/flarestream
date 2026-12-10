import { describe, expect, it } from "vite-plus/test";
import type { MediaMeta } from "../core/types.ts";
import { applyFilters, ruleDropReason } from "./filter.ts";
import { bitrateMbps } from "./rank.ts";
import {
  candidate,
  episodeReq,
  movieMeta,
  movieReq,
  profile,
  showMeta,
  titles,
} from "./testing.ts";

const timed: MediaMeta = { ...movieMeta, runtimeMinutes: 148 };

describe("size limits per resolution", () => {
  const p = profile({
    sizeByResolution: {
      "2160p": { movie: { min: 15, max: 80 } },
      "1080p": { movie: { min: null, max: 10 }, episode: { min: 1, max: null } },
    },
  });

  it("applies the bounds of the release's own resolution, on top of the overall ones", () => {
    const drop = (name: string, sizeGb: number) =>
      ruleDropReason(candidate(name, { sizeGb }), p, movieReq, movieMeta);
    expect(drop("Inception.2010.2160p.WEB-DL-GRP", 8)).toBe("size");
    expect(drop("Inception.2010.2160p.BluRay-GRP", 40)).toBeNull();
    expect(drop("Inception.2010.1080p.BluRay-GRP", 14)).toBe("size");
    expect(drop("Inception.2010.1080p.WEB-DL-GRP", 6)).toBeNull();
    // no bounds for 720p
    expect(drop("Inception.2010.720p.WEB-DL-GRP", 50)).toBeNull();
    // the overall bound still applies
    expect(
      ruleDropReason(
        candidate("Inception.2010.2160p.BluRay-GRP", { sizeGb: 40 }),
        { ...p, movieSizeGb: { min: null, max: 30 } },
        movieReq,
        movieMeta,
      ),
    ).toBe("size");
  });

  it("uses the episode bounds for series", () => {
    const c = candidate("Breaking.Bad.S01E01.1080p.WEB-DL-GRP", { sizeGb: 0.5 });
    expect(ruleDropReason(c, p, episodeReq(1, 1), showMeta)).toBe("size");
  });

  it("keeps releases of unknown size", () => {
    const c = candidate("Inception.2010.2160p.WEB-DL-GRP", { sizeGb: null });
    expect(ruleDropReason(c, p, movieReq, movieMeta)).toBeNull();
  });
});

describe("bitrate", () => {
  it("estimates Mb/s from the playable size and the runtime", () => {
    // 20 GiB over 148 minutes ≈ 19.35 Mb/s
    const rate = bitrateMbps(
      candidate("Inception.2010.2160p-GRP", { sizeGb: 20 }),
      timed,
      true,
      false,
    );
    expect(rate).toBeCloseTo((20 * 1024 ** 3 * 8) / (148 * 60) / 1e6, 6);
    expect(rate).toBeCloseTo(19.35, 1);
  });

  it("is unknown without a runtime or a size", () => {
    expect(
      bitrateMbps(candidate("Inception.2010-GRP", { sizeGb: 2 }), movieMeta, true, false),
    ).toBe(null);
    expect(bitrateMbps(candidate("Inception.2010-GRP", { sizeGb: null }), timed, true, false)).toBe(
      null,
    );
  });

  it("filters by bitrate, keeping releases whose bitrate is unknown", () => {
    const p = profile({ bitrateMbps: { min: 5, max: 40 } });
    const drop = (sizeGb: number | null, meta: MediaMeta) =>
      ruleDropReason(candidate("Inception.2010.1080p-GRP", { sizeGb }), p, movieReq, meta);
    expect(drop(2, timed)).toBe("bitrate"); // ≈ 1.9 Mb/s
    expect(drop(60, timed)).toBe("bitrate"); // ≈ 58 Mb/s
    expect(drop(20, timed)).toBeNull();
    expect(drop(2, movieMeta)).toBeNull(); // no runtime
    expect(drop(null, timed)).toBeNull(); // no size
  });

  it("works per episode for series, splitting packs by their episode count", () => {
    const meta: MediaMeta = { ...showMeta, runtimeMinutes: 47, seasonEpisodeCounts: { 1: 7 } };
    const pack = candidate("Breaking.Bad.S01.1080p.BluRay-GRP", { sizeGb: 14 });
    // 2 GiB per episode over 47 minutes ≈ 6.1 Mb/s
    expect(bitrateMbps(pack, meta, false, false)).toBeCloseTo(6.09, 1);
    const p = profile({ bitrateMbps: { min: 8, max: null } });
    expect(ruleDropReason(pack, p, episodeReq(1, 1), meta)).toBe("bitrate");
  });

  it("ranks by bitrate with the Bitrate key, and neutrally when the runtime is unknown", () => {
    const names = [
      "Inception.2010.1080p.A-GRP",
      "Inception.2010.1080p.B-GRP",
      "Inception.2010.1080p.C-GRP",
    ];
    const cands = () => [
      candidate(names[0]!, { sizeGb: 5 }),
      candidate(names[1]!, { sizeGb: 30 }),
      candidate(names[2]!, { sizeGb: 12 }),
    ];
    const p = profile({ sort: ["bitrate"] });
    expect(titles(applyFilters(cands(), p, movieReq, timed))).toEqual([
      names[1],
      names[2],
      names[0],
    ]);
    expect(titles(applyFilters(cands(), p, movieReq, movieMeta))).toEqual(names);
  });
});
