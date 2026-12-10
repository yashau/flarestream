import { describe, expect, it } from "vite-plus/test";
import type { FormatContext } from "../core/types.ts";
import { formatBytes, formatStream, hashDigest, notWebReady, visualLabel } from "./format.ts";
import { candidate, episodeReq, GB, movieMeta, movieReq, showMeta } from "./testing.ts";

const ctx: FormatContext = {
  addonName: "FlareStream",
  playUrl: "https://example.test/u/tok/play/abc/x",
  meta: movieMeta,
  req: movieReq,
  debrid: "torbox",
};

describe("formatStream", () => {
  it("formats a cached 4K remux", () => {
    const c = candidate(
      "Inception.2010.2160p.UHD.BluRay.REMUX.DV.HDR10.HEVC.TrueHD.7.1.Atmos.MULTi-FGT",
      { cached: true, sizeGb: 60, seeders: 42, origin: "TorrentLeech" },
    );
    const s = formatStream(c, ctx);
    expect(s.name).toBe("[TB⚡] FlareStream\n2160p DV");
    expect(s.url).toBe(ctx.playUrl);
    expect(s.description.split("\n")).toEqual([
      "Inception.2010.2160p.UHD.BluRay.REMUX.DV.HDR10.HEVC.TrueHD.7.1.Atmos.MULTi-FGT",
      "2160p • BluRay REMUX • HEVC • DV · HDR10",
      "🔊 Atmos TrueHD 7.1 • 🌐 MULTI",
      "💾 60.0 GB • 👤 42 • 🔎 TorrentLeech",
    ]);
    expect(s.behaviorHints).toEqual({
      bingeGroup: "flarestream|2160p|remux|dv+hdr10|hevc|fgt",
      filename: c.result.title,
    });
  });

  it("shows the detected audio languages and subtitles", () => {
    const line = (name: string, meta = movieMeta) =>
      formatStream(candidate(name), { ...ctx, meta }).description.split("\n")[2];
    const english = { ...movieMeta, originalLanguage: "en" };
    expect(line("Inception (2010) BDRip 1080p | D, Sub Rus, Eng RUS ENG")).toBe(
      "🌐 EN / RU • 💬 EN / RU",
    );
    expect(line("Inception (2010) Bluray 1080p AAC Dual Audio PT-BR", english)).toBe(
      "🔊 AAC • 🌐 PT / EN / MULTI",
    );
    // untagged: the title's original language, when known
    expect(line("Inception.2010.1080p.WEB.AAC.x264", english)).toBe("🔊 AAC • 🌐 EN");
    expect(line("Inception.2010.1080p.WEB.AAC.x264")).toBe("🔊 AAC");
    const anime = { ...showMeta, title: "Sousou no Frieren", originalLanguage: "ja", anidbId: 1 };
    expect(line("[SubsPlease] Sousou no Frieren - 05 (1080p) [AAC]", anime)).toBe(
      "🔊 AAC • 🌐 JA • 💬 EN",
    );
  });

  it("tags the name with the debrid service and its cache state", () => {
    const name = (cached: boolean | null, debrid: FormatContext["debrid"]) =>
      formatStream(candidate("Inception.2010.1080p.WEB", { cached }), { ...ctx, debrid }).name;
    expect(name(true, "torbox")).toBe("[TB⚡] FlareStream\n1080p");
    expect(name(false, "torbox")).toBe("[TB⬇️] FlareStream\n1080p");
    expect(name(null, "torbox")).toBe("[TB❓] FlareStream\n1080p");
    expect(name(true, "realdebrid")).toBe("[RD⚡] FlareStream\n1080p");
    expect(name(false, "realdebrid")).toBe("[RD⬇️] FlareStream\n1080p");
    expect(name(null, "realdebrid")).toBe("[RD❓] FlareStream\n1080p");
    // no service known (e.g. a caller without an account): the glyph alone
    expect(name(true, undefined)).toBe("[⚡] FlareStream\n1080p");
  });

  it("shows the bolt only inside the tag", () => {
    const s = formatStream(candidate("Inception.2010.2160p.WEB-DL.DV", { cached: true }), ctx);
    expect(s.name.split("⚡")).toHaveLength(2);
    expect(s.name.startsWith("[TB⚡] ")).toBe(true);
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
    expect(s.behaviorHints?.bingeGroup).toBe(`flarestream|pack|${hashDigest(c.infoHash)}`);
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
    expect(s.name).toBe("[TB⚡] FlareStream\nSD?");
    expect(s.description).toBe("Inception");
    expect(s.behaviorHints?.videoSize).toBeUndefined();
  });
});

