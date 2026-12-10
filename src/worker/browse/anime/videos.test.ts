import { describe, expect, it } from "vite-plus/test";
import { buildVideos, type VideoSource } from "./videos.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");

const src = (over: Partial<VideoSource>): VideoSource => ({
  baseId: "kitsu:7",
  count: 3,
  kitsu: [],
  streaming: [],
  startDate: "2026-10-01",
  next: null,
  special: false,
  absoluteOffset: null,
  now: NOW,
  ...over,
});

describe("anime episode list", () => {
  it("numbers episodes within the entry with stream ids, Kitsu details first", () => {
    const v = buildVideos(
      src({
        kitsu: [{ number: 2, title: "Two", overview: "o", airdate: "2026-10-09", length: 24 }],
        streaming: [
          { title: "Episode 1 - One", thumbnail: "https://t.example/1.jpg" },
          { title: "Episode 2 - Not this", thumbnail: "https://t.example/2.jpg" },
        ],
      }),
    );
    expect(v).toEqual([
      {
        id: "kitsu:7:1",
        title: "One",
        season: 1,
        episode: 1,
        released: "2026-10-01T00:00:00.000Z",
        thumbnail: "https://t.example/1.jpg",
      },
      {
        id: "kitsu:7:2",
        title: "Two",
        season: 1,
        episode: 2,
        released: "2026-10-09T00:00:00.000Z",
        overview: "o",
        thumbnail: "https://t.example/2.jpg",
        runtime: "24 min",
      },
      {
        id: "kitsu:7:3",
        title: "Episode 3",
        season: 1,
        episode: 3,
        // no known date: none invented (it used to be the start plus two weeks)
      },
    ]);
  });

  it("lists the next airing episode as unavailable and never dates aired ones later than now", () => {
    const v = buildVideos(
      src({
        count: 20,
        next: { episode: 21, airingAt: NOW / 1000 + 3600 },
        startDate: "2026-09-01",
      }),
    );
    expect(v).toHaveLength(21);
    expect(v[20]).toMatchObject({ id: "kitsu:7:21", available: false });
    expect(v.slice(0, 20).every((e) => !e.released || Date.parse(e.released) <= NOW)).toBe(true);
    expect(v[19]).not.toHaveProperty("available");
  });

  it("leaves dates it doesn't know empty instead of inventing weekly ones", () => {
    const v = buildVideos(
      src({ count: 1155, kitsu: [{ number: 2, airdate: "1999-10-27" }], startDate: "1999-10-20" }),
    );
    expect(v[0]?.released).toBe("1999-10-20T00:00:00.000Z");
    expect(v[1]?.released).toBe("1999-10-27T00:00:00.000Z");
    expect(v[1154]).toEqual({
      id: "kitsu:7:1155",
      title: "Episode 1155",
      season: 1,
      episode: 1155,
    });
    expect(v.slice(2).some((e) => e.released !== undefined)).toBe(false);
  });

  it("puts specials in season 0 and shows absolute numbers of split entries", () => {
    expect(buildVideos(src({ special: true, count: 1 }))[0]?.season).toBe(0);
    const abs = buildVideos(src({ absoluteOffset: 24, count: 2, baseId: "mal:9" }));
    expect(abs.map((e) => [e.id, e.title])).toEqual([
      ["mal:9:1", "Episode 1 (#25)"],
      ["mal:9:2", "Episode 2 (#26)"],
    ]);
  });

  it("falls back to Kitsu's episode count when the total is unknown", () => {
    expect(buildVideos(src({ count: 0, kitsu: [{ number: 1 }] }))).toEqual([]);
    expect(buildVideos(src({ count: null, kitsu: [{ number: 1 }, { number: 2 }] }))).toHaveLength(
      2,
    );
    expect(buildVideos(src({ count: null }))).toEqual([]);
  });

  it("lists no episode dated after now except the announced next one", () => {
    const v = buildVideos(
      src({
        count: 4,
        kitsu: [
          { number: 3, airdate: "2026-12-12" },
          { number: 5, airdate: "2026-12-13" },
          { number: 6, airdate: "2026-12-20" },
        ],
        next: { episode: 5, airingAt: Date.parse("2026-12-13T00:15:00Z") / 1000 },
      }),
    );
    expect(v.map((e) => e.episode)).toEqual([1, 2, 4, 5]);
    expect(v.at(-1)).toMatchObject({ available: false, released: "2026-12-13T00:15:00.000Z" });
    expect(v.slice(0, -1).every((e) => !e.released || Date.parse(e.released) <= NOW)).toBe(true);
  });
});
