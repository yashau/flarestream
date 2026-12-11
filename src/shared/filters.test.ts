import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_FILTERS, filterProfileSchema, SOURCES } from "./filters.ts";
import { BUILTIN_TEMPLATES } from "./presets.ts";

describe("filterProfileSchema", () => {
  it("accepts the default profile", () => {
    expect(filterProfileSchema.parse(DEFAULT_FILTERS)).toEqual(DEFAULT_FILTERS);
  });

  it("rejects a profile with no allowed resolutions", () => {
    expect(filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, resolutions: [] }).success).toBe(
      false,
    );
  });

  it("accepts the language lists and original-language rules", () => {
    const p = {
      ...DEFAULT_FILTERS,
      requiredLanguages: ["en", "original", "multi"],
      excludedLanguages: ["ru", "unknown", "multi", "original"],
      strictLanguageExclusion: true,
      originalLanguageRules: [
        { whenOriginal: "ja", preferAudio: "original", preferSubtitles: "en" },
        { whenOriginal: "not:en", preferAudio: "original", preferSubtitles: null },
        { whenOriginal: "any", preferAudio: "en", preferSubtitles: null },
      ],
    };
    expect(filterProfileSchema.parse(p)).toEqual(p);
  });

  it("keeps the library catalog switch (absent = on) and rejects non-booleans", () => {
    const off = { ...DEFAULT_FILTERS, libraryCatalog: false };
    expect(filterProfileSchema.parse(off).libraryCatalog).toBe(false);
    expect(filterProfileSchema.parse(DEFAULT_FILTERS).libraryCatalog).toBeUndefined();
    expect(
      filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, libraryCatalog: "no" }).success,
    ).toBe(false);
  });

  it("parses stored sorts without the library key unchanged; library is opt-in", () => {
    const stored = {
      ...DEFAULT_FILTERS,
      sort: ["cached", "resolution", "source", "codec", "size"],
    };
    expect(filterProfileSchema.parse(stored)).toEqual(stored);
    const opted = { ...DEFAULT_FILTERS, sort: ["library", "cached", "resolution"] };
    expect(filterProfileSchema.parse(opted).sort).toEqual(["library", "cached", "resolution"]);
    expect(DEFAULT_FILTERS.sort).not.toContain("library");
    for (const t of BUILTIN_TEMPLATES) expect(t.filters.sort).not.toContain("library");
  });

  it("rejects malformed language values", () => {
    const bad = (patch: object) =>
      filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, ...patch }).success;
    expect(bad({ requiredLanguages: ["unknown"] })).toBe(false);
    expect(bad({ excludedLanguages: ["eng"] })).toBe(false);
    const rule = { whenOriginal: "ja", preferAudio: "original", preferSubtitles: "en" };
    expect(bad({ originalLanguageRules: [{ ...rule, whenOriginal: "not:english" }] })).toBe(false);
    expect(bad({ originalLanguageRules: [{ ...rule, preferAudio: "multi" }] })).toBe(false);
    expect(bad({ originalLanguageRules: [{ ...rule, preferSubtitles: "EN" }] })).toBe(false);
    expect(bad({ originalLanguageRules: Array.from({ length: 11 }, () => rule) })).toBe(false);
  });
});

describe("size per resolution and bitrate", () => {
  const parse = (patch: object) => filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, ...patch });

  it("accepts per-resolution bounds and a bitrate range", () => {
    const p = {
      ...DEFAULT_FILTERS,
      sizeByResolution: {
        "2160p": { movie: { min: 15, max: 80 } },
        "720p": { episode: { min: null, max: 1.5 } },
      },
      bitrateMbps: { min: 3, max: null },
      sort: ["cached", "bitrate"],
    };
    expect(filterProfileSchema.parse(p)).toEqual(p);
  });

  it("rejects unknown resolutions and negative bounds", () => {
    expect(parse({ sizeByResolution: { "4320p": { movie: { min: 1, max: 2 } } } }).success).toBe(
      false,
    );
    expect(parse({ sizeByResolution: { "1080p": { movie: { min: -1, max: 2 } } } }).success).toBe(
      false,
    );
    expect(parse({ bitrateMbps: { min: -1, max: null } }).success).toBe(false);
  });
});

