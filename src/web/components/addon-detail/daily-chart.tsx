import type { DailyStat } from "@shared/api.ts";
import { useState, type PointerEvent } from "react";
import { dayAt } from "@/lib/daily-series";

const dayFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const formatDay = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`));

function describe(day: DailyStat) {
  return `${formatDay(day.date)}: ${day.searches} searches, ${day.plays} plays${day.errors ? `, ${day.errors} errors` : ""}`;
}

/**
 * Daily searches (light) and plays (dark) as paired bars. Hover or tap a day to read its numbers;
 * the readout line has a fixed height so nothing shifts.
 */
export function DailyChart({ series }: { series: DailyStat[] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...series.map((d) => Math.max(d.searches, d.plays)));
  const totalSearches = series.reduce((n, d) => n + d.searches, 0);
  const totalPlays = series.reduce((n, d) => n + d.plays, 0);
  const shown = active === null ? null : series[active];
  const first = series[0];
  const last = series[series.length - 1];
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width === 0 || series.length === 0) return;
    setActive(dayAt(e.clientX - box.left, box.width, series.length));
  };

  return (
    <figure className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-chart-2" aria-hidden /> Searches
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-primary" aria-hidden /> Plays
          </span>
        </div>
        <span className="h-4 tabular-nums" aria-live="polite">
          {shown ? describe(shown) : "Hover, tap or slide across the days"}
        </span>
      </div>
      <div
        role="img"
        aria-label={`Daily activity: ${totalSearches} searches and ${totalPlays} plays over ${series.length} days`}
        className="flex h-40 touch-pan-y items-end gap-px"
        // pointer position picks the day, so a finger can slide across thin bars on a phone
        onPointerDown={pick}
        onPointerMove={pick}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setActive(null);
        }}
      >
        {series.map((day, i) => (
          <div
            key={day.date}
            className="flex h-full min-w-0 flex-1 items-end justify-center gap-px rounded-sm data-active:bg-muted"
            data-active={active === i ? "" : undefined}
            title={describe(day)}
          >
            <div
              className="w-1/2 max-w-3 rounded-t-sm bg-chart-2"
              style={{ height: `${(day.searches / max) * 100}%` }}
            />
            <div
              className="w-1/2 max-w-3 rounded-t-sm bg-primary"
              style={{ height: `${(day.plays / max) * 100}%` }}
            />
          </div>
        ))}
      </div>
      {first && last && (
        <figcaption className="flex justify-between text-xs text-muted-foreground">
          <span>{formatDay(first.date)}</span>
          <span>{formatDay(last.date)}</span>
        </figcaption>
      )}
    </figure>
  );
}
