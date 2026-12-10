import { describe, expect, it } from "vite-plus/test";
import {
  anyMatch,
  compilePatterns,
  firstMatch,
  MAX_PATTERN_LENGTH,
  patternProblem,
  RELEASE_NAME_MAX_CHARS,
} from "./regex-rules.ts";

describe("patternProblem", () => {
  it("accepts ordinary release-name patterns", () => {
    for (const p of [
      "\\bHDR10\\+?\\b",
      "^(?!.*\\bHC\\b)",
      "(?:x264|x265)",
      "S\\d{2}E\\d{2}",
      "[\\[(]?Dual[ .-]?Audio[\\])]?",
      "\\b(?<tag>REPACK|PROPER)\\b",
      "(?:WEB-?DL)?",
      "\\d{1,2}bit",
      "a+?b",
    ]) {
      expect(patternProblem(p), p).toBeNull();
    }
  });

  it("rejects empty, over-long and uncompilable patterns", () => {
    expect(patternProblem("  ")).toBe("Empty pattern");
    expect(patternProblem("a".repeat(MAX_PATTERN_LENGTH + 1))).toMatch(/Longer than/);
    expect(patternProblem("(unclosed")).toBe("Not a valid regular expression");
    expect(patternProblem("a{2,1}")).toBe("Not a valid regular expression");
  });

  it("rejects the shapes behind catastrophic backtracking", () => {
    for (const p of [
      "(a+)+",
      "(a*)*b",
      "(a|ab)*c",
      "(?:\\w+\\s?)+$",
      "(x+x+)+y",
      "((ab)*)+",
      "(a?){5}",
    ]) {
      expect(patternProblem(p), p).toMatch(/repeated group/);
    }
  });

  it("allows a repeated group without inner repetition, and an optional risky group", () => {
    expect(patternProblem("(ab)+")).toBeNull();
    expect(patternProblem("(a+|b)?")).toBeNull();
    // brackets inside a class are not groups
    expect(patternProblem("[(a+)]+")).toBeNull();
    // an escaped paren is not a group
    expect(patternProblem("\\(a+\\)+")).toBeNull();
  });

  it("rejects backreferences", () => {
    expect(patternProblem("(a)\\1")).toMatch(/Backreferences/);
    expect(patternProblem("(?<x>a)\\k<x>")).toMatch(/Backreferences/);
  });

  it("limits the number of unbounded quantifiers", () => {
    expect(patternProblem(".*a.*b.*c")).toBeNull();
    expect(patternProblem(".*a.*b.*c.*d")).toMatch(/At most 3/);
    expect(patternProblem("a{2,}b+c*d+")).toMatch(/At most 3/);
  });
});

describe("compilePatterns / matching", () => {
  it("is case-insensitive by default and skips bad patterns", () => {
    const res = compilePatterns(["remux", "(a+)+", "x265"]);
    expect(res).toHaveLength(2);
    expect(anyMatch(res, ["Movie.2160p.REMUX-GRP"])).toBe(true);
    expect(anyMatch(compilePatterns(["remux"], true), ["Movie.2160p.REMUX-GRP"])).toBe(false);
  });

  it("returns the first matching pattern's index", () => {
    const res = compilePatterns(["hdr10\\+", "\\bdv\\b"]);
    expect(firstMatch(res, ["Movie.DV.HDR10+.mkv"])).toBe(0);
    expect(firstMatch(res, ["Movie.DV.mkv"])).toBe(1);
    expect(firstMatch(res, ["Movie.SDR.mkv"])).toBe(-1);
  });

  it("only looks at the first RELEASE_NAME_MAX_CHARS of a name", () => {
    const res = compilePatterns(["needle"]);
    expect(anyMatch(res, [`${"x".repeat(RELEASE_NAME_MAX_CHARS)}needle`])).toBe(false);
    expect(anyMatch(res, [`${"x".repeat(RELEASE_NAME_MAX_CHARS - 6)}needle`])).toBe(true);
  });
});
