import { describe, expect, it } from "vite-plus/test";
import { applyFilters, ruleDropReason } from "./filter.ts";
import { candidate, movieMeta, movieReq, profile, titles } from "./testing.ts";

const run = (names: string[], overrides: Parameters<typeof profile>[0]) =>
  titles(
    applyFilters(
      names.map((n) => candidate(n)),
      profile(overrides),
      movieReq,
      movieMeta,
    ),
  );

describe("regex rules", () => {
  const names = [
    "Inception.2010.1080p.BluRay.x264-SPARKS",
    "Inception.2010.1080p.WEB-DL.HC.x264-EVO",
    "Inception.2010.2160p.REMUX.HEVC-FraMeSToR",
  ];

  it("drops releases matching an excluded pattern (case-insensitive)", () => {
    expect(run(names, { excludeRegex: ["\\bhc\\b"] })).not.toContain(names[1]);
    expect(
      ruleDropReason(
        candidate(names[1]!),
        profile({ excludeRegex: ["\\bhc\\b"] }),
        movieReq,
        movieMeta,
      ),
    ).toBe("excluded-regex");
  });

  it("keeps only releases matching a required pattern", () => {
    expect(run(names, { requireRegex: ["remux", "bluray"] }).sort()).toEqual(
      [names[0]!, names[2]!].sort(),
    );
    expect(
      ruleDropReason(
        candidate(names[1]!),
        profile({ requireRegex: ["remux"] }),
        movieReq,
        movieMeta,
      ),
    ).toBe("missing-regex");
  });

  it("honours regexCaseSensitive", () => {
    expect(run(names, { excludeRegex: ["remux"], regexCaseSensitive: true })).toContain(names[2]);
    expect(run(names, { excludeRegex: ["REMUX"], regexCaseSensitive: true })).not.toContain(
      names[2],
    );
  });

  it("tests the selected file's name too", () => {
    const c = candidate("Inception.2010.1080p.BluRay-GRP", {
      file: { id: "1", name: "inception.hardcoded.subs.mkv", sizeBytes: 1 },
    });
    expect(ruleDropReason(c, profile({ excludeRegex: ["hardcoded"] }), movieReq, movieMeta)).toBe(
      "excluded-regex",
    );
  });

  it("ranks preferred patterns in list order above the quality keys", () => {
    const out = run(names, {
      preferRegex: ["web-dl", "bluray"],
      sort: ["cached", "resolution", "source"],
    });
    expect(out).toEqual([names[1], names[0], names[2]]);
  });

  it("uses the regex key where the sort order places it", () => {
    const out = run(names, {
      preferRegex: ["web-dl"],
      sort: ["resolution", "regex"],
    });
    expect(out[0]).toBe(names[2]);
    expect(out[1]).toBe(names[1]);
  });
});

describe("release-group rules", () => {
  const names = [
    "Inception.2010.1080p.BluRay.x264-SPARKS",
    "Inception.2010.1080p.BluRay.x264-YIFY",
    "[SubsPlease] Inception (2010) [1080p]",
  ];

  it("drops excluded scene and fansub groups, case-insensitively", () => {
    expect(run(names, { excludeGroups: ["yify", "subsplease"] })).toEqual([names[0]]);
    expect(
      ruleDropReason(
        candidate(names[2]!),
        profile({ excludeGroups: ["SubsPlease"] }),
        movieReq,
        movieMeta,
      ),
    ).toBe("excluded-group");
  });

  it("ranks preferred groups in list order", () => {
    const out = run(names, {
      preferGroups: ["subsplease", "YIFY"],
      sort: ["resolution", "seeders"],
    });
    expect(out).toEqual([names[2], names[1], names[0]]);
  });

  it("puts the person's groups above the community best-group hint", () => {
    const cands = names.map((n) => candidate(n));
    const out = applyFilters(
      cands,
      profile({ preferGroups: ["YIFY"], sort: ["resolution"] }),
      movieReq,
      movieMeta,
      { preferGroups: { best: ["SPARKS"], alternatives: [] } },
    );
    expect(titles(out).slice(0, 2)).toEqual([names[1], names[0]]);
  });
});
