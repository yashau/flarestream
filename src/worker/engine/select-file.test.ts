import { describe, expect, it } from "vite-plus/test";
import type { DebridFile, PlayTarget } from "../core/types.ts";
import { selectFile } from "./select-file.ts";

const MB = 1024 ** 2;

function files(...entries: [name: string, sizeMb: number][]): DebridFile[] {
  return entries.map(([name, mb], i) => ({ id: String(i), name, sizeBytes: mb * MB }));
}

function ep(season: number, episode: number, title?: string, extra: Partial<PlayTarget> = {}) {
  return {
    infoHash: "a".repeat(40),
    type: "series" as const,
    season,
    episode,
    title: title ?? null,
    ...extra,
  };
}

const movieTarget: PlayTarget = {
  infoHash: "b".repeat(40),
  type: "movie",
  season: null,
  episode: null,
};

const pick = (fs: DebridFile[], t: PlayTarget) => selectFile(fs, t)?.name ?? null;

describe("selectFile: movies", () => {
  it("picks the largest video, ignoring samples, extras and non-video files", () => {
    const fs = files(
      ["Movie.2019.1080p/Movie.2019.1080p.mkv", 8000],
      ["Movie.2019.1080p/Sample/movie-sample.mkv", 50],
      ["Movie.2019.1080p/Extras/Making Of.mkv", 9000],
      ["Movie.2019.1080p/Movie.2019.1080p.nfo", 1],
      ["Movie.2019.1080p/Movie.2019.1080p.iso", 40000],
      ["Movie.2019.1080p/Featurettes/Deleted.mkv", 9500],
    );
    expect(pick(fs, movieTarget)).toBe("Movie.2019.1080p/Movie.2019.1080p.mkv");
  });
  it("accepts every supported video extension", () => {
    for (const ext of ["mkv", "mp4", "avi", "m2ts", "ts", "webm", "mov", "wmv"]) {
      expect(pick(files([`Movie.${ext}`, 100]), movieTarget)).toBe(`Movie.${ext}`);
    }
  });
  it("returns null when there is no playable video", () => {
    expect(pick(files(["Movie.rar", 5000], ["sample.mkv", 20]), movieTarget)).toBeNull();
    expect(selectFile([], movieTarget)).toBeNull();
  });
  it("uses the fileId hint when it points at a valid video", () => {
    const fs = files(["A.mkv", 100], ["B.mkv", 200]);
    expect(selectFile(fs, { ...movieTarget, fileId: "0" })?.name).toBe("A.mkv");
  });
});

describe("selectFile: series packs", () => {
  it("finds SxxEyy files in a flat season pack", () => {
    const fs = files(
      ["Show.S01.1080p/Show.S01E01.1080p.mkv", 1000],
      ["Show.S01.1080p/Show.S01E02.1080p.mkv", 1000],
      ["Show.S01.1080p/Show.S01E03.1080p.mkv", 1000],
    );
    expect(pick(fs, ep(1, 2, "Show.S01.1080p"))).toBe("Show.S01.1080p/Show.S01E02.1080p.mkv");
  });
  it("finds the episode in a multi-season pack with season folders", () => {
    const fs = files(
      ["Show S01-S03/Season 01/Show S01E05.mkv", 900],
      ["Show S01-S03/Season 02/Show S02E05.mkv", 900],
      ["Show S01-S03/Season 03/Show S03E05.mkv", 900],
    );
    expect(pick(fs, ep(2, 5, "Show S01-S03"))).toBe("Show S01-S03/Season 02/Show S02E05.mkv");
  });
  it("uses the season folder for episode-only file names", () => {
    const fs = files(
      ["Show/Season 01/Show - 02.mkv", 700],
      ["Show/Season 02/Show - 02.mkv", 700],
      ["Show/Season 02/Show - 03.mkv", 700],
    );
    expect(pick(fs, ep(2, 2, "Show Complete Series"))).toBe("Show/Season 02/Show - 02.mkv");
    expect(pick(fs, ep(1, 2, "Show Complete Series"))).toBe("Show/Season 01/Show - 02.mkv");
  });
  it("uses a single-season torrent name for E02-only file names", () => {
    const fs = files(["Show.S03.1080p/E01.mkv", 700], ["Show.S03.1080p/E02.mkv", 700]);
    expect(pick(fs, ep(3, 2, "Show.S03.1080p.WEB-DL"))).toBe("Show.S03.1080p/E02.mkv");
  });
  it("handles leading-number file names inside a season folder", () => {
    const fs = files(["Show/Season 1/01 - Pilot.mkv", 700], ["Show/Season 1/02 - Second.mkv", 700]);
    expect(pick(fs, ep(1, 2, "Show"))).toBe("Show/Season 1/02 - Second.mkv");
  });
  it("refuses episode-only files when the season is ambiguous", () => {
    const fs = files(["Show S01-S03/E02.mkv", 700], ["Show S01-S03/E03.mkv", 700]);
    expect(pick(fs, ep(2, 2, "Show S01-S03"))).toBeNull();
  });
  it("returns null when the requested episode is missing (never a wrong episode)", () => {
    const fs = files(["Show.S01/Show.S01E01.mkv", 1000], ["Show.S01/Show.S01E02.mkv", 1000]);
    expect(pick(fs, ep(1, 9, "Show.S01"))).toBeNull();
    expect(pick(fs, ep(2, 1, "Show.S01"))).toBeNull();
  });
  it("skips samples of the right episode", () => {
    const fs = files(
      ["Show.S01E02/Show.S01E02.sample.mkv", 30],
      ["Show.S01E02/Sample/Show.S01E02.mkv", 40],
      ["Show.S01E02/Show.S01E02.mkv", 1200],
    );
    expect(pick(fs, ep(1, 2, "Show.S01E02"))).toBe("Show.S01E02/Show.S01E02.mkv");
  });
  it("matches multi-episode files", () => {
    const fs = files(["Show.S01/Show.S01E01E02.mkv", 2000], ["Show.S01/Show.S01E03.mkv", 1000]);
    expect(pick(fs, ep(1, 2, "Show.S01"))).toBe("Show.S01/Show.S01E01E02.mkv");
  });
  it("accepts a lone untagged file in a single-episode torrent", () => {
    const fs = files(["Show.S01E02.1080p/video.mkv", 1200], ["Show.S01E02.1080p/info.txt", 1]);
    expect(pick(fs, ep(1, 2, "Show.S01E02.1080p.WEB"))).toBe("Show.S01E02.1080p/video.mkv");
    expect(pick(fs, ep(1, 3, "Show.S01E02.1080p.WEB"))).toBeNull();
  });
  it("does not let resolution or codec numbers pose as episodes", () => {
    const fs = files(["Show.S01/Show.x264.1080p.mkv", 1200], ["Show.S01/Show.H.265.mkv", 1200]);
    expect(pick(fs, ep(1, 264, "Show.S01"))).toBeNull();
    expect(pick(fs, ep(1, 265, "Show.S01"))).toBeNull();
  });
  it("matches anime absolute numbers when the target carries absoluteEpisode", () => {
    const fs = files(
      ["[Group] One Piece (1090-1100)/[Group] One Piece - 1099 [1080p].mkv", 500],
      ["[Group] One Piece (1090-1100)/[Group] One Piece - 1100 [1080p].mkv", 500],
    );
    const t = ep(21, 50, "[Group] One Piece (1090-1100) [1080p]", { absoluteEpisode: 1100 });
    expect(pick(fs, t)).toBe("[Group] One Piece (1090-1100)/[Group] One Piece - 1100 [1080p].mkv");
  });
  it("handles Windows-style separators", () => {
    const fs = files(["Show\\Season 02\\Show - 04.mkv", 700]);
    expect(pick(fs, ep(2, 4, "Show"))).toBe("Show\\Season 02\\Show - 04.mkv");
  });
});

