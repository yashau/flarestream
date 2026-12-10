import { describe, expect, it } from "vite-plus/test";
import { parseRelease } from "../engine/title.ts";
import type { LibraryItem } from "../sources/debrid-library.ts";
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

describe("matchesQuery", () => {
  it("matches every word as a word prefix, ignoring case and punctuation", () => {
    expect(matchesQuery("Sousou no Frieren", "frier")).toBe(true);
    expect(matchesQuery("Sousou no Frieren", "Frieren: sousou")).toBe(true);
    expect(matchesQuery("Sousou no Frieren", "ieren")).toBe(false);
    expect(matchesQuery("The Matrix", "matrix reloaded")).toBe(false);
    expect(matchesQuery("Anything", "  ")).toBe(true);
  });
});
