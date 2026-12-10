import { describe, expect, it } from "vite-plus/test";
import type { StreamFormat } from "@shared/stream-format.ts";
import type { Candidate, FormatContext } from "../core/types.ts";
import { DESCRIPTION_LIMITS, formatStream, NAME_LIMITS } from "./format.ts";
import { candidate, episodeReq, GB, movieMeta, movieReq, showMeta } from "./testing.ts";

const ctx: FormatContext = {
  addonName: "FlareStream",
  playUrl: "https://stream.example.com/u/tok/play/abc/x",
  meta: { ...movieMeta, originalLanguage: "en", runtimeMinutes: 148 },
  req: movieReq,
  debrid: "torbox",
};
const remux = (): Candidate => ({
  ...candidate("Inception.2010.2160p.UHD.BluRay.REMUX.DV.HDR10.HEVC.TrueHD.7.1.Atmos.MULTi-FGT", {
    sizeGb: 60,
    seeders: 42,
    origin: "TorrentLeech",
  }),
  inLibrary: true,
});
const pack = () =>
  candidate("Breaking.Bad.S01.1080p.BluRay.x264.DDP5.1-ROVERS", {
    cached: false,
    file: { id: "3", name: "S01/Breaking.Bad.S01E02.1080p.mkv", sizeBytes: 3 * GB },
  });
const series: FormatContext = {
  ...ctx,
  meta: { ...showMeta, originalLanguage: "en", runtimeMinutes: 47 },
  req: episodeReq(1, 2),
};
const styled = (c: Candidate, format: StreamFormat, on: FormatContext = ctx) => {
  const s = formatStream(c, { ...on, format });
  return { name: s.name, description: s.description };
};

describe("stream styles", () => {
  it("Default chosen explicitly is exactly the unstyled output", () => {
    for (const [c, on] of [
      [remux(), ctx],
      [pack(), series],
    ] as const) {
      const plain = formatStream(c, on);
      expect(styled(c, { style: "default" }, on)).toEqual({
        name: plain.name,
        description: plain.description,
      });
    }
  });

  it("Compact: the tag and quality only, two short lines", () => {
    expect(styled(remux(), { style: "compact" })).toEqual({
      name: "[TB⚡]\n2160p DV",
      description: "BluRay REMUX · HEVC · Atmos TrueHD 7.1 · EN / MULTI\n60.0 GB · 👤 42 · 📚",
    });
  });

  it("TV-safe: plain text, no emoji anywhere", () => {
    const remuxTv = styled(remux(), { style: "tv" });
    expect(remuxTv).toEqual({
      name: "[TB Cached] FlareStream\n2160p DV",
      description: [
        "Inception.2010.2160p.UHD.BluRay.REMUX.DV.HDR10.HEVC.TrueHD.7.1.Atmos.MULTi-FGT",
        "2160p | BluRay REMUX | HEVC | DV · HDR10",
        "Audio Atmos TrueHD 7.1 | Lang EN / MULTI",
        "60.0 GB | 42 seeders | TorrentLeech",
        "In your library",
      ].join("\n"),
    });
    const packTv = styled(pack(), { style: "tv" }, series);
    expect(packTv.name).toBe("[TB Not cached] FlareStream\n1080p");
    expect(packTv.description.split("\n").at(-1)).toBe("Season 1 pack");
    for (const s of [remuxTv, packTv]) {
      expect(`${s.name}${s.description}`).not.toMatch(/\p{Extended_Pictographic}/u);
    }
    const unknown = styled(candidate("Inception.2010.720p", { cached: null }), { style: "tv" });
    expect(unknown.name).toBe("[TB Cache unknown] FlareStream\n720p");
    // service and state first; without a known service, the state alone
    const rd = formatStream(remux(), { ...ctx, debrid: "realdebrid", format: { style: "tv" } });
    expect(rd.name).toBe("[RD Cached] FlareStream\n2160p DV");
    const none = formatStream(remux(), { ...ctx, debrid: undefined, format: { style: "tv" } });
    expect(none.name).toBe("[Cached] FlareStream\n2160p DV");
  });

  it("Detailed: every fact, including bitrate and release group", () => {
    const lines = styled(remux(), { style: "detailed" }).description.split("\n");
    expect(lines).toEqual([
      "📄 Inception.2010.2160p.UHD.BluRay.REMUX.DV.HDR10.HEVC.TrueHD.7.1.Atmos.MULTi-FGT",
      "2160p • BluRay REMUX • HEVC • DV · HDR10",
      "🔊 Atmos TrueHD 7.1",
      "🌐 Audio: EN / MULTI",
      // 60 GiB over 148 minutes
      "💾 60.0 GB • 📈 58.0 Mb/s",
      "👤 42 seeders • 🏷️ FGT",
      "🔎 TorrentLeech",
      "📚 In your library",
    ]);
  });

  it("Custom: the person's own templates, every field available", () => {
    const format: StreamFormat = {
      style: "custom",
      name: "{service}{cache} {resolution}",
      description:
        '{join:" / "}{group}{|}{channels}{|}{audioFormats}{|}{bitrate}{/join}\n{?pack}{pack}{/pack}{!pack}single{/pack}',
    };
    expect(styled(remux(), format)).toEqual({
      name: "TB⚡ 2160p",
      description: "FGT / 7.1 / Atmos TrueHD / 58.0 Mb/s\nsingle",
    });
    expect(styled(pack(), format, series)).toEqual({
      name: "TB⬇️ 1080p",
      description: "ROVERS / 5.1 / DD+ / 9.1 Mb/s\nSeason 1 pack",
    });
  });

  it("falls back to Default for a custom template that doesn't parse (stored before a fix)", () => {
    const broken = styled(remux(), { style: "custom", name: "{nope}" });
    expect(broken).toEqual(styled(remux(), { style: "default" }));
  });

  it("never lets a release name add lines, and caps what a template produces", () => {
    const sneaky = candidate("Inception.2010.1080p\nFAKE LINE\u0007", { cached: true });
    const lines = styled(sneaky, { style: "default" }).description.split("\n");
    expect(lines[0]).toBe("Inception.2010.1080p FAKE LINE");
    expect(lines).not.toContain("FAKE LINE");

    const huge: StreamFormat = {
      style: "custom",
      name: "{release}\n".repeat(20),
      description: "{release} {release} {release}\n".repeat(60),
    };
    const s = styled(remux(), huge);
    expect(s.name.split("\n").length).toBeLessThanOrEqual(NAME_LIMITS.lines);
    expect(s.name.length).toBeLessThanOrEqual(NAME_LIMITS.chars);
    expect(s.description.split("\n").length).toBeLessThanOrEqual(DESCRIPTION_LIMITS.lines);
    expect(s.description.length).toBeLessThanOrEqual(DESCRIPTION_LIMITS.chars);
  });

  it("a name that renders empty becomes the addon's name", () => {
    expect(styled(remux(), { style: "custom", name: "{?subs}{subs}{/subs}" }).name).toBe(
      "FlareStream",
    );
  });
});