describe("formatStream: short name", () => {
  const name = (title: string, cached: boolean | null = true) =>
    formatStream(candidate(title, { cached }), ctx).name;
  it.each([
    ["Inception.2010.2160p.WEB-DL.DV.H.265", true, "[TB⚡] FlareStream\n2160p DV"],
    ["Inception.2010.2160p.WEB-DL.DV.HDR10.H.265", null, "[TB❓] FlareStream\n2160p DV"],
    ["Inception.2010.2160p.WEB-DL.HDR10+.H.265", false, "[TB⬇️] FlareStream\n2160p HDR10+"],
    ["Inception.2010.2160p.WEB-DL.HDR.H.265", true, "[TB⚡] FlareStream\n2160p HDR"],
    ["Inception.2010.2160p.HLG.HDTV.H.265", true, "[TB⚡] FlareStream\n2160p HDR"],
    ["Inception.2010.1080p.BluRay.x264", true, "[TB⚡] FlareStream\n1080p"],
  ] as const)("%s (cached %s) -> %j", (title, cached, expected) => {
    expect(name(title, cached)).toBe(expected);
  });
});

describe("formatStream: DV, binge group, filename, notWebReady", () => {
  const quality = (title: string) => formatStream(candidate(title), ctx).description.split("\n")[1];

  it("shows DV-only distinctly from DV with an HDR fallback layer", () => {
    expect(quality("Inception.2010.2160p.WEB-DL.DV.H.265")).toBe("2160p • WEB-DL • HEVC • DV");
    expect(quality("Inception.2010.2160p.WEB-DL.DV.HDR10.H.265")).toBe(
      "2160p • WEB-DL • HEVC • DV · HDR10",
    );
    expect(quality("Inception.2010.2160p.WEB-DL.DV.HDR10+.H.265")).toBe(
      "2160p • WEB-DL • HEVC • DV · HDR10+",
    );
    expect(visualLabel(["hdr10", "10bit"])).toBe("HDR10 · 10bit");
    expect(visualLabel([])).toBe("");
  });

  it("binges a series pack on that very torrent, by a digest (never the hash itself)", () => {
    const hash = "0123456789abcdef0123456789abcdef01234567";
    const series = { ...ctx, meta: showMeta, req: episodeReq(1, 1) };
    const group = (title: string, h: string) =>
      formatStream(candidate(title, { hash: h }), series).behaviorHints?.bingeGroup ?? "";
    const pack = group("Breaking.Bad.S01.1080p.BluRay.x264-ROVERS", hash);
    expect(pack).toBe(`flarestream|pack|${hashDigest(hash)}`);
    expect(pack).toMatch(/^flarestream\|pack\|[0-9a-f]{8}$/);
    expect(pack.toLowerCase()).not.toContain(hash);
    expect(pack.toLowerCase()).not.toContain(hash.slice(0, 8));
    // the same torrent always gets the same group; another torrent of equal quality does not
    expect(group("Breaking.Bad.S01.1080p.BluRay.x264-ROVERS", hash.toUpperCase())).toBe(pack);
    expect(group("Breaking.Bad.S01.1080p.BluRay.x264-ROVERS", "f".repeat(40))).not.toBe(pack);
    // multi-season, complete series and multi-episode releases are packs too
    for (const title of [
      "Breaking.Bad.S01-S03.1080p.WEB",
      "Breaking.Bad.Complete.Series.1080p",
      "Breaking.Bad.S01E01-E03.1080p.WEB",
    ]) {
      expect(group(title, hash)).toBe(pack);
    }
  });

  it("binges single episodes on the quality key plus the release group", () => {
    const series = { ...ctx, meta: showMeta, req: episodeReq(1, 2) };
    const group = (title: string, hash: string) =>
      formatStream(candidate(title, { hash }), series).behaviorHints?.bingeGroup;
    const ntb = group("Breaking.Bad.S01E02.1080p.WEB-DL.x264-NTb", "a".repeat(40));
    expect(ntb).toBe("flarestream|1080p|webdl|sdr|avc|ntb");
    // the hash plays no part: the next episode's NTb release joins the group
    expect(group("Breaking.Bad.S01E03.1080p.WEB-DL.x264-NTB", "b".repeat(40))).toBe(ntb);
    expect(group("Breaking.Bad.S01E03.1080p.WEB-DL.x264-FLUX", "c".repeat(40))).toBe(
      "flarestream|1080p|webdl|sdr|avc|flux",
    );
    // no release group: the quality key alone
    expect(group("Breaking Bad S01E02 1080p WEB-DL x264", "d".repeat(40))).toBe(
      "flarestream|1080p|webdl|sdr|avc",
    );
  });

  it("keeps the quality key for movies, whatever the name says about packs", () => {
    const c = candidate("Inception.2010.1080p.BluRay.x264-GRP", { hash: "e".repeat(40) });
    expect(formatStream(c, ctx).behaviorHints?.bingeGroup).toBe(
      "flarestream|1080p|bluray|sdr|avc|grp",
    );
    const box = candidate("Inception.COMPLETE.1080p.BluRay.x264-GRP", { hash: "e".repeat(40) });
    expect(box.parsed.isComplete).toBe(true);
    expect(formatStream(box, ctx).behaviorHints?.bingeGroup).toBe(
      "flarestream|1080p|bluray|sdr|avc|grp",
    );
  });

  it("digests hashes to 8 stable hex characters", () => {
    expect(hashDigest("a".repeat(40))).toMatch(/^[0-9a-f]{8}$/);
    expect(hashDigest("a".repeat(40))).toBe(hashDigest("A".repeat(40)));
    expect(hashDigest("a".repeat(40))).not.toBe(hashDigest("b".repeat(40)));
  });

  it("uses the bare file name (no folders) and the file's size", () => {
    const file = { id: "7", name: "Pack/Season 01/Extras-free/Show.S01E02.mkv", sizeBytes: 1234 };
    const s = formatStream(candidate("Show.S01.1080p.WEB", { file }), ctx);
    expect(s.behaviorHints?.filename).toBe("Show.S01E02.mkv");
    expect(s.behaviorHints?.videoSize).toBe(1234);
    const win = { id: "8", name: "Pack\\Show.S01E03.mkv", sizeBytes: 99 };
    expect(
      formatStream(candidate("Show.S01.1080p.WEB", { file: win }), ctx).behaviorHints,
    ).toMatchObject({ filename: "Show.S01E03.mkv", videoSize: 99 });
  });

  it("sends the selected file's OpenSubtitles hash as videoHash, when known", () => {
    const file = { id: "1", name: "Inception.2010.1080p.mkv", sizeBytes: 7 };
    const withHash = { ...file, videoHash: "8e245d9679d31e12" };
    const hinted = formatStream(candidate("Inception.2010.1080p", { file: withHash }), ctx);
    expect(hinted.behaviorHints).toMatchObject({
      videoHash: "8e245d9679d31e12",
      videoSize: 7,
      filename: "Inception.2010.1080p.mkv",
    });
    const plain = formatStream(candidate("Inception.2010.1080p", { file }), ctx);
    expect(plain.behaviorHints?.videoHash).toBeUndefined();
    expect(formatStream(candidate("Inception.2010.1080p"), ctx).behaviorHints).not.toHaveProperty(
      "videoHash",
    );
  });

  it("leaves notWebReady unset for direct debrid links (default policy)", () => {
    const file = { id: "1", name: "Inception.2010.1080p.x265.DTS.mkv", sizeBytes: 5 };
    const s = formatStream(candidate("Inception.2010.1080p.BluRay.x265.DTS", { file }), ctx);
    expect(s.behaviorHints?.notWebReady).toBeUndefined();
  });

  it("can flag non-web formats when that policy is chosen", () => {
    const c = (title: string, name?: string) =>
      candidate(title, name ? { file: { id: "1", name, sizeBytes: 1 } } : {});
    const p = "non-web-formats" as const;
    expect(notWebReady(c("Inception.2010.1080p.WEB.x264.AAC", "a.mp4"), p)).toBe(false);
    expect(notWebReady(c("Inception.2010.1080p.WEB.x264.AAC", "a.mkv"), p)).toBe(true);
    expect(notWebReady(c("Inception.2010.1080p.WEB.x265.AAC", "a.mp4"), p)).toBe(true);
    expect(notWebReady(c("Inception.2010.1080p.WEB.x264.DDP5.1", "a.mp4"), p)).toBe(true);
    expect(notWebReady(c("Inception.2010.1080p.WEB.x264.AAC"), p)).toBe(true);
    expect(notWebReady(c("Inception.2010.1080p.WEB.x265.DTS", "a.mkv"), "never")).toBe(false);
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
