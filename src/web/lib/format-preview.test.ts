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
    expect(name).toContain("[TB⚡]");
    // TorBox unless the preview says otherwise
    const onRd = previewSamples(
      [sample("Movie.2023.1080p.WEB-DL.x264-A")],
      profile(),
      "movie",
      "FS",
      "en",
      false,
      "realdebrid",
    );
    expect(onRd[0]?.kind === "shown" && onRd[0].name).toContain("[RD⚡]");
    expect(first?.kind === "shown" && first.description.split("\n")[0]).toBe(
      "Movie.2023.2160p.WEB-DL.x265-B",
    );
  });

  it("previews the release-date gate and the bitrate limit", () => {
    const s = [sample("Movie.2023.1080p.WEB-DL.x264-A", { sizeGb: 2 })];
    const gated = profile({ hideUnreleased: true });
    const kind = (p: FilterProfile, type: "movie" | "series", unreleased: boolean) =>
      previewSamples(s, p, type, "FS", "en", unreleased)[0];
    expect(kind(gated, "movie", false)?.kind).toBe("shown");
    expect(kind(gated, "movie", true)).toEqual({ kind: "dropped", reason: "unreleased" });
    expect(kind(gated, "series", true)).toEqual({ kind: "dropped", reason: "unreleased" });
    expect(kind(profile(), "movie", true)?.kind).toBe("shown");
    // 2 GiB over the preview's 120-minute movie ≈ 2.4 Mb/s
    expect(kind(profile({ bitrateMbps: { min: 3, max: null } }), "movie", false)).toEqual({
      kind: "dropped",
      reason: "bitrate",
    });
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

  it("applies the language lists, with the chosen original language", () => {
    const names = [
      "Movie.2023.1080p.WEB-DL.x264-A",
      "Movie.2023.1080p.WEB-DL.x264.RUS-B",
      "Movie.2023.1080p.WEB-DL.x264.RUS.ENG-C",
    ];
    const run = (over: Partial<FilterProfile>, original: "en" | "unknown") =>
      previewSamples(
        names.map((n) => sample(n)),
        profile(over),
        "movie",
        "FS",
        original,
      ).map((o) => (o.kind === "dropped" ? o.reason : o.kind));
    expect(run({ requiredLanguages: ["en"] }, "en")).toEqual([
      "shown",
      "missing-language",
      "shown",
    ]);
    expect(run({ excludedLanguages: ["unknown"] }, "unknown")).toEqual([
      "excluded-language",
      "shown",
      "shown",
    ]);
    const first = previewSamples([sample(names[0] ?? "")], profile(), "movie", "FS", "en")[0];
    expect(first?.kind === "shown" && first.description).toContain("🌐 EN");
  });

  it("explains what an original-language rule made of each shown release", () => {
    const out = previewSamples(
      [
        sample("[Group] Show - 05 (1080p)"),
        sample("Show.S02E05.2160p.WEB-DL.English.Dub-B"),
        sample("Show.S02E05.1080p.WEB-DL.JPN-C"),
      ],
      profile({
        sort: ["cached", "resolution"],
        originalLanguageRules: [
          { whenOriginal: "ja", preferAudio: "original", preferSubtitles: "en" },
        ],
      }),
      "series",
      "FS",
      "ja-anime",
    );
    expect(out.map((o) => (o.kind === "shown" ? [o.position, o.ruleNote] : o.kind))).toEqual([
      [1, "Language rule: preferred audio and subtitles (ranked first)"],
      [3, "Language rule: not the preferred audio"],
      [2, "Language rule: preferred audio, subtitles not mentioned"],
    ]);
    const english = previewSamples(
      [sample("Movie.2023.1080p.WEB")],
      profile(),
      "movie",
      "FS",
      "en",
    );
    expect(english[0]?.kind === "shown" && english[0].ruleNote).toBeUndefined();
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

describe("previewSamples: stream style", () => {
  it("renders the profile's style, so the editor shows what will be served", () => {
    const shown = (format: FilterProfile["format"]) => {
      const out = previewSamples(
        [sample("Movie.2023.2160p.WEB-DL.DV.x265-B")],
        profile({ format }),
        "movie",
        "FlareStream",
      )[0];
      return out?.kind === "shown" ? out.name : "";
    };
    expect(shown(undefined)).toBe("[TB⚡] FlareStream\n2160p DV");
    expect(shown({ style: "tv" })).toBe("[TB Cached] FlareStream\n2160p DV");
    expect(shown({ style: "custom", name: "{addon}: {resolution}" })).toBe("FlareStream: 2160p");
  });
});
