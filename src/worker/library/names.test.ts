import { describe, expect, it } from "vite-plus/test";
import {
  chineseNumber,
  englishTitle,
  foldTitle,
  isHashName,
  nameForParsing,
  titleHash,
} from "./names.ts";

const HASH = "efbc295473ed9db9d1114e9045507da49a8d1e3a";
const RINGS =
  "Властелин колец Кольца власти The Lord of the Rings The Rings of Power Сезон 1 Серии 1-8 из 8";
const item = (name: string, largestVideo?: string | null) => ({
  hash: "a".repeat(40),
  name,
  size: 1,
  ...(largestVideo !== undefined ? { largestVideo } : {}),
});

describe("nameForParsing", () => {
  it("reads a hash-named torrent by its largest video file, and drops it without one", () => {
    expect(isHashName(HASH)).toBe(true);
    expect(nameForParsing(item(HASH, "Neagley.S01E01.1080p.WEB-DL.mkv"))).toBe(
      "Neagley.S01E01.1080p.WEB-DL.mkv",
    );
    expect(nameForParsing(item(HASH, null))).toBeNull();
    expect(nameForParsing(item(HASH))).toBeNull();
  });

  it("splits quality tokens glued to words", () => {
    expect(nameForParsing(item("The Odyssey 2160pHD"))).toBe("The Odyssey 2160p HD");
  });

  it("turns Russian and Chinese season words into S01 tags", () => {
    expect(nameForParsing(item(RINGS))).toBe(
      "Властелин колец Кольца власти The Lord of the Rings The Rings of Power S01",
    );
    expect(nameForParsing(item("侠探杰克 第四季"))).toBe("侠探杰克 S04");
    expect(nameForParsing(item("侠探杰克 第三季"))).toBe("侠探杰克 S03");
  });
});

describe("chineseNumber", () => {
  it("reads 1–99 in Chinese numerals and digits", () => {
    expect(["四", "十", "十二", "二十", "二十三", "3"].map(chineseNumber)).toEqual([
      4, 10, 12, 20, 23, 3,
    ]);
    expect(chineseNumber("百")).toBeNull();
  });
});

describe("englishTitle", () => {
  it("keeps the English part of a mixed-script title", () => {
    expect(
      englishTitle("Властелин колец Кольца власти The Lord of the Rings The Rings of Power"),
    ).toBe("The Lord of the Rings The Rings of Power");
    expect(englishTitle("侠探杰克")).toBe("侠探杰克");
    expect(englishTitle("The Matrix")).toBe("The Matrix");
    // accented Latin is not another script
    expect(englishTitle("Le Bureau des Légendes")).toBe("Le Bureau des Légendes");
    expect(englishTitle("Amélie Poulain 侠探")).toBe("Amélie Poulain");
  });
});

describe("foldTitle / titleHash", () => {
  it("folds any script and drops diacritics; hashes stably", () => {
    expect(foldTitle("Amélie: Le Fabuleux")).toBe("amelie le fabuleux");
    expect(foldTitle("侠探杰克!")).toBe("侠探杰克");
    expect(titleHash("侠探杰克")).toBe(titleHash(" 侠探杰克 "));
    expect(titleHash("侠探杰克")).not.toBe(titleHash("侠探"));
  });
});
