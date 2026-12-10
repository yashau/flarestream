import type { AddonSummaryStats } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { addonStatsQuery } from "@/lib/api";
import { fillDailySeries } from "@/lib/daily-series";
import { formatCount } from "@/lib/format";
import { QUEUED_HINT } from "@/lib/providers";
import { DEFAULT_STATS_DAYS, STATS_RANGES, type StatsRange } from "@/lib/stats";
import { QueryError } from "../query-error.tsx";
import { DailyChart } from "./daily-chart.tsx";
import { DevicesCard } from "./devices-card.tsx";
import { RecentErrors, RecentPlays } from "./recent-activity.tsx";

/** Five cards: the last spans the row on phones instead of sitting alone. */
const STAT_GRID =
  "grid grid-cols-2 gap-4 *:last:col-span-2 sm:grid-cols-3 sm:*:last:col-span-1 lg:grid-cols-5";

const TOTALS: { key: keyof AddonSummaryStats | "queued"; label: string; hint: string }[] = [
  { key: "installs", label: "Installs", hint: "Manifest fetches" },
  { key: "searches", label: "Searches", hint: "Stream lookups" },
  { key: "plays", label: "Plays", hint: "Streams started" },
  { key: "errors", label: "Errors", hint: "Failed lookups or plays" },
  { key: "queued", label: "Downloads queued", hint: QUEUED_HINT },
];

export function OverviewTab({ addonId }: { addonId: string }) {
  const [days, setDays] = useState<StatsRange>(DEFAULT_STATS_DAYS);
  const stats = useQuery({ ...addonStatsQuery(addonId, days), placeholderData: (prev) => prev });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Activity</h2>
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[String(days)]}
          onValueChange={(next: string[]) => {
            const picked = STATS_RANGES.find((r) => String(r) === next[0]);
            if (picked) setDays(picked);
          }}
          aria-label="Time range"
        >
          {STATS_RANGES.map((r) => (
            <ToggleGroupItem key={r} value={String(r)}>
              {r} days
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {stats.isPending ? (
        <div className="grid gap-4" aria-busy>
          <div className={STAT_GRID}>
            {TOTALS.map((t) => (
              <Skeleton key={t.key} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-56" />
        </div>
      ) : stats.isError ? (
        <QueryError
          error={stats.error}
          title="Couldn't load stats"
          onRetry={() => void stats.refetch()}
        />
      ) : (
        <div className="flex flex-col gap-4" data-stale={stats.isPlaceholderData || undefined}>
          <div className={STAT_GRID}>
            {TOTALS.map((t) => (
              <Card key={t.key} size="sm">
                <CardHeader>
                  <CardTitle className="text-sm font-normal text-muted-foreground">
                    {t.label}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div
                    className={`text-2xl font-semibold tabular-nums ${t.key === "errors" && stats.data.totals.errors > 0 ? "text-destructive" : ""}`}
                  >
                    {formatCount(t.key === "queued" ? stats.data.queued : stats.data.totals[t.key])}
                  </div>
                  <div className="text-xs text-muted-foreground">{t.hint}</div>
                </CardContent>
              </Card>
            ))}
          </div>
          <Card>
            <CardContent>
              <DailyChart series={fillDailySeries(stats.data.daily, stats.data.days, new Date())} />
            </CardContent>
          </Card>
          <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
            <RecentPlays plays={stats.data.recentPlays} />
            <RecentErrors errors={stats.data.recentErrors} />
          </div>
        </div>
      )}
      {/* all-time (retention-bounded), so outside the range-dependent stats */}
      <DevicesCard addonId={addonId} />
    </div>
  );
}
