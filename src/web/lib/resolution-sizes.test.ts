import { describe, expect, it } from "vite-plus/test";
import {
  addableResolutions,
  addResolution,
  boundOf,
  removeResolution,
  setBound,
  sizedResolutions,
} from "./resolution-sizes.ts";

describe("sizeByResolution editing", () => {
  it("adds, lists in quality order and removes resolutions", () => {
    let v = addResolution(undefined, "720p");
    v = addResolution(v, "2160p");
    expect(sizedResolutions(v)).toEqual(["2160p", "720p"]);
    expect(addableResolutions(v)).toEqual(["1440p", "1080p", "576p", "480p"]);
    expect(sizedResolutions(removeResolution(v, "2160p"))).toEqual(["720p"]);
    expect(removeResolution(addResolution(undefined, "720p"), "720p")).toBeUndefined();
  });

  it("sets one bound without touching the others or the input", () => {
    const v = addResolution(undefined, "1080p");
    const next = setBound(v, "1080p", "movie", "max", 12);
    expect(boundOf(next, "1080p", "movie", "max")).toBe(12);
    expect(boundOf(next, "1080p", "movie", "min")).toBeNull();
    expect(boundOf(next, "1080p", "episode", "max")).toBeNull();
    expect(boundOf(v, "1080p", "movie", "max")).toBeNull();
    expect(
      boundOf(setBound(undefined, "720p", "episode", "min", 0.5), "720p", "episode", "min"),
    ).toBe(0.5);
  });
});
