import { describe, expect, it } from "vite-plus/test";
import { addChips } from "./chips.ts";
import {
  describeRule,
  excludedLanguageRules,
  languageChipLabel,
  moveRule,
  requiredLanguageRules,
  ruleChoices,
} from "./language-choices.ts";

describe("language list chips", () => {
  it("required: codes, Original and Multi (aliases accepted); Unknown is not a choice", () => {
    const r = addChips([], "EN, original, dual, unknown, eng", requiredLanguageRules);
    expect(r).toEqual({ values: ["en", "original", "multi"], rejected: ["unknown", "eng"] });
  });

  it("excluded: codes and every special value", () => {
    const r = addChips(["ru"], "Unknown, Multi / dual audio, orig", excludedLanguageRules);
    expect(r).toEqual({ values: ["ru", "unknown", "multi", "original"], rejected: [] });
  });

  it("labels chips with names", () => {
    expect(["fr", "multi", "original", "unknown", "xx"].map(languageChipLabel)).toEqual([
      "fr (French)",
      "Multi / dual audio",
      "Original",
      "Unknown",
      "xx",
    ]);
  });
});

describe("original-language rule pickers", () => {
  it("offers any / not English / languages, keeping a stored code that isn't listed", () => {
    const c = ruleChoices({ whenOriginal: "not:ka", preferAudio: "ka", preferSubtitles: null });
    expect(c.when.slice(0, 3).map((x) => x.value)).toEqual(["any", "not:en", "not:ka"]);
    expect(c.when.some((x) => x.value === "ka")).toBe(true);
    expect(c.audio[0]).toEqual({ value: "original", label: "Original language" });
    expect(c.subtitles[0]).toEqual({ value: "none", label: "No preference" });
  });

  it("describes a rule in one line", () => {
    expect(
      describeRule({ whenOriginal: "ja", preferAudio: "original", preferSubtitles: "en" }),
    ).toBe("Original language Japanese: prefer original audio, English subtitles");
    expect(describeRule({ whenOriginal: "not:en", preferAudio: "en", preferSubtitles: null })).toBe(
      "Original language not English: prefer English audio",
    );
    expect(
      describeRule({ whenOriginal: "any", preferAudio: "original", preferSubtitles: null }),
    ).toBe("Any title: prefer original audio");
  });

  it("moves rows within bounds", () => {
    expect(moveRule(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveRule(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(moveRule(["a", "b"], 0, -1)).toEqual(["a", "b"]);
  });
});
