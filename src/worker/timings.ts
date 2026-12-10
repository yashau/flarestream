/**
 * Per-stage timings of one stream search, for the admin preview (?timings=1): where a cold
 * request spends its time (meta, each source's queue wait and network time, the cache-check
 * rounds, file selection, ranking). Recorded only when asked for; a normal request passes no
 * recorder and pays nothing. Only counts and durations go out: never URLs, keys or names of
 * hosts.
 */
import type { PreviewTiming } from "@shared/api.ts";

/** most stages kept (a search has a few dozen at most) */
export const TIMINGS_MAX = 200;

export class SearchTimings {
  private readonly rows: PreviewTiming[] = [];
  private readonly origin: number;
  private readonly now: () => number;

  /** `origin`: the search's start (default: now); stage times are ms after it */
  constructor(now: () => number, origin?: number) {
    this.now = now;
    this.origin = origin ?? now();
  }

  /** a stage that started at `startedAt` (clock ms); returns its end call */
  start(stage: string, startedAt = this.now()): (detail?: string | null) => void {
    const row: PreviewTiming = {
      stage,
      atMs: Math.max(0, startedAt - this.origin),
      ms: null,
      detail: null,
    };
    if (this.rows.length < TIMINGS_MAX) this.rows.push(row);
    return (detail = null) => {
      row.ms = Math.max(0, this.now() - startedAt);
      row.detail = detail;
    };
  }

  /** a stage known only once it ended */
  add(stage: string, startedAt: number, endedAt: number, detail: string | null = null): void {
    if (this.rows.length >= TIMINGS_MAX) return;
    this.rows.push({
      stage,
      atMs: Math.max(0, startedAt - this.origin),
      ms: Math.max(0, endedAt - startedAt),
      detail,
    });
  }

  /** times `work` as `stage`; `detail` describes its result */
  async time<T>(stage: string, work: () => Promise<T>, detail?: (v: T) => string): Promise<T> {
    const end = this.start(stage);
    try {
      const v = await work();
      end(detail ? detail(v) : null);
      return v;
    } catch (err) {
      end("failed");
      throw err;
    }
  }

  /** every stage, in the order it started */
  result(): PreviewTiming[] {
    return [...this.rows].sort((a, b) => a.atMs - b.atMs).map((r) => ({ ...r }));
  }
}

/** "1.2 MB" / "34 kB" / "512 B" (approximate sizes in timing details) */
export function approxSize(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} kB`;
  return `${bytes} B`;
}
