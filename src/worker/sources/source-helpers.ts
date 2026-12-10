/**
 * Small helpers shared by the free-text sources (Torznab, Nyaa, ...): query titles and the
 * per-source dedupe before the cross-source merge (merge.ts).
 */
import type { MediaMeta, SourceResult } from "../core/types.ts";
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

/** 5 → "05" (fansub episode numbering) */
export const pad2 = (n: number): string => String(n).padStart(2, "0");

/**
 * Up to `max` distinct query titles (main title, then aliases) in Latin script: anime
 * release names are romanised, so a Japanese or Cyrillic alias finds nothing.
 */
export function latinTitles(meta: Pick<MediaMeta, "title" | "aliases">, max: number): string[] {
  const out: string[] = [];
  for (const t of [meta.title, ...meta.aliases]) {
    const s = searchTitle(t);
    if (!s || !/^[\x20-\x7e]+$/.test(s)) continue;
    if (out.some((o) => o.toLowerCase() === s.toLowerCase())) continue;
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}
