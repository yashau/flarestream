import type { SourceResult } from "../core/types.ts";

/** First result per info hash (results without a hash are kept), order preserved. */
export function uniqueByHash(results: SourceResult[]): SourceResult[] {
  const seen = new Set<string>();
  return results.filter((r) => {
    if (r.infoHash === null) return true;
    if (seen.has(r.infoHash)) return false;
    seen.add(r.infoHash);
    return true;
  });
}

/** Results of the lookups that succeeded; rethrows the first failure only if all failed. */
export function fulfilledOrThrow<R>(settled: PromiseSettledResult<R[]>[]): R[] {
  const ok = settled.filter((s) => s.status === "fulfilled");
  if (ok.length === 0) {
    const failed = settled.find((s) => s.status === "rejected");
    if (failed) throw failed.reason;
    return [];
  }
  return ok.flatMap((s) => s.value);
}
