import { describe, expect, it } from "vite-plus/test";
import { parseRelease } from "../engine/title.ts";
import { videoFacts, type LibraryItem } from "../sources/debrid-library.ts";
import { groupKey, groupLibrary, matchesQuery, typeOf } from "./groups.ts";

const h = (n: number) => n.toString(16).padStart(40, "0");
const item = (n: number, name: string, added: string | null = null): LibraryItem => ({
  hash: h(n),
  name,
  size: 1000 + n,
  added,
});

describe("groupLibrary", () => {
  it("groups torrents of one title, newest first, and keeps movies of other years apart", () => {
    const groups = groupLibrary(
      [
        item(1, "Breaking.Bad.S01.1080p.BluRay.x264-GRP", "2026-01-01T00:00:00Z"),
        item(2, "The.Matrix.1999.2160p.UHD.BluRay.x265-GRP", "2026-03-01T00:00:00Z"),
        item(3, "Breaking Bad S02E03 720p", "2026-05-01T00:00:00Z"),
        item(4, "The.Matrix.2021.1080p.WEB-DL", "2026-02-01T00:00:00Z"),
        item(5, "The Matrix 1999 1080p BluRay", "2026-02-15T00:00:00Z"),
      ],
      parseRelease,
    );
    expect(groups.map((g) => [g.type, g.key, g.entries.map((e) => e.item.hash)])).toEqual([
      ["series", "breaking-bad", [h(3), h(1)]],
      ["movie", "the-matrix.1999", [h(2), h(5)]],
      ["movie", "the-matrix.2021", [h(4)]],
    ]);
    expect(groups[0]?.added).toBe(Date.parse("2026-05-01T00:00:00Z"));
  });

  it("keeps the provider's order when dates are unknown and skips extras", () => {
    const groups = groupLibrary(
      [item(1, "Alpha.2001.1080p"), item(2, "Beta.2002.1080p.Trailer"), item(3, "Gamma.2003.720p")],
      parseRelease,
    );
    expect(groups.map((g) => g.key)).toEqual(["alpha.2001", "gamma.2003"]);
  });

  it("files anime batches and absolute episodes as series", () => {
    const p = parseRelease("[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCD1234].mkv");
    expect(typeOf(p)).toBe("series");
    expect(groupKey("series", p, h(1))).toBe("sousou-no-frieren");
    expect(groupKey("movie", { ...p, title: "!!!" }, h(9))).toBe(`h.${h(9)}`);
  });
});

describe("groupLibrary on real library names", () => {
  const key = (items: LibraryItem[]) =>
    groupLibrary(items, parseRelease).map((g) => [g.type, g.key, g.entries.length]);

  it("leaves out torrents with no video file (an ISO, a game); unknown file lists stay", () => {
    expect(
      key([
        { ...item(1, "proxmox-ve 9 2-1"), videos: 0 },
        {
          ...item(2, "Assassins Creed Black Flag Resynced Deluxe Edition-InsaneRamZes"),
          videos: 0,
        },
        { ...item(3, "Obscure.Film.1971.1080p"), videos: 1 },
        item(4, "Other.Film.1980.720p"),
      ]),
    ).toEqual([
      ["movie", "obscure-film.1971", 1],
      ["movie", "other-film.1980", 1],
    ]);
  });

  it("reads a hash-named torrent by its largest video file, and hides it without one", () => {
    const hashName = "efbc295473ed9db9d1114e9045507da49a8d1e3a";
    expect(
      key([
        { ...item(1, hashName), videos: 1, largestVideo: "Some.Film.2020.1080p.WEB-DL.mkv" },
        { ...item(2, hashName), largestVideo: null },
      ]),
    ).toEqual([["movie", "some-film.2020", 1]]);
  });

  it("files the Russian Rings of Power pack as a series under its English title", () => {
    expect(
      key([
        item(
          1,
          "Властелин колец Кольца власти The Lord of the Rings The Rings of Power Сезон 1 Серии 1-8 из 8",
        ),
        item(2, "The.Lord.of.the.Rings.The.Rings.of.Power.S02.2160p.AMZN.WEB-DL"),
      ]),
    ).toEqual([["series", "the-lord-of-the-rings-the-rings-of-power", 2]]);
  });

  it("files Chinese seasons (第四季 / 第三季) as one series", () => {
    const groups = groupLibrary(
      [item(1, "侠探杰克 第四季"), item(2, "侠探杰克 第三季")],
      parseRelease,
    );
    expect(groups.map((g) => [g.type, g.title, g.entries.length])).toEqual([
      ["series", "侠探杰克", 2],
    ]);
    expect(groups[0]?.key).toMatch(/^u-[0-9a-f]{8}$/);
  });

  it("files a year-named folder of episodes as the series ('Neagley 2026')", () => {
    expect(
      key([
        { ...item(1, "Neagley 2026"), videos: 8, episodic: true },
        item(2, "Neagley S01 1080p"),
      ]),
    ).toEqual([["series", "neagley", 2]]);
  });

  it("'Neagley 2026' holding one episode, or a folder of oddly named ones, is the series", () => {
    // one file, named like an episode (videoFacts: episodic from the largest video)
    const one = videoFacts([{ name: "Neagley.S01E01.1080p.WEB-DL.mkv", size: 2e9 }]);
    // eight files whose names carry no SxxEyy
    const folder = videoFacts(
      [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ name: `Neagley - 0${n}.mkv`, size: 1e9 })),
    );
    expect([one.episodic, folder.episodic]).toEqual([true, false]);
    expect(key([{ ...item(1, "Neagley 2026"), ...one }, item(2, "Neagley S01 1080p")])).toEqual([
      ["series", "neagley", 2],
    ]);
    expect(key([{ ...item(1, "Neagley 2026"), ...folder }, item(2, "Neagley S01 1080p")])).toEqual([
      ["series", "neagley", 2],
    ]);
    // a film of that title with one video stays a film
    expect(
      key([
        { ...item(1, "Neagley 2026"), ...videoFacts([{ name: "Neagley.2026.mkv", size: 2e9 }]) },
        item(2, "Neagley S01 1080p"),
      ]),
    ).toEqual([
      ["movie", "neagley.2026", 1],
      ["series", "neagley", 1],
    ]);
  });

  it("joins 'The Odyssey 2160pHD' with 'The Odyssey 2026'", () => {
    expect(key([item(1, "The Odyssey 2160pHD"), item(2, "The Odyssey 2026")])).toEqual([
      ["movie", "the-odyssey.2026", 2],
    ]);
    // two films of one title stay apart
    expect(
      key([item(1, "Dune 1984 1080p"), item(2, "Dune 2021 2160p"), item(3, "Dune 720p")]),
    ).toEqual([
      ["movie", "dune.1984", 1],
      ["movie", "dune.2021", 1],
      ["movie", "dune", 1],
    ]);
  });
});

describe("matchesQuery", () => {
  it("matches every word as a word prefix, ignoring case and punctuation", () => {
    expect(matchesQuery("Sousou no Frieren", "frier")).toBe(true);
    expect(matchesQuery("Sousou no Frieren", "Frieren: sousou")).toBe(true);
    expect(matchesQuery("Sousou no Frieren", "ieren")).toBe(false);
    expect(matchesQuery("The Matrix", "matrix reloaded")).toBe(false);
    expect(matchesQuery("Anything", "  ")).toBe(true);
    expect(matchesQuery("侠探杰克", "侠探杰克")).toBe(true);
  });
});
