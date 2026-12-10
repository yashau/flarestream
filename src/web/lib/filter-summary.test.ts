import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import { describe, expect, it } from "vite-plus/test";
import { summarizeFilters } from "./filter-summary.ts";

const profile = (patch: Partial<FilterProfile>): FilterProfile => ({
  ...DEFAULT_FILTERS,
  ...patch,
});

describe("summarizeFilters: languages", () => {
  it("names required / excluded audio languages and counts original-language rules", () => {
    const parts = summarizeFilters(
      profile({
        requiredLanguages: ["en", "original"],
        excludedLanguages: ["ru"],
        originalLanguageRules: [
          { whenOriginal: "ja", preferAudio: "original", preferSubtitles: "en" },
        ],
      }),
    );
    expect(parts).toContain("Audio: en (English), Original");
    expect(parts).toContain("No ru (Russian) audio");
    expect(parts).toContain("1 language rule");
    expect(summarizeFilters(profile({})).some((p) => /audio|language/i.test(p))).toBe(false);
  });

  it("mentions the release-date gate only when it is on", () => {
    expect(summarizeFilters(profile({ hideUnreleased: true }))).toContain("Hides unreleased");
    expect(summarizeFilters(profile({}))).not.toContain("Hides unreleased");
  });

  it("mentions adult content only when it is shown", () => {
    expect(summarizeFilters(profile({ showAdult: true }))).toContain("Shows adult content");
    expect(summarizeFilters(profile({}))).not.toContain("Shows adult content");
  });

  it("mentions next-episode preparation only when it is on", () => {
    expect(summarizeFilters(profile({ precacheNext: true }))).toContain("Prepares next episode");
    expect(summarizeFilters(profile({}))).not.toContain("Prepares next episode");
  });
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

  it("mentions name, group, size-by-resolution, bitrate, channel and preference rules", () => {
    const parts = summarizeFilters(
      profile({
        excludeRegex: ["\\bHC\\b"],
        preferRegex: ["remux"],
        preferGroups: ["FLUX"],
        excludeGroups: ["YIFY"],
        sizeByResolution: { "2160p": { movie: { min: 15, max: null } } },
        bitrateMbps: { min: 5, max: null },
        excludeChannels: ["2.0", "1.0"],
        preferSources: ["webdl"],
        preferAudio: ["ddp"],
        maxPerLanguage: 3,
        maxPerSource: 2,
      }),
    );
    for (const p of [
      "2 name patterns",
      "Prefers FLUX",
      "No YIFY",
      "1 size limit by resolution",
      "Bitrate ≥ 5 Mb/s",
      "No Stereo 2.0, Mono audio",
      "2 preference lists",
      "2 per source",
      "3 per language",
    ]) {
      expect(parts).toContain(p);
    }
    // empty lists and an unbounded bitrate add nothing
    expect(
      summarizeFilters(
        profile({ preferGroups: [], bitrateMbps: { min: null, max: null }, maxPerSource: 0 }),
      ),
    ).toEqual(summarizeFilters(DEFAULT_FILTERS));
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

  it("mentions the library catalog only when it is switched off", () => {
    expect(summarizeFilters(profile({ libraryCatalog: false }))).toContain("No library catalog");
    expect(summarizeFilters(profile({ libraryCatalog: true }))).not.toContain("No library catalog");
    expect(summarizeFilters(DEFAULT_FILTERS)).not.toContain("No library catalog");
  });
});

describe("summarizeFilters: catalogs & metadata", () => {
  it("mentions non-default browse settings before the result cap", () => {
    const parts = summarizeFilters(
      profile({ browse: { region: "GB", catalogs: { "movie/fs.tmdb.popular": false } } }),
    );
    expect(parts).toContain("1 catalog off");
    expect(parts).toContain("Region: United Kingdom");
    expect(parts.at(-1)).toBe(`Top ${DEFAULT_FILTERS.maxResults}`);
    expect(summarizeFilters(profile({ browse: {} })).some((p) => /catalog|Region/.test(p))).toBe(
      false,
    );
  });
});
