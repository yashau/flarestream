import { describe, expect, it } from "vite-plus/test";
import { addSortKey, availableSortKeys, moveItem, removeSortKey } from "./sort-keys.ts";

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

describe("availableSortKeys", () => {
  it("lists unused keys in canonical order", () => {
    expect(
      availableSortKeys(["size", "cached", "resolution", "source", "visual", "codec", "audio"]),
    ).toEqual(["seeders", "language"]);
  });
});
