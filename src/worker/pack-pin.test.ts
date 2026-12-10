import { describe, expect, it } from "vite-plus/test";
import { parseRelease } from "./engine/title.ts";
import {
  keepPinned,
  PACK_PIN_TTL_DAYS,
  pinAfterPlay,
  pinnedFirst,
  pinSince,
  SINGLE_PLAY_CLEARS_PIN,
  withPinned,
} from "./pack-pin.ts";

const item = (infoHash: string) => ({ infoHash });
const hashes = (list: { infoHash: string }[]) => list.map((c) => c.infoHash);

describe("pack pins", () => {
  it("pins a played pack, clears on a single episode", () => {
    const hash = "A".repeat(40);
    expect(pinAfterPlay(parseRelease("Show.S01.1080p.WEB-GRP"), hash)).toBe("a".repeat(40));
    expect(pinAfterPlay(parseRelease("[Kaz] Show (01-12) [1080p]"), hash)).toBe("a".repeat(40));
    expect(SINGLE_PLAY_CLEARS_PIN).toBe(true);
    expect(pinAfterPlay(parseRelease("Show.S01E02.1080p.WEB-GRP"), hash)).toBeNull();
  });

  it("counts pins played within the TTL", () => {
    const now = Date.parse("2026-12-10T00:00:00.000Z");
    expect(pinSince(now)).toBe(new Date(now - PACK_PIN_TTL_DAYS * 86_400_000).toISOString());
  });

  it("adds the pinned candidate back after the pre-filter cap", () => {
    const all = ["a", "b", "p"].map(item);
    expect(hashes(withPinned(all.slice(0, 2), all, "p"))).toEqual(["a", "b", "p"]);
    expect(hashes(withPinned(all, all, "p"))).toEqual(["a", "b", "p"]);
    expect(hashes(withPinned(all.slice(0, 2), all, "x"))).toEqual(["a", "b"]);
    expect(hashes(withPinned(all.slice(0, 2), all, null))).toEqual(["a", "b"]);
  });

  it("makes the pinned torrent the kept one of its same-release group", () => {
    const groups = [["a", "p", "c"].map(item), ["d"].map(item)];
    expect(pinnedFirst(groups, "p").map(hashes)).toEqual([["p", "a", "c"], ["d"]]);
    expect(pinnedFirst(groups, null)).toBe(groups);
  });

  it("keeps the pinned candidate past the pool cap only when it passes the filters", () => {
    const kept = ["a", "b", "c", "p"].map(item);
    const ranked = kept.slice(0, 3);
    // the cap stays: the lowest-ranked other entry makes room
    expect(hashes(keepPinned(ranked, kept, "p", () => true, 3))).toEqual(["a", "b", "p"]);
    expect(hashes(keepPinned(ranked, kept, "p", () => true, 10))).toEqual(["a", "b", "c", "p"]);
    expect(hashes(keepPinned(ranked, kept, "p", () => false, 10))).toEqual(["a", "b", "c"]);
    expect(hashes(keepPinned(ranked, kept, "b", () => true, 3))).toEqual(["a", "b", "c"]);
  });
});
