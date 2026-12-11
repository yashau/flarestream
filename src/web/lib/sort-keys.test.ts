import { describe, expect, it } from "vite-plus/test";
import {
  addItem,
  addSortKey,
  availableItems,
  availableSortKeys,
  dropSlot,
  moveItem,
  removeItem,
  removeSortKey,
  slotDelta,
} from "./sort-keys.ts";

describe("moveItem", () => {
  it("moves up and down", () => {
    expect(moveItem(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(moveItem(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
  });

  it("ignores moves past either end", () => {
    expect(moveItem(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(moveItem(["a", "b"], 1, 1)).toEqual(["a", "b"]);
    expect(moveItem(["a", "b"], 5, -1)).toEqual(["a", "b"]);
  });

  it("returns a new array", () => {
    const list = ["a", "b"];
    const moved = moveItem(list, 0, 1);
    expect(list).toEqual(["a", "b"]);
    expect(moved).not.toBe(list);
  });
});

describe("removeSortKey / addSortKey", () => {
  it("removes a key but never the last one", () => {
    expect(removeSortKey(["cached", "size"], "cached")).toEqual(["size"]);
    expect(removeSortKey(["size"], "size")).toEqual(["size"]);
  });

  it("appends a key at lowest priority without duplicates", () => {
    expect(addSortKey(["cached"], "seeders")).toEqual(["cached", "seeders"]);
    expect(addSortKey(["cached"], "cached")).toEqual(["cached"]);
  });
});

describe("generic list helpers (prefer lists)", () => {
  it("lets a prefer list become empty, unlike the sort order", () => {
    expect(removeItem(["webdl"], "webdl")).toEqual([]);
    expect(removeItem(["webdl"], "webdl", 1)).toEqual(["webdl"]);
    expect(addItem(["a"], "b")).toEqual(["a", "b"]);
    expect(availableItems(["a", "b", "c"], ["c", "a"])).toEqual(["b"]);
  });
});

describe("availableSortKeys", () => {
  it("lists unused keys in canonical order", () => {
    expect(
      availableSortKeys(["size", "cached", "resolution", "source", "visual", "codec", "audio"]),
    ).toEqual(["seeders", "language", "group", "regex", "bitrate", "channels", "library"]);
  });
});

describe("dropSlot / slotDelta", () => {
  const mids = [10, 30, 50];

  it("finds the gap under the pointer", () => {
    expect(dropSlot(mids, 0)).toBe(0);
    expect(dropSlot(mids, 20)).toBe(1);
    expect(dropSlot(mids, 45)).toBe(2);
    expect(dropSlot(mids, 99)).toBe(3);
  });

  it("turns a gap into a move, ignoring the gaps next to the row", () => {
    expect(slotDelta(1, 1)).toBe(0);
    expect(slotDelta(1, 2)).toBe(0);
    expect(slotDelta(1, 0)).toBe(-1);
    expect(slotDelta(0, 3)).toBe(2);
    expect(moveItem(["a", "b", "c"], 0, slotDelta(0, 3))).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, slotDelta(2, 0))).toEqual(["c", "a", "b"]);
  });
});