describe("prefer lists, channels and the per-language limit", () => {
  const parse = (patch: object) => filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, ...patch });

  it("accepts ordered preferences and the channel filter", () => {
    const p = {
      ...DEFAULT_FILTERS,
      preferSources: ["webdl", "bluray"],
      preferCodecs: ["hevc"],
      preferVisual: ["hdr10plus", "dv"],
      preferAudio: ["ddp", "truehd"],
      preferChannels: ["5.1", "7.1"],
      excludeChannels: ["2.0", "1.0"],
      maxPerLanguage: 3,
      sort: ["cached", "channels"],
    };
    expect(filterProfileSchema.parse(p)).toEqual(p);
  });

  it("rejects unknown values and out-of-range limits", () => {
    expect(parse({ preferSources: ["vhs"] }).success).toBe(false);
    expect(parse({ excludeChannels: ["9.1"] }).success).toBe(false);
    expect(parse({ maxPerLanguage: 101 }).success).toBe(false);
    expect(parse({ maxPerLanguage: 1.5 }).success).toBe(false);
  });
});

describe("source priority order and the per-source limit", () => {
  const parse = (patch: object) => filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, ...patch });

  it("accepts a full source order and a per-source limit", () => {
    const p = { ...DEFAULT_FILTERS, preferSources: [...SOURCES].reverse(), maxPerSource: 2 };
    expect(filterProfileSchema.parse(p)).toEqual(p);
    expect(parse({ maxPerSource: 0 }).success).toBe(true);
  });

  it("parses filters stored before the limit unchanged (absent = unlimited)", () => {
    const stored = JSON.parse(JSON.stringify(DEFAULT_FILTERS)) as object;
    const parsed = filterProfileSchema.parse(stored);
    expect(parsed).toEqual(DEFAULT_FILTERS);
    expect(parsed.maxPerSource).toBeUndefined();
    expect(parsed.preferSources).toBeUndefined();
  });

  it("rejects out-of-range limits", () => {
    expect(parse({ maxPerSource: -1 }).success).toBe(false);
    expect(parse({ maxPerSource: 101 }).success).toBe(false);
    expect(parse({ maxPerSource: 2.5 }).success).toBe(false);
  });
});

describe("release-name rules", () => {
  const parse = (patch: object) => filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, ...patch });

  it("accepts safe patterns and release groups", () => {
    const p = {
      ...DEFAULT_FILTERS,
      requireRegex: ["\\b(?:REMUX|BluRay)\\b"],
      excludeRegex: ["\\bHC\\b"],
      preferRegex: ["HDR10\\+", "\\bDV\\b"],
      regexCaseSensitive: false,
      preferGroups: ["FraMeSToR", "SubsPlease"],
      excludeGroups: ["YIFY"],
    };
    expect(filterProfileSchema.parse(p)).toEqual(p);
  });

  it("rejects invalid or catastrophic patterns on save, naming the pattern", () => {
    for (const bad of ["(unclosed", "(a+)+$", "(a)\\1"]) {
      const result = parse({ excludeRegex: [bad] });
      expect(result.success, bad).toBe(false);
      expect(result.error?.issues[0]?.message).toContain(bad);
    }
    expect(parse({ preferRegex: Array.from({ length: 31 }, (_, i) => `p${i}`) }).success).toBe(
      false,
    );
  });

  it("rejects blank or over-long group names", () => {
    expect(parse({ excludeGroups: ["  "] }).success).toBe(false);
    expect(parse({ preferGroups: ["x".repeat(65)] }).success).toBe(false);
  });
});
