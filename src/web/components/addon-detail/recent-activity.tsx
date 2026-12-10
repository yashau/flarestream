import type { AddonStats } from "@shared/api.ts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, formatEpisode, formatRelativeTime } from "@/lib/format";

export function RecentPlays({ plays }: { plays: AddonStats["recentPlays"] }) {
  const now = new Date();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent plays</CardTitle>
        <CardDescription>What was actually started, and which release.</CardDescription>
      </CardHeader>
      <CardContent>
        {plays.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing played in this period.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Title</TableHead>
                <TableHead className="hidden md:table-cell">Release</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {plays.map((p, i) => (
                <TableRow key={`${p.at}-${i}`}>
                  <TableCell
                    className="align-top whitespace-nowrap text-muted-foreground"
                    title={formatDateTime(p.at)}
                  >
                    {formatRelativeTime(p.at, now)}
                  </TableCell>
                  <TableCell className="max-w-64 align-top whitespace-normal">
                    <span className="font-medium">{p.title ?? p.imdbId ?? "Unknown title"}</span>
                    {p.mediaType === "series" && (
                      <span className="ml-1.5 text-muted-foreground tabular-nums">
                        {formatEpisode(p.season, p.episode)}
                      </span>
                    )}
                    {p.release && (
                      <div className="mt-0.5 text-xs break-all text-muted-foreground md:hidden">
                        {p.release}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="hidden max-w-96 align-top text-xs break-all whitespace-normal text-muted-foreground md:table-cell">
                    {p.release ?? "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export function RecentErrors({ errors }: { errors: AddonStats["recentErrors"] }) {
  const now = new Date();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent errors</CardTitle>
      </CardHeader>
      <CardContent>
        {errors.length === 0 ? (
          <p className="text-sm text-muted-foreground">No errors in this period.</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {errors.map((e, i) => (
              <li key={`${e.at}-${i}`} className="flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0">
                <span className="text-xs text-muted-foreground" title={formatDateTime(e.at)}>
                  {formatRelativeTime(e.at, now)}
                </span>
                <span className="text-sm break-words">{e.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
