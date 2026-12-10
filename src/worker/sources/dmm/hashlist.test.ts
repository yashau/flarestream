import { describe, expect, it } from "vite-plus/test";
import { parsePage, releaseKey } from "./hashlist.ts";
import { decodeUriLz } from "./lz.ts";
import { encodeUriLz, hashlistPage as page } from "./lz-encode.ts";

const H1 = "a".repeat(40);
const H2 = "b".repeat(40);

describe("LZ fragment decoding", () => {
  it("round-trips text of every kind", () => {
    for (const s of [
      "a",
      "abababababababab",
      "héllo wörld ✓ 日本語",
      JSON.stringify(
        Array.from({ length: 300 }, (_, i) => ({ filename: `Show S01E${i}`, hash: H1 })),
      ),
    ]) {
      expect(decodeUriLz(encodeUriLz(s))).toBe(s);
    }
    expect(decodeUriLz("")).toBe("");
  });

  it("returns null for malformed input instead of throwing", () => {
    expect(decodeUriLz("!!!!")).toBeNull();
    expect(decodeUriLz(encodeUriLz("hello world").slice(0, 3))).toBeNull();
  });
});

describe("hash list pages", () => {
  it("reads both list shapes, lowercases and dedupes hashes, skips junk", () => {
    const entries = [
      { filename: "The.Matrix.1999.1080p.BluRay", hash: H1.toUpperCase(), bytes: 8_000_000_000 },
      { filename: "dup", hash: H1, bytes: 1 },
      { filename: "Bad", hash: "xyz", bytes: 1 },
      { filename: "", hash: H2, bytes: 1 },
      { filename: "  Breaking Bad S02 1080p  ", hash: H2, bytes: 0 },
    ];
    const expected = {
      kind: "list",
      entries: [
        { hash: H1, title: "The.Matrix.1999.1080p.BluRay", sizeBytes: 8_000_000_000 },
        { hash: H2, title: "Breaking Bad S02 1080p", sizeBytes: null },
      ],
    };
    expect(parsePage(page(entries))).toEqual(expected);
    expect(parsePage(page({ title: "My library", torrents: entries }))).toEqual(expected);
  });

  it("recognises moved lists and invalid pages", () => {
    const id = "0009723c-6fdb-4110-ad32-91a8e42cee70";
    expect(parsePage(page(`id=${id}`))).toEqual({ kind: "ref", id });
    expect(parsePage("<html>nothing</html>")).toEqual({ kind: "invalid" });
    expect(parsePage(page("@@@"))).toEqual({ kind: "invalid" });
    expect(parsePage(page(encodeUriLz("not json")))).toEqual({ kind: "invalid" });
    expect(parsePage(page({ title: "no torrents" }))).toEqual({ kind: "invalid" });
  });
});

describe("releaseKey", () => {
  it.each([
    ["The.Matrix.1999.1080p.BluRay.x264-GRP", "matrix", 1999],
    ["The Matrix (1999) 2160p", "matrix", 1999],
    ["Breaking.Bad.S02E03.720p.WEB", "breakingbad", null],
    ["Breaking Bad Season 1-5 Complete 1080p", "breakingbad", null],
    ["Breaking Bad S01-S05 1080p", "breakingbad", null],
    ["[SubsPlease] Frieren - 01 (1080p) [ABCD1234].mkv", "frieren", null],
    ["1917.2019.2160p.UHD", "1917", 2019],
    ["2012 (2009) 1080p", "2012", 2009],
    ["Spider-Man.No.Way.Home.2021.1080p", "spidermannowayhome", 2021],
    ["The Office US S01 1080p", "officeus", null],
    ["Yu-Gi-Oh! 5D's Amazon Web-DL", "yugioh5dsamazonwebdl", null],
  ])("%s", (name, key, year) => {
    expect(releaseKey(name)).toEqual({ key, year });
  });
});
