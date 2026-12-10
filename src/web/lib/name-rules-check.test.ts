import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { describe, expect, it } from "vite-plus/test";
import { checkNames, DEFAULT_TEST_NAMES } from "./name-rules-check.ts";

describe("checkNames", () => {
  const profile = {
    ...DEFAULT_FILTERS,
    excludeRegex: ["\\bHC\\b"],
    preferRegex: ["remux", "web-dl"],
    preferGroups: ["SubsPlease", "FLUX"],
    excludeGroups: [],
  };

  it("reports group, drop reason and preference positions per line", () => {
    const out = checkNames(DEFAULT_TEST_NAMES, profile);
    expect(out.map((c) => [c.group, c.dropped, c.pattern, c.preferredGroup])).toEqual([
      ["FraMeSToR", null, 1, null],
      ["FLUX", null, 2, 2],
      ["EVO", "excluded-regex", null, null],
      ["SubsPlease", null, null, 1],
    ]);
  });

  it("skips blank lines and reports required-pattern misses", () => {
    const out = checkNames("\n  \nExample.2023.1080p.WEBRip-GRP\n", {
      ...DEFAULT_FILTERS,
      requireRegex: ["remux"],
    });
    expect(out).toHaveLength(1);
    expect(out[0]?.dropped).toBe("missing-regex");
  });
});
