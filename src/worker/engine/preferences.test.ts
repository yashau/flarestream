import { describe, expect, it } from "vite-plus/test";
import { applyFilters, ruleDropReason } from "./filter.ts";
import { channelLayout, limitLanguage, preferRank } from "./preferences.ts";
import { candidate, movieMeta, movieReq, profile, titles } from "./testing.ts";

const run = (names: string[], overrides: Parameters<typeof profile>[0]) =>
  titles(
    applyFilters(
      names.map((n) => candidate(n)),
      profile(overrides),
      movieReq,
      movieMeta,
    ),
  );

describe("preferRank / channelLayout / limitLanguage", () => {
  it("ranks by the best listed value", () => {
    expect(preferRank(["a", "b", "c"], ["c", "b"])).toBe(2);
    expect(preferRank(["a", "b"], ["x"])).toBe(0);
    expect(preferRank(undefined, ["a"])).toBe(0);
  });

  it("classes channel counts", () => {
    expect(["7.1", "6.1", "5.1", "2.1", "2.0", "1.0", null].map((c) => channelLayout(c))).toEqual([
      "7.1",
      "5.1",
      "5.1",
      "2.0",
      "2.0",
      "1.0",
      "unknown",
    ]);
  });

  it("counts a release under its most preferred language", () => {
    expect(limitLanguage(["ja", "en", "multi"], ["en"])).toBe("en");
    expect(limitLanguage(["ja", "en"], [])).toBe("ja");
    expect(limitLanguage([], [])).toBe("unknown");
  });
});

describe("prefer lists in the sort keys", () => {
  it("source: listed values first in list order, then the usual order", () => {
    const names = [
      "Inception.2010.1080p.BluRay.REMUX-GRP",
      "Inception.2010.1080p.BluRay-GRP",
      "Inception.2010.1080p.WEB-DL-GRP",
      "Inception.2010.1080p.WEBRip-GRP",
    ];
    expect(run(names, { sort: ["source"] })).toEqual(names);
    expect(run(names, { sort: ["source"], preferSources: ["webdl", "bluray"] })).toEqual([
      names[2],
      names[1],
      names[0],
      names[3],
    ]);
  });

  it("codec and visual tags", () => {
    const codecs = [
      "Inception.2010.1080p.WEB-DL.AV1-GRP",
      "Inception.2010.1080p.WEB-DL.x265-GRP",
      "Inception.2010.1080p.WEB-DL.x264-GRP",
    ];
    expect(run(codecs, { sort: ["codec"], preferCodecs: ["avc"] })[0]).toBe(codecs[2]);
    const visual = [
      "Inception.2010.2160p.WEB-DL.DV.HDR10-GRP",
      "Inception.2010.2160p.WEB-DL.HDR10Plus-GRP",
      "Inception.2010.2160p.WEB-DL-GRP",
    ];
    expect(run(visual, { sort: ["visual"] })[0]).toBe(visual[0]);
    expect(run(visual, { sort: ["visual"], preferVisual: ["hdr10plus"] })[0]).toBe(visual[1]);
  });

  it("audio codec and channels", () => {
    const names = [
      "Inception.2010.1080p.BluRay.TrueHD.7.1-GRP",
      "Inception.2010.1080p.BluRay.DDP5.1-GRP",
      "Inception.2010.1080p.BluRay.AAC2.0-GRP",
    ];
    expect(run(names, { sort: ["audio"] })[0]).toBe(names[0]);
    expect(run(names, { sort: ["audio"], preferAudio: ["ddp"] })[0]).toBe(names[1]);
    expect(run(names, { sort: ["channels"] })).toEqual(names);
    expect(run(names, { sort: ["channels"], preferChannels: ["5.1", "2.0"] })).toEqual([
      names[1],
      names[2],
      names[0],
    ]);
  });
});

describe("channel filter", () => {
  it("hides excluded layouts, keeping unknown unless it is listed", () => {
    const p = profile({ excludeChannels: ["2.0", "1.0"] });
    const drop = (n: string) => ruleDropReason(candidate(n), p, movieReq, movieMeta);
    expect(drop("Inception.2010.1080p.WEB-DL.AAC2.0-GRP")).toBe("channels");
    expect(drop("Inception.2010.1080p.WEB-DL.DDP5.1-GRP")).toBeNull();
    expect(drop("Inception.2010.1080p.WEB-DL-GRP")).toBeNull();
    const strict = profile({ excludeChannels: ["2.0", "1.0", "unknown"] });
    expect(
      ruleDropReason(candidate("Inception.2010.1080p.WEB-DL-GRP"), strict, movieReq, movieMeta),
    ).toBe("channels");
  });
});

describe("maxPerLanguage", () => {
  const names = [
    "Inception.2010.1080p.WEB-DL.ENG-GRP",
    "Inception.2010.1080p.BluRay.ENG-GRP",
    "Inception.2010.1080p.WEB-DL.FRENCH-GRP",
    "Inception.2010.720p.WEB-DL.ENG-GRP",
    "Inception.2010.720p.WEB-DL.FRENCH-GRP",
  ];

  it("keeps at most N per audio language, best ranked first", () => {
    expect(run(names, { sort: ["resolution"], maxPerLanguage: 1 })).toEqual([names[0], names[2]]);
    expect(run(names, { sort: ["resolution"], maxPerLanguage: 2 })).toHaveLength(4);
    expect(run(names, { sort: ["resolution"] })).toHaveLength(5);
  });
});

describe("source priority order", () => {
  const names = [
    "Inception.2010.1080p.BluRay.REMUX-GRP",
    "Inception.2010.1080p.BluRay-GRP",
    "Inception.2010.1080p.WEB-DL-GRP",
    "Inception.2010.1080p.WEBRip-GRP",
    "Inception.2010.1080p.HDTV-GRP",
  ];

  it("ranks by a full custom order, and by the usual order without one", () => {
    const order = ["webdl", "webrip", "bluray", "hdtv", "remux"] as const;
    expect(run(names, { sort: ["source"], preferSources: [...order] })).toEqual([
      names[2],
      names[3],
      names[1],
      names[4],
      names[0],
    ]);
    // absent or empty: today's fixed order, REMUX first
    expect(run(names, { sort: ["source"] })).toEqual(names);
    expect(run(names, { sort: ["source"], preferSources: [] })).toEqual(names);
  });
});

describe("maxPerSource", () => {
  const remux = (i: number) => `Inception.2010.2160p.BluRay.REMUX-R${i}`;
  const names = [remux(1), remux(2), remux(3), "Inception.2010.1080p.WEB-DL-GRP", remux(4)];

  it("keeps at most N per source after ranking, the best of each", () => {
    // ranked by resolution: every REMUX is 2160p, so they would fill the top three places
    expect(run(names, { sort: ["resolution"], maxResults: 3 })).toEqual(names.slice(0, 3));
    expect(run(names, { sort: ["resolution"], maxResults: 3, maxPerSource: 2 })).toEqual([
      names[0],
      names[1],
      names[3],
    ]);
  });

  it("is unlimited at 0 or absent (old stored filters behave the same)", () => {
    expect(run(names, { sort: ["resolution"], maxPerSource: 0 })).toEqual(
      run(names, { sort: ["resolution"] }),
    );
    expect(run(names, { sort: ["resolution"] })).toHaveLength(5);
  });
});
