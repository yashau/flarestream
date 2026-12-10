/**
 * Small helpers shared by the free-text sources (Torznab, Nyaa, ...): query titles and the
 * per-source dedupe before the cross-source merge (merge.ts).
 */
import type { SourceResult } from "../core/types.ts";
import { mergeDuplicates } from "./merge.ts";

/** Title for free-text queries: punctuation that trips tracker search engines removed. */
export function searchTitle(title: string): string {
  return title
    .replace(/[:;'"!?,.()[\]{}]/g, " ")
    .replace(/&/g, " and ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Dedupe one source's own results (several queries return the same torrent): the same merge
 * as across sources (merge.ts), keeping the first title.
 */
export function dedupeResults(results: SourceResult[]): SourceResult[] {
  return mergeDuplicates(results, () => 0);
}
