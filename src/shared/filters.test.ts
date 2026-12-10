import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_FILTERS, filterProfileSchema } from "./filters.ts";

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
