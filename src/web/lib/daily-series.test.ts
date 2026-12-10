import { describe, expect, it } from "vite-plus/test";
import { dayAt, fillDailySeries } from "./daily-series.ts";

const end = new Date("2026-12-10T23:30:00Z");

describe("fillDailySeries", () => {
  it("zero-fills missing days, oldest first, ending today (UTC)", () => {
    const series = fillDailySeries(
      [{ date: "2026-12-09", searches: 4, plays: 1, errors: 0 }],
      3,
      end,
    );
    expect(series).toEqual([
      { date: "2026-12-08", searches: 0, plays: 0, errors: 0 },
      { date: "2026-12-09", searches: 4, plays: 1, errors: 0 },
      { date: "2026-12-10", searches: 0, plays: 0, errors: 0 },
    ]);
  });

  it("drops days outside the window", () => {
    const series = fillDailySeries(
      [
        { date: "2026-11-01", searches: 9, plays: 9, errors: 9 },
        { date: "2026-12-10", searches: 2, plays: 0, errors: 1 },
      ],
      2,
      end,
    );
    expect(series.map((d) => d.date)).toEqual(["2026-12-09", "2026-12-10"]);
    expect(series[1]?.searches).toBe(2);
  });

  it("crosses month boundaries", () => {
    const series = fillDailySeries([], 3, new Date("2026-03-01T00:00:00Z"));
    expect(series.map((d) => d.date)).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
  });
});

describe("dayAt", () => {
  it("maps a pointer x to a day column, clamped to the chart", () => {
    expect(dayAt(0, 300, 30)).toBe(0);
    expect(dayAt(15, 300, 30)).toBe(1);
    expect(dayAt(299, 300, 30)).toBe(29);
    expect(dayAt(300, 300, 30)).toBe(29);
    expect(dayAt(-5, 300, 30)).toBe(0);
  });
});
