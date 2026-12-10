import { describe, expect, it } from "vite-plus/test";
import { applyFilters, rankAndLimit } from "./filter.ts";
import { preferGroupScorer } from "./rank.ts";
import { candidate, movieMeta, movieReq, profile, titles } from "./testing.ts";

const M = "Inception.2010";
const pool = () => [
  candidate(`${M}.2160p.WEB-DL.x265-NOBODY`),
  candidate(`${M}.1080p.BluRay.x264-ALT`),
  candidate(`${M}.720p.BluRay.x264-BestGrp`),
  candidate(`${M}.2160p.BluRay.x265`),
];
const hints = { preferGroups: { best: ["bestgrp"], alternatives: ["Alt"] } };

describe("preferred release groups", () => {
  it("rank best groups, then alternatives, above quality", () => {
    const p = profile({ sort: ["cached", "resolution", "seeders"] });
    expect(titles(applyFilters(pool(), p, movieReq, movieMeta, hints))).toEqual([
      `${M}.720p.BluRay.x264-BestGrp`,
      `${M}.1080p.BluRay.x264-ALT`,
      `${M}.2160p.WEB-DL.x265-NOBODY`,
      `${M}.2160p.BluRay.x265`,
    ]);
  });

  it("stay below keys the profile puts before quality, and change nothing without hints", () => {
    const items = pool().map((c, i) => ({ ...c, cached: i === 3 ? true : null }));
    const p = profile({ sort: ["cached", "resolution"] });
    expect(titles(applyFilters(items, p, movieReq, movieMeta, hints))[0]).toBe(
      `${M}.2160p.BluRay.x265`,
    );
    expect(titles(applyFilters(pool(), p, movieReq, movieMeta))[2]).toBe(
      `${M}.1080p.BluRay.x264-ALT`,
    );
    expect(
      titles(
        applyFilters(pool(), p, movieReq, movieMeta, {
          preferGroups: { best: [], alternatives: [] },
        }),
      ),
    ).toEqual(titles(applyFilters(pool(), p, movieReq, movieMeta)));
  });

  it("go last when the profile sorts by no quality key", () => {
    const p = profile({ sort: ["seeders"] });
    const scorer = preferGroupScorer(hints);
    expect(scorer).not.toBeNull();
    expect(titles(applyFilters(pool(), p, movieReq, movieMeta, hints))[0]).toBe(
      `${M}.720p.BluRay.x264-BestGrp`,
    );
  });
});

describe("rankAndLimit (live preview step)", () => {
  it("accepts the same hints and is unchanged without them", () => {
    const p = profile({ sort: ["resolution"] });
    expect(titles(rankAndLimit(pool(), p, movieMeta, true, hints))[0]).toBe(
      `${M}.720p.BluRay.x264-BestGrp`,
    );
    expect(titles(rankAndLimit(pool(), p, movieMeta, true))[0]).toBe(
      `${M}.2160p.WEB-DL.x265-NOBODY`,
    );
  });
});
