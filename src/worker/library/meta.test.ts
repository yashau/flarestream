import { describe, expect, it } from "vite-plus/test";
import type { DebridFile } from "../core/types.ts";
import { parseRelease } from "../engine/title.ts";
import { groupLibrary, type LibraryGroup } from "./groups.ts";
import {
  groupVideos,
  libraryMeta,
  libraryStream,
  parseFslibId,
  selectVideos,
  videoId,
} from "./meta.ts";

const H1 = "1".repeat(40);
const H2 = "2".repeat(40);
const ADDED = "2026-06-01T00:00:00.000Z";

function series(): LibraryGroup {
  const [g] = groupLibrary(
    [
      { hash: H1, name: "[Grp] Some Anime (01-02) (1080p) [Batch]", size: 2e9, added: ADDED },
      { hash: H2, name: "[Other] Some Anime - 02 (720p)", size: 5e8, added: null },
    ],
    parseRelease,
  );
  return g as LibraryGroup;
}

const files = new Map<string, DebridFile[] | undefined>([
  [
    H1,
    [
      { id: "10", name: "Batch/[Grp] Some Anime - 01 (1080p).mkv", sizeBytes: 1e9 },
      { id: "11", name: "Batch/[Grp] Some Anime - 02 (1080p).mkv", sizeBytes: 1e9 },
      { id: "12", name: "Batch/Creditless Opening.mkv", sizeBytes: 1e8 },
      { id: "13", name: "Batch/readme.txt", sizeBytes: 10 },
    ],
  ],
]);

describe("parseFslibId", () => {
  it("reads items, episodes, files and whole torrents, and rejects anything else", () => {
    expect(parseFslibId("fslib:some-anime")).toEqual({ key: "some-anime" });
    expect(parseFslibId("fslib:some-anime:s1e2")).toEqual({
      key: "some-anime",
      video: { kind: "episode", season: 1, episode: 2 },
    });
    expect(parseFslibId(`fslib:x.1999:f${H1}.10`)).toEqual({
      key: "x.1999",
      video: { kind: "file", hash: H1, fileId: "10" },
    });
    expect(parseFslibId(`fslib:x:t${H2}`)).toEqual({
      key: "x",
      video: { kind: "torrent", hash: H2 },
    });
    for (const bad of ["tt123", "fslib:", "fslib:UPPER", "fslib:x:s1", "fslib:x:s1e1:more"]) {
      expect(parseFslibId(bad)).toBeNull();
    }
  });
});

describe("library meta", () => {
  it("lists each episode once (from every torrent), un-numbered files as specials", () => {
    const g = series();
    const videos = groupVideos(g, files, parseRelease);
    const meta = libraryMeta(g, null, videos);
    expect(meta).toMatchObject({ id: "fslib:some-anime", type: "series", name: "Some Anime" });
    expect(meta.videos).toEqual([
      {
        id: `fslib:some-anime:f${H1}.12`,
        title: "Creditless Opening.mkv",
        released: ADDED,
        season: 0,
        episode: 1,
      },
      { id: "fslib:some-anime:s1e1", title: "Episode 1", released: ADDED, season: 1, episode: 1 },
      { id: "fslib:some-anime:s1e2", title: "Episode 2", released: ADDED, season: 1, episode: 2 },
    ]);
  });

  it("uses the mapping's name, poster and year when TMDB knows the title", () => {
    const meta = libraryMeta(
      series(),
      { imdbId: null, name: "Some Anime!", poster: "https://img/p.jpg", year: 2024, at: 0 },
      [],
    );
    expect(meta).toMatchObject({
      name: "Some Anime!",
      poster: "https://img/p.jpg",
      releaseInfo: "2024",
    });
  });

  it("plays a movie item by its own id", () => {
    const [g] = groupLibrary(
      [{ hash: H1, name: "Obscure.Film.1971.1080p", size: 1 }],
      parseRelease,
    );
    expect(libraryMeta(g as LibraryGroup, null, []).behaviorHints).toEqual({
      defaultVideoId: "fslib:obscure-film.1971",
    });
  });
});

describe("library streams", () => {
  it("an episode id selects that episode's files across torrents (whole torrent when unlisted)", () => {
    const g = series();
    const videos = groupVideos(g, files, parseRelease);
    const ep2 = selectVideos(g.key, videos, {
      key: g.key,
      video: { kind: "episode", season: 1, episode: 2 },
    });
    expect(ep2.map((v) => [v.entry.item.hash, v.file?.id ?? null])).toEqual([
      [H1, "11"],
      [H2, null],
    ]);
    expect(ep2.map((v) => videoId(g.key, v))).toEqual([
      "fslib:some-anime:s1e2",
      "fslib:some-anime:s1e2",
    ]);
    const special = selectVideos(g.key, videos, {
      key: g.key,
      video: { kind: "file", hash: H1, fileId: "12" },
    });
    expect(special.map((v) => v.file?.id)).toEqual(["12"]);
  });

  it("points at the /play route with the file hint and episode", () => {
    const g = series();
    const [v] = selectVideos(g.key, groupVideos(g, files, parseRelease), {
      key: g.key,
      video: { kind: "episode", season: 1, episode: 1 },
    });
    const s = libraryStream(v!, {
      origin: "https://stream.example.com",
      token: "tok",
      addonName: "FlareStream",
      parse: parseRelease,
      debrid: "realdebrid",
    });
    expect(s.url).toBe(
      `https://stream.example.com/u/tok/play/${H1}/${encodeURIComponent("[Grp] Some Anime - 01 (1080p).mkv")}?s=1&e=1&f=10`,
    );
    // in the person's own account: counts as cached
    expect(s.name).toBe("[RD⚡] FlareStream\n1080p");
    expect(s.behaviorHints).toMatchObject({
      filename: "[Grp] Some Anime - 01 (1080p).mkv",
      videoSize: 1e9,
    });
    expect(s.behaviorHints).not.toHaveProperty("videoHash");
    // TorBox lists the file's OpenSubtitles hash: it goes to the subtitle addons
    const hashed = { ...v!, file: { ...v!.file!, videoHash: "8e245d9679d31e12" } };
    const h = libraryStream(hashed, {
      origin: "https://x.example",
      token: "t",
      addonName: "F",
      parse: parseRelease,
    });
    expect(h.behaviorHints?.videoHash).toBe("8e245d9679d31e12");
  });
});
