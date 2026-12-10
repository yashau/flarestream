import { describe, expect, it, vi } from "vite-plus/test";
import type { TmdbPage } from "./catalogs.ts";
import { scanPages } from "./scan.ts";

const page = (n: number, total = 9): TmdbPage => ({
  total_pages: total,
  results: [{ id: n * 10 + 1 }, { id: n * 10 + 2 }, { id: 1 }],
});

describe("scanPages", () => {
  it("reads in batches until enough entries are kept, once each, in TMDB's order", async () => {
    const fetchPage = vi.fn(async (n: number) => page(n));
    const kept = await scanPages(fetchPage, (i) => i.id % 2 === 1, 4, {
      first: 1,
      batch: 2,
      maxPages: 9,
    });
    expect(kept.map((i) => i.id)).toEqual([11, 1, 21, 31]);
    expect(fetchPage.mock.calls.map((c) => c[0])).toEqual([1, 2, 3]);
  });

  it("stops at TMDB's last page, a missing page or maxPages", async () => {
    const short = vi.fn(async (n: number) => page(n, 2));
    await scanPages(short, () => true, 99, { first: 1, batch: 5, maxPages: 9 });
    expect(short.mock.calls.map((c) => c[0])).toEqual([1, 2]);
    const gone = vi.fn(async (n: number) => (n === 1 ? page(1) : null));
    await scanPages(gone, () => true, 99, { first: 1, batch: 1, maxPages: 9 });
    expect(gone).toHaveBeenCalledTimes(2);
    const capped = vi.fn(async (n: number) => page(n));
    await scanPages(capped, () => true, 99, { first: 2, batch: 2, maxPages: 3 });
    expect(capped.mock.calls.map((c) => c[0])).toEqual([1, 2, 3]);
  });

  it("skips a failed page, and throws only when every page failed", async () => {
    const flaky = async (n: number) => {
      if (n === 2) throw new Error("TMDB 503");
      return page(n);
    };
    const kept = await scanPages(flaky, () => true, 99, { first: 3, batch: 3, maxPages: 3 });
    expect(kept.map((i) => i.id)).toEqual([11, 12, 1, 31, 32]);
    const down = async () => {
      throw new Error("TMDB 503");
    };
    await expect(
      scanPages(down, () => true, 5, { first: 2, batch: 2, maxPages: 4 }),
    ).rejects.toThrow("TMDB 503");
  });
});
