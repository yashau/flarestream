import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import { describe, expect, it } from "vite-plus/test";
import { previewSamples, type SampleRelease } from "./format-preview.ts";

const sample = (name: string, over: Partial<SampleRelease> = {}): SampleRelease => ({
  id: name,
  name,
  sizeGb: 4,
  seeders: 50,
  cache: "cached",
  ...over,
});

const profile = (over: Partial<FilterProfile> = {}): FilterProfile => ({
  ...DEFAULT_FILTERS,
  resolutions: ["2160p", "1080p", "720p"],
  excludeSources: ["cam", "telesync"],
  movieSizeGb: { min: null, max: null },
  minSeeders: 0,
  maxResults: 10,
  maxPerResolution: 0,
  sort: ["resolution"],
  ...over,
});

describe("previewSamples", () => {
  it("formats kept releases in ranked order and keeps sample order in the output", () => {
    const out = previewSamples(
      [sample("Movie.2023.1080p.WEB-DL.x264-A"), sample("Movie.2023.2160p.WEB-DL.x265-B")],
      profile(),
      "movie",
      "FlareStream",
    );
    expect(out.map((o) => (o.kind === "shown" ? o.position : o.kind))).toEqual([2, 1]);
    const first = out[1];
    // the exact short-name layout belongs to the engine's formatter; check what it must carry
    const name = first?.kind === "shown" ? first.name : "";
    expect(name).toContain("FlareStream");
    expect(name).toContain("⚡");
    expect(first?.kind === "shown" && first.description.split("\n")[0]).toBe(
      "Movie.2023.2160p.WEB-DL.x265-B",
    );
  });

  it("says which rule drops a release", () => {
    const out = previewSamples(
      [
        sample("Movie.2023.1080p.HDCAM.x264-A"),
        sample("Movie.2023.480p.WEB-DL.x264-B"),
        sample("Movie.2023.1080p.WEB-DL.x264-C", { cache: "uncached" }),
      ],
      profile({ cachedOnly: true }),
      "movie",
      "FlareStream",
    );
    expect(out.map((o) => (o.kind === "dropped" ? o.reason : o.kind))).toEqual([
      "source",
      "resolution",
      "uncached",
    ]);
  });

  it("marks releases cut by the result limits", () => {
    const out = previewSamples(
      [sample("Movie.2023.1080p.WEB-DL.x264-A"), sample("Movie.2023.1080p.BluRay.x264-B")],
      profile({ maxPerResolution: 1 }),
      "movie",
      "FlareStream",
    );
    expect(out.filter((o) => o.kind === "limited")).toHaveLength(1);
  });

  it("applies the episode size range and season-pack rule for series", () => {
    const out = previewSamples(
      [
        sample("Show.S02E05.1080p.WEB-DL.x264-A", { sizeGb: 9 }),
        sample("Show.S02.1080p.WEB-DL.x264-B"),
      ],
      profile({ episodeSizeGb: { min: null, max: 5 }, seasonPacks: "exclude" }),
      "series",
      "FlareStream",
    );
    expect(out.map((o) => (o.kind === "dropped" ? o.reason : o.kind))).toEqual([
      "size",
      "season-pack",
    ]);
  });
});
