import type { PreviewResult, PreviewStream } from "@shared/api.ts";
import { TriangleAlertIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatBytes } from "@/lib/format";

function CachedBadge({ cached }: { cached: PreviewStream["cached"] }) {
  if (cached === null) return <Badge variant="outline">Unknown</Badge>;
  return cached ? (
    <Badge variant="secondary">Cached</Badge>
  ) : (
    <Badge variant="outline">Not cached</Badge>
  );
}

export function PreviewResults({ result }: { result: PreviewResult }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        <span className="font-medium">{result.title ?? result.id}</span>
        <span className="text-muted-foreground tabular-nums">
          {result.streams.length} shown of {result.totalFound} found · {result.tookMs} ms
        </span>
      </div>
      {result.warnings && result.warnings.length > 0 && (
        <Alert>
          <TriangleAlertIcon aria-hidden />
          <AlertTitle>Search finished with warnings</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {result.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {result.streams.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          {result.totalFound === 0
            ? "No releases found for this title."
            : `All ${result.totalFound} releases were filtered out. Loosen the filters to show some.`}
        </p>
      ) : (
        <>
          {/* phones: each stream as a card, like the entry in Stremio */}
          <ol className="flex flex-col gap-2 sm:hidden">
            {result.streams.map((s, i) => (
              <li key={`${s.release}-${i}`} className="flex flex-col gap-2 rounded-xl border p-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-medium whitespace-pre-line">
                    <span className="text-muted-foreground tabular-nums">{i + 1}. </span>
                    {s.name}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-sm tabular-nums">
                    {formatBytes(s.sizeBytes)}
                    <CachedBadge cached={s.cached} />
                  </span>
                </div>
                <p className="text-xs whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">
                  {s.description}
                </p>
              </li>
            ))}
          </ol>
          <div className="hidden rounded-xl border sm:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8 pl-4">#</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Cache</TableHead>
                  <TableHead className="pr-4 text-right">Size</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.streams.map((s, i) => (
                  <TableRow key={`${s.release}-${i}`}>
                    <TableCell className="pl-4 align-top text-muted-foreground tabular-nums">
                      {i + 1}
                    </TableCell>
                    <TableCell className="min-w-28 align-top font-medium whitespace-pre-line">
                      {s.name}
                    </TableCell>
                    <TableCell
                      className="min-w-64 align-top text-xs whitespace-pre-line text-muted-foreground"
                      title={s.release}
                    >
                      {s.description}
                    </TableCell>
                    <TableCell className="align-top">
                      <CachedBadge cached={s.cached} />
                    </TableCell>
                    <TableCell className="pr-4 text-right align-top whitespace-nowrap tabular-nums">
                      {formatBytes(s.sizeBytes)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}
