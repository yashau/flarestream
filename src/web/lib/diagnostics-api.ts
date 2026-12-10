/**
 * Provider checks (GET /api/diagnostics/providers). A mutation, not a query: every run makes
 * live requests to every outside service, so it only runs when asked.
 */
import {
  PROVIDER_VERDICTS,
  type ProviderVerdict,
  type ProvidersReport,
} from "@shared/diagnostics.ts";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiRequest, errorMessage } from "./api-client.ts";

export function useCheckProviders() {
  return useMutation({
    mutationFn: () => apiRequest<ProvidersReport>("GET", "/api/diagnostics/providers"),
    onError: (error) => toast.error(errorMessage(error)),
  });
}

export const VERDICT_LABELS: Record<ProviderVerdict, string> = {
  ok: "OK",
  blocked: "Blocked",
  timeout: "Timeout",
  "bad-data": "Bad data",
  error: "Error",
  skipped: "Skipped",
};

/** how many checks got each verdict, in PROVIDER_VERDICTS order, zeros left out */
export function verdictCounts(report: ProvidersReport): [ProviderVerdict, number][] {
  const counts = new Map<ProviderVerdict, number>();
  for (const c of report.checks) counts.set(c.verdict, (counts.get(c.verdict) ?? 0) + 1);
  return PROVIDER_VERDICTS.filter((v) => counts.has(v)).map((v) => [v, counts.get(v) ?? 0]);
}
