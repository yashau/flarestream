import type { ProviderCheck, ProviderVerdict } from "@shared/diagnostics.ts";
import { ActivityIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCheckProviders, VERDICT_LABELS, verdictCounts } from "@/lib/diagnostics-api";

const VARIANTS: Record<ProviderVerdict, "secondary" | "destructive" | "outline"> = {
  ok: "secondary",
  blocked: "destructive",
  timeout: "destructive",
  "bad-data": "destructive",
  error: "destructive",
  skipped: "outline",
};

function VerdictBadge({ verdict }: { verdict: ProviderVerdict }) {
  return <Badge variant={VARIANTS[verdict]}>{VERDICT_LABELS[verdict]}</Badge>;
}

function keyText(c: ProviderCheck): string {
  if (c.keyConfigured === null) return "None needed";
  return c.keyConfigured ? "Set" : "Missing";
}

/** Runs every provider check from the Worker and lists the results. */
export function ProviderHealth() {
  const check = useCheckProviders();
  const report = check.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Provider health</CardTitle>
        <CardDescription>
          One small live request to every outside service, made from the Worker, so it shows what
          Cloudflare's addresses get. Takes up to half a minute.
        </CardDescription>
        <CardAction>
          <Button variant="outline" disabled={check.isPending} onClick={() => check.mutate()}>
            {check.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <ActivityIcon data-icon="inline-start" aria-hidden />
            )}
            Check providers
          </Button>
        </CardAction>
      </CardHeader>
      {report && (
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            {verdictCounts(report)
              .map(([v, n]) => `${n} ${VERDICT_LABELS[v].toLowerCase()}`)
              .join(" · ")}{" "}
            · {report.subrequests} requests · {new Date(report.checkedAt).toLocaleString()}
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Provider</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>HTTP</TableHead>
                <TableHead className="text-right">Time</TableHead>
                <TableHead>Key</TableHead>
                <TableHead>Detail</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.checks.map((c) => (
                <TableRow key={c.name}>
                  <TableCell>
                    <div className="font-medium">{c.label}</div>
                    <div className="text-xs text-muted-foreground">{c.usedFor}</div>
                  </TableCell>
                  <TableCell>
                    <VerdictBadge verdict={c.verdict} />
                  </TableCell>
                  <TableCell className="tabular-nums">{c.httpStatus ?? "–"}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {c.verdict === "skipped" ? "–" : `${c.latencyMs} ms`}
                  </TableCell>
                  <TableCell>{keyText(c)}</TableCell>
                  <TableCell className="whitespace-normal text-muted-foreground">
                    {c.detail}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      )}
    </Card>
  );
}
