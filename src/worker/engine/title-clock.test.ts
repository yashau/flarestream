import { afterEach, describe, expect, it, vi } from "vite-plus/test";

afterEach(() => {
  vi.useRealTimers();
});

describe("parseRelease on Workers", () => {
  it("reads years after 1972 when the module was loaded with the clock at the epoch", async () => {
    // Workers run a module's top level with the clock at the Unix epoch
    vi.useFakeTimers({ now: 0 });
    vi.resetModules();
    const { parseRelease } = await import("./title.ts");
    vi.useRealTimers();
    const read = (name: string) => {
      const p = parseRelease(name);
      return [p.title, p.year];
    };
    expect(
      [
        "Inglourious Basterds 2009",
        "Braveheart 1995",
        "Shawshank Redemption 1994 BD Rip",
        "Dracula Dead and Loving It 1995",
        "Justice League Snyders Cut 2021",
        "Dante's Inferno An Animated Epic 2010",
        "Tenzing 2026",
        "Neagley 2026",
      ].map(read),
    ).toEqual([
      ["Inglourious Basterds", 2009],
      ["Braveheart", 1995],
      ["Shawshank Redemption", 1994],
      ["Dracula Dead and Loving It", 1995],
      ["Justice League Snyders Cut", 2021],
      ["Dante's Inferno An Animated Epic", 2010],
      ["Tenzing", 2026],
      ["Neagley", 2026],
    ]);
  });
});
