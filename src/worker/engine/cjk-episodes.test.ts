import { describe, expect, it } from "vite-plus/test";
import { cjkNumber, parseCjkSeries } from "./cjk-episodes.ts";

describe("cjkNumber", () => {
  it.each([
    ["08", 8],
    ["１２", 12],
    ["四", 4],
    ["十", 10],
    ["十二", 12],
    ["二十", 20],
    ["二十三", 23],
    ["一百零五", 105],
  ])("%s -> %d", (token, n) => {
    expect(cjkNumber(token)).toBe(n);
  });
  it("does not read digit runs without 十 / 百", () => {
    expect(cjkNumber("一二")).toBeNull();
  });
});

describe("parseCjkSeries", () => {
  it("reads the season and the episode range", () => {
    expect(parseCjkSeries("侠探杰克.第四季[第01-03集][简繁英字幕]")).toMatchObject({
      seasons: [4],
      episodes: [1, 2, 3],
      complete: false,
      index: 5,
    });
  });
  it("reads 全8集 / 共8集 / 全集 as the whole season, not as episode 8", () => {
    for (const name of ["第四季[全8集]", "第四季 共 8 集", "第四季 全集"]) {
      expect(parseCjkSeries(name)).toMatchObject({ seasons: [4], episodes: [], complete: true });
    }
  });
  it("reads 更新至第05集 as episodes 1 to 5", () => {
    expect(parseCjkSeries("第二季 更新至第05集").episodes).toEqual([1, 2, 3, 4, 5]);
  });
  it("reads Japanese and Korean counters", () => {
    expect(parseCjkSeries("第2シーズン 第05話").episodes).toEqual([5]);
    expect(parseCjkSeries("第2シーズン 第05話").seasons).toEqual([2]);
    expect(parseCjkSeries("시즌 2 제5화")).toMatchObject({ seasons: [2], episodes: [5] });
  });
  it("finds nothing in words without a number (剧集, 普通话, 合集)", () => {
    expect(parseCjkSeries("【高清剧集网】普通话 合集")).toMatchObject({
      seasons: [],
      episodes: [],
      complete: false,
      index: -1,
    });
  });
  it("only places markers at or after start", () => {
    expect(parseCjkSeries("第四季[第01-03集].Reacher.S04", 13)).toMatchObject({
      seasons: [4],
      episodes: [1, 2, 3],
      index: -1,
    });
  });
});
