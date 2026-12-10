import { describe, expect, it } from "vite-plus/test";
import type { FormatContext } from "../core/types.ts";
import { formatBytes, formatStream } from "./format.ts";
import { candidate, episodeReq, GB, movieMeta, movieReq, showMeta } from "./testing.ts";

const ctx: FormatContext = {
  addonName: "FlareStream",
  playUrl: "https://example.test/u/tok/play/abc/x",
  meta: movieMeta,
  req: movieReq,
};

describe("formatStream", () => {
  it("formats a cached 4K remux", () => {
    const c = candidate(
      "Inception.2010.2160p.UHD.BluRay.REMUX.DV.HDR10.HEVC.TrueHD.7.1.Atmos.MULTi-FGT",
      { cached: true, sizeGb: 60, seeders: 42, origin: "TorrentLeech" },
    );
    const s = formatStream(c, ctx);
    expect(s.name).toBe("FlareStream\n4K ⚡");
    expect(s.url).toBe(ctx.playUrl);
    expect(s.description.split("\n")).toEqual([
      "Inception.2010.2160p.UHD.BluRay.REMUX.DV.HDR10.HEVC.TrueHD.7.1.Atmos.MULTi-FGT",
      "2160p • BluRay REMUX • HEVC • DV HDR10",
      "🔊 Atmos TrueHD 7.1 • 🌐 MULTI",
      "💾 60.0 GB • 👤 42 • 🔎 TorrentLeech",
    ]);
    expect(s.behaviorHints).toEqual({
      bingeGroup: "flarestream|2160p|remux|dv+hdr10|hevc",
      filename: c.result.title,
    });
  });

  it("marks uncached and unknown availability", () => {
    expect(formatStream(candidate("Inception.2010.1080p.WEB", { cached: false }), ctx).name).toBe(
      "FlareStream\n1080p ⏳",
    );
    expect(formatStream(candidate("Inception.2010.720p.WEB", { cached: null }), ctx).name).toBe(
      "FlareStream\n720p ⏳",
    );
  });

  it("uses the selected file for the title, size, filename and videoSize", () => {
    const file = {
      id: "3",
      name: "Breaking.Bad.S01/Breaking.Bad.S01E02.1080p.mkv",
      sizeBytes: 3 * GB,
    };
    const c = candidate("Breaking.Bad.S01.1080p.BluRay.x264-ROVERS", { sizeGb: 40, file });
    const s = formatStream(c, { ...ctx, meta: showMeta, req: episodeReq(1, 2) });
    const lines = s.description.split("\n");
    expect(lines[0]).toBe("Breaking.Bad.S01E02.1080p.mkv");
    expect(lines).toContain("💾 3.00 GB • 👤 10 • 🔎 Indexer");
    expect(lines[lines.length - 1]).toBe("📦 Season 1 pack");
    expect(s.behaviorHints?.filename).toBe("Breaking.Bad.S01E02.1080p.mkv");
    expect(s.behaviorHints?.videoSize).toBe(3 * GB);
    expect(s.behaviorHints?.bingeGroup).toBe("flarestream|1080p|bluray|sdr|avc");
  });

  it("notes multi-season packs, complete series and multi-episode releases", () => {
    const note = (title: string) =>
      formatStream(candidate(title), ctx).description.split("\n").pop();
    expect(note("Breaking.Bad.S01-S03.1080p")).toBe("📦 Seasons 1–3 pack");
    expect(note("Breaking.Bad.Complete.Series.1080p")).toBe("📦 Complete series");
    expect(note("Breaking.Bad.S01E02-E04.1080p")).toBe("📦 Episodes 2–4");
  });

  it("omits unknown parts instead of printing blanks", () => {
    const c = candidate("Inception", { sizeGb: null, seeders: null, origin: "" });
    const s = formatStream(c, ctx);
    expect(s.name).toBe("FlareStream\nSD? ⚡");
    expect(s.description).toBe("Inception");
    expect(s.behaviorHints?.videoSize).toBeUndefined();
  });
});

describe("formatBytes", () => {
  it.each([
    [512 * 1024 ** 2, "512 MB"],
    [1.5 * GB, "1.50 GB"],
    [12.34 * GB, "12.3 GB"],
  ])("%d -> %s", (bytes, label) => {
    expect(formatBytes(bytes)).toBe(label);
  });
});
