import { describe, expect, it } from "vite-plus/test";
import { addChips, keywordRules, languageRules, splitChips } from "./chips.ts";

describe("splitChips", () => {
  it("splits on commas, semicolons and newlines but keeps inner spaces", () => {
    expect(splitChips(" HDR10 Plus, x265;\n\nYTS ,")).toEqual(["HDR10 Plus", "x265", "YTS"]);
  });

  it("returns nothing for blank input", () => {
    expect(splitChips(" , ;\n ")).toEqual([]);
  });
});

describe("addChips", () => {
  it("appends keywords and skips case-insensitive duplicates", () => {
    const result = addChips(["YTS"], "yts, RARBG, rarbg", keywordRules);
    expect(result).toEqual({ values: ["YTS", "RARBG"], rejected: [] });
  });

  it("lowercases valid language codes and rejects invalid ones", () => {
    const result = addChips(["en"], "DE, eng, f, EN, ja", languageRules);
    expect(result.values).toEqual(["en", "de", "ja"]);
    expect(result.rejected).toEqual(["eng", "f"]);
  });

  it("rejects non-letter language codes", () => {
    expect(addChips([], "e1", languageRules).rejected).toEqual(["e1"]);
  });

  it("does not mutate the existing list", () => {
    const existing = ["a"];
    addChips(existing, "b", keywordRules);
    expect(existing).toEqual(["a"]);
  });
});
