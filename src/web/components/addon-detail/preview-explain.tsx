import {
  PREVIEW_FATES,
  type PreviewExplain,
  type PreviewExplainRow,
  type PreviewFate,
} from "@shared/api.ts";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatBytes } from "@/lib/format";

const FATE_LABELS: Record<PreviewFate, string> = {
  shown: "Shown",
  capped: "Capped",
  twin: "Twin",
  failed: "Failed",
  "pool-cap": "Pool cap",
  "not-cached": "Not cached",
  dropped: "Filtered",
  "no-hash": "No hash",
  "prefilter-cap": "Not checked",
  "no-match": "No match",
};

const FATE_HELP: Record<PreviewFate, string> = {
  shown: "served",
  capped: "passed everything; cut by the result limits",
  twin: "the same file or release as another stream (a hidden backup)",
  failed: "recently failed to play",
  "pool-cap": "not among the ranked pool's streams (each resolution keeps its share)",
  "not-cached": "not cached, and only cached streams are served",
  dropped: "dropped by a filter rule",
  "no-hash": "its info hash could not be resolved",
  "prefilter-cap":
    "not sent to the debrid cache check: its budget went to better releases (each resolution keeps its share)",
  "no-match": "not the requested title or episode",
};

function FateBadge({ fate }: { fate: PreviewFate }) {
  const variant = fate === "shown" ? "secondary" : fate === "capped" ? "default" : "outline";
  return (
    <Badge variant={variant} title={FATE_HELP[fate]}>
      {FATE_LABELS[fate]}
    </Badge>
  );
}

function size(r: PreviewExplainRow): string {
  if (r.fileSizeBytes === null) return formatBytes(r.sizeBytes);
  if (r.sizeBytes === null || r.sizeBytes === r.fileSizeBytes) return formatBytes(r.fileSizeBytes);
  return `${formatBytes(r.fileSizeBytes)} of ${formatBytes(r.sizeBytes)}`;
}

/** Every candidate of an explained preview with what became of it, filterable by fate. */
export function PreviewExplainTable({ explain }: { explain: PreviewExplain }) {
  const [fates, setFates] = useState<string[]>([]);
  const counts = new Map<PreviewFate, number>();
  for (const r of explain.rows) counts.set(r.fate, (counts.get(r.fate) ?? 0) + 1);
  const present = PREVIEW_FATES.filter((f) => counts.has(f));
  const rows =
    fates.length === 0 ? explain.rows : explain.rows.filter((r) => fates.includes(r.fate));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span className="font-medium">Every candidate</span>
        <span className="text-muted-foreground tabular-nums">
          {explain.truncated
            ? `first ${explain.rows.length} of ${explain.total}`
            : `${explain.total} in all`}
        </span>
      </div>
      <ToggleGroup
        variant="outline"
        size="sm"
        multiple
        value={fates}
        onValueChange={(next: string[]) => setFates(next)}
        aria-label="Show only these outcomes"
        className="flex-wrap"
      >
        {present.map((f) => (
          <ToggleGroupItem key={f} value={f} title={FATE_HELP[f]}>
            {FATE_LABELS[f]} <span className="tabular-nums">{counts.get(f)}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Outcome</TableHead>
              <TableHead>Rank</TableHead>
              <TableHead>Release</TableHead>
              <TableHead>Why</TableHead>
              <TableHead>Res.</TableHead>
              <TableHead className="pr-4 text-right">Size</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={`${r.infoHash ?? r.release}-${i}`}>
                <TableCell className="pl-4 align-top">
                  <FateBadge fate={r.fate} />
                </TableCell>
                <TableCell className="align-top text-muted-foreground tabular-nums">
                  {r.rank ?? "–"}
                </TableCell>
                <TableCell className="min-w-72 align-top text-xs [overflow-wrap:anywhere]">
                  <div className="font-medium">{r.release}</div>
                  {r.fileName && r.fileName !== r.release && (
                    <div className="text-muted-foreground">{r.fileName}</div>
                  )}
                  <div className="text-muted-foreground">
                    {r.origins.join(", ")}
                    {r.cached === true ? " · cached" : r.cached === false ? " · not cached" : ""}
                    {r.inLibrary ? " · in library" : ""}
                  </div>
                </TableCell>
                <TableCell className="min-w-48 align-top text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {r.detail ?? FATE_HELP[r.fate]}
                </TableCell>
                <TableCell className="align-top text-xs whitespace-nowrap">
                  {r.resolution ?? "–"}
                </TableCell>
                <TableCell className="pr-4 text-right align-top text-xs whitespace-nowrap tabular-nums">
                  {size(r)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
