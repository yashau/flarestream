import { describe, expect, it } from "vite-plus/test";
import { formatNumberText, parseNumberText } from "./number-text.ts";

describe("parseNumberText", () => {
  it("returns null for empty input", () => {
    expect(parseNumberText("")).toBeNull();
    expect(parseNumberText("   ")).toBeNull();
  });

  it("parses integers and decimals, with dot or comma", () => {
    expect(parseNumberText("20")).toBe(20);
    expect(parseNumberText(" 2.5 ")).toBe(2.5);
    expect(parseNumberText("2,5")).toBe(2.5);
    expect(parseNumberText("1.")).toBe(1);
    expect(parseNumberText(".5")).toBe(0.5);
    expect(parseNumberText("-3")).toBe(-3);
  });

  it("returns undefined for partial or invalid input", () => {
    expect(parseNumberText("-")).toBeUndefined();
    expect(parseNumberText("1e3")).toBeUndefined();
    expect(parseNumberText("abc")).toBeUndefined();
    expect(parseNumberText("1.2.3")).toBeUndefined();
  });
});

describe("formatNumberText", () => {
  it("renders null and NaN as empty", () => {
    expect(formatNumberText(null)).toBe("");
    expect(formatNumberText(Number.NaN)).toBe("");
    expect(formatNumberText(4.5)).toBe("4.5");
  });
});