describe("selectFile: preferences and fallbacks", () => {
  it("prefers a single-episode file over a bigger multi-episode file", () => {
    const fs = files(
      ["Show.S01/Show.S01E01E02.mkv", 3000],
      ["Show.S01/Show.S01E02.mkv", 1000],
      ["Show.S01/Show.S01E03.mkv", 1000],
    );
    expect(pick(fs, ep(1, 2, "Show.S01"))).toBe("Show.S01/Show.S01E02.mkv");
    expect(pick(fs, ep(1, 1, "Show.S01"))).toBe("Show.S01/Show.S01E01E02.mkv");
  });
  it("keeps season-less complete packs resolvable at file level", () => {
    const fs = files(
      ["Show.Complete.Series/Show.S04E01.mkv", 900],
      ["Show.Complete.Series/Show.S05E16.mkv", 900],
    );
    expect(pick(fs, ep(5, 16, "Show.Complete.Series.1080p"))).toBe(
      "Show.Complete.Series/Show.S05E16.mkv",
    );
    expect(pick(fs, ep(5, 15, "Show.Complete.Series.1080p"))).toBeNull();
  });
  it("falls back to the air date for daily shows", () => {
    const fs = files(
      ["Daily.Show.2024.01/Daily.Show.2024.01.15.Guest.mkv", 800],
      ["Daily.Show.2024.01/Daily.Show.2024.01.16.Guest.mkv", 800],
    );
    const target = ep(29, 10, "Daily.Show.2024.01.720p", { airDate: "2024-01-16" });
    expect(pick(fs, target)).toBe("Daily.Show.2024.01/Daily.Show.2024.01.16.Guest.mkv");
    expect(pick(fs, ep(29, 10, "Daily.Show.2024.01.720p", { airDate: "2024-01-17" }))).toBeNull();
    expect(pick(fs, ep(29, 10, "Daily.Show.2024.01.720p"))).toBeNull();
  });
  it("accepts a lone untagged file in a single dated-episode torrent", () => {
    const fs = files(["Daily.Show.2024.01.15/video.mkv", 800]);
    const target = ep(29, 10, "Daily.Show.2024.01.15.720p.WEB", { airDate: "2024-01-15" });
    expect(pick(fs, target)).toBe("Daily.Show.2024.01.15/video.mkv");
  });
});

describe("selectFile: a pack of other episodes", () => {
  const name =
    "【高清剧集网发布 www.DDHDTV.com】侠探杰克.第四季[第01-03集][简繁英字幕].Reacher.S04.2160p.AMZN.WEB-DL.DDP.5.1.Atmos-ADWeb";
  const fs = files(
    ["Reacher.S04/侠探杰克.第四季.第01集.2160p.mkv", 6000],
    ["Reacher.S04/侠探杰克.第四季.第02集.2160p.mkv", 6500],
    ["Reacher.S04/侠探杰克.第四季.第03集.2160p.mkv", 7000],
  );
  it("finds nothing for E08 rather than another episode", () => {
    expect(pick(fs, ep(4, 8, name))).toBeNull();
  });
  it("picks the episode the CJK file name states", () => {
    expect(pick(fs, ep(4, 2, name))).toBe("Reacher.S04/侠探杰克.第四季.第02集.2160p.mkv");
  });
});
