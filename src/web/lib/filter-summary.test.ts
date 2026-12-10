import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import { describe, expect, it } from "vite-plus/test";
import { summarizeFilters } from "./filter-summary.ts";

const profile = (patch: Partial<FilterProfile>): FilterProfile => ({
  ...DEFAULT_FILTERS,
  ...patch,
});

describe("summarizeFilters", () => {
  it("summarises the defaults", () => {
    expect(summarizeFilters(DEFAULT_FILTERS)).toEqual([
      "4K–720p",
      "No CAM/TS",
      "Cached only",
      "Top 20",
    ]);
  });

  it("describes resolution sets", () => {
    expect(summarizeFilters(profile({ resolutions: ["1080p"] }))[0]).toBe("1080p only");
    expect(summarizeFilters(profile({ resolutions: ["2160p", "1080p"] }))[0]).toBe("4K, 1080p");
    expect(
      summarizeFilters(
        profile({ resolutions: ["2160p", "1440p", "1080p", "720p", "576p", "480p"] }),
      )[0],
    ).toBe("Any resolution");
    expect(summarizeFilters(profile({ resolutions: ["unknown"] }))[0]).toBe(
      "Unknown resolution only",
    );
  });

  it("only says No CAM/TS when all three low-quality sources are hidden", () => {
    expect(summarizeFilters(profile({ excludeSources: ["cam"] }))).not.toContain("No CAM/TS");
    expect(
      summarizeFilters(profile({ excludeSources: ["remux", "screener", "telesync", "cam"] })),
    ).toContain("No CAM/TS");
  });

  it("includes HDR mode, season packs and size bounds", () => {
    const parts = summarizeFilters(
      profile({
        hdrMode: "no-dv-only",
        seasonPacks: "exclude",
        cachedOnly: false,
        excludeSources: [],
        movieSizeGb: { min: null, max: 20 },
        episodeSizeGb: { min: 0.5, max: 4 },
        maxResults: 10,
      }),
    );
    expect(parts).toEqual([
      "4K–720p",
      "DV-safe",
      "No season packs",
      "Movies ≤ 20 GB",
      "Episodes 0.5–4 GB",
      "Top 10",
    ]);
  });
});
