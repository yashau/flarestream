/**
 * The Default stream style, pinned: every stream below must keep exactly this name and
 * description. Custom templates and the other styles must never change it.
 */
import { describe, expect, it } from "vite-plus/test";
import type { Candidate, FormatContext } from "../core/types.ts";
import { formatStream } from "./format.ts";
import { candidate, episodeReq, GB, movieMeta, movieReq, showMeta } from "./testing.ts";

const movie: FormatContext = {
  addonName: "FlareStream",
  playUrl: "https://stream.example.com/u/tok/play/abc/x",
  meta: { ...movieMeta, originalLanguage: "en", runtimeMinutes: 148 },
  req: movieReq,
  debrid: "torbox",
};
const episode: FormatContext = {
  ...movie,
  meta: { ...showMeta, originalLanguage: "en", runtimeMinutes: 47 },
  req: episodeReq(1, 2),
};
const anime: FormatContext = {
  ...episode,
  meta: { ...showMeta, title: "Sousou no Frieren", originalLanguage: "ja", anidbId: 1 },
};

const inLibrary = (c: Candidate): Candidate => ({ ...c, inLibrary: true });
const withOrigins = (c: Candidate, origins: string[]): Candidate => ({
  ...c,
  result: { ...c.result, origins },
});

/** [label, candidate, context] */
const SNAPSHOT_STREAMS: [string, Candidate, FormatContext][] = [
  [
    "4K remux, cached, every field",
    withOrigins(
      candidate("Inception.2010.2160p.UHD.BluRay.REMUX.DV.HDR10.HEVC.TrueHD.7.1.Atmos.MULTi-FGT", {
        sizeGb: 60,
        seeders: 42,
        origin: "TorrentLeech",
      }),
      ["Indexer A", "Indexer B"],
    ),
    movie,
  ],
  [
    "web-dl, not cached",
    candidate("Inception.2010.1080p.WEB-DL.DDP5.1.H.264-NTb", { cached: false }),
    movie,
  ],
  [
    "real-debrid, unknown",
    candidate("Inception.2010.720p.BluRay.x264.AAC-YTS", { cached: null, seeders: 0 }),
    { ...movie, debrid: "realdebrid" },
  ],
  [
    "no service",
    candidate("Inception.2010.1080p.WEBRip.x265.10bit", {}),
    { ...movie, debrid: undefined },
  ],
  [
    "in the library, reported uncached",
    inLibrary(candidate("Inception.2010.2160p.WEB-DL.HDR10+.H.265", { cached: false })),
    movie,
  ],
  ["nothing known", candidate("Inception", { sizeGb: null, seeders: null, origin: "" }), movie],
  [
    "languages and subtitles",
    candidate("Inception (2010) BDRip 1080p | D, Sub Rus, Eng RUS ENG", { sizeGb: 0.7 }),
    movie,
  ],
  [
    "season pack with a selected file",
    candidate("Breaking.Bad.S01.1080p.BluRay.x264-ROVERS", {
      sizeGb: 40,
      file: { id: "3", name: "Breaking.Bad.S01/Breaking.Bad.S01E02.1080p.mkv", sizeBytes: 3 * GB },
    }),
    episode,
  ],
  ["multi-season pack", candidate("Breaking.Bad.S01-S03.1080p.WEB.HLG"), episode],
  [
    "complete series",
    candidate("Breaking.Bad.Complete.Series.720p.HDTV.MPEG2.DTS-HD.MA.5.1"),
    episode,
  ],
  ["multi-episode", candidate("Breaking.Bad.S01E02-E04.480p.DVDRip.XviD.MP3.2.0"), episode],
  [
    "anime fansub",
    candidate("[SubsPlease] Sousou no Frieren - 05 (1080p) [AAC]", { sizeGb: 1.4 }),
    anime,
  ],
  ["3d sd cam", candidate("Inception.2010.3D.CAM.AV1.Opus.1.0"), movie],
];

describe("Default stream style (pinned)", () => {
  it.each(SNAPSHOT_STREAMS)("%s", (_label, c, ctx) => {
    const s = formatStream(c, ctx);
    expect({ name: s.name, description: s.description }).toMatchSnapshot();
  });
});
