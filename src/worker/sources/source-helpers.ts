/**
 * Small helpers shared by the free-text sources (Torznab, Nyaa, ...): query titles and the
 * per-source dedupe before the cross-source merge (merge.ts).
 */
import type { SourceResult } from "../core/types.ts";

/** Title for free-text queries: punctuation that trips tracker search engines removed. */
export function searchTitle(title: string): string {
  return title
    .replace(/[:;'"!?,.()[\]{}]/g, " ")
    .replace(/&/g, " and ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Dedupe by info hash, else by title+size; keeps the first, with the highest seeders seen. */
export function dedupeResults(results: SourceResult[]): SourceResult[] {
  const byKey = new Map<string, SourceResult>();
  for (const r of results) {
    const key = r.infoHash ? `h:${r.infoHash}` : `t:${r.title.toLowerCase()}|${r.sizeBytes ?? "?"}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, r);
      continue;
    }
    if ((r.seeders ?? -1) > (prev.seeders ?? -1)) byKey.set(key, { ...prev, seeders: r.seeders });
  }
  return [...byKey.values()];
}
