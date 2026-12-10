import type { DailyStat } from "@shared/api.ts";

const DAY_MS = 24 * 3600 * 1000;

/** UTC calendar date, YYYY-MM-DD. */
export function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/**
 * Contiguous `days`-long series ending at `end` (UTC), oldest first.
 * Days missing from the server response are zero-filled; days outside the window are dropped.
 */
export function fillDailySeries(daily: DailyStat[], days: number, end: Date): DailyStat[] {
  const byDate = new Map(daily.map((d) => [d.date, d]));
  const series: DailyStat[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = utcDate(new Date(end.getTime() - i * DAY_MS));
    series.push(byDate.get(date) ?? { date, searches: 0, plays: 0, errors: 0 });
  }
  return series;
}

/** Which of `days` equal-width columns is under `x` px of a `width` px chart (clamped). */
export function dayAt(x: number, width: number, days: number): number {
  const i = Math.floor((x / width) * days);
  return Math.min(days - 1, Math.max(0, i));
}
