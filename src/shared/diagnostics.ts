/**
 * GET /api/diagnostics/providers: one small live request to every outside service the Worker
 * calls, made from inside the Worker (so the answer shows what Cloudflare's addresses get).
 * Never carries a key, token or configured URL.
 */

/** what a provider check found */
export type ProviderVerdict =
  /** answered and the answer looked right */
  | "ok"
  /** refused us: 403, 429, 451 or a challenge page */
  | "blocked"
  /** no answer within the check's time limit */
  | "timeout"
  /** answered 2xx, but the answer was not what the provider normally sends */
  | "bad-data"
  /** any other failure (another HTTP status, network error, rejected key) */
  | "error"
  /** not checked: no key configured, nothing to check, or the subrequest budget ran out */
  | "skipped";

export const PROVIDER_VERDICTS: readonly ProviderVerdict[] = [
  "ok",
  "blocked",
  "timeout",
  "bad-data",
  "error",
  "skipped",
];

export type ProviderGroup = "metadata" | "catalogs" | "torrents" | "debrid" | "configured";

export interface ProviderCheck {
  /** stable id, usable as ?only=<name> */
  name: string;
  /** display name */
  label: string;
  group: ProviderGroup;
  /** what FlareStream uses it for */
  usedFor: string;
  /** whether its key is set; null when it needs none */
  keyConfigured: boolean | null;
  verdict: ProviderVerdict;
  /** HTTP status of the last answer; null when none came */
  httpStatus: number | null;
  /** time the check took, ms */
  latencyMs: number;
  /** one short line: what the answer held, or why it failed (never a secret or URL) */
  detail: string;
}

export interface ProvidersReport {
  checkedAt: string;
  /** outbound requests the run made */
  subrequests: number;
  checks: ProviderCheck[];
}
