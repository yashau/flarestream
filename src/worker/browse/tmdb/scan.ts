/**
 * Reading a TMDB list a few pages at a time and keeping only the entries a test accepts (a
 * genre in the trending feed, titles that really match a search). Filtered pages no longer
 * line up with TMDB's pages of 20, so callers page the kept entries by `skip` themselves; the
 * scan stops as soon as it holds enough of them, at TMDB's last page, or at `maxPages`.
 */
import type { TmdbItem, TmdbPage } from "./catalogs.ts";

export interface ScanOptions {
  /** pages asked for at once at the start */
  first: number;
  /** pages asked for at once after that (parallel; keep within the connection limit) */
  batch: number;
  /** last TMDB page read */
  maxPages: number;
}

/**
 * The kept entries of pages 1… in TMDB's order, once each, until at least `need` are kept.
 * A page that fails is skipped; when every page fails, the first error is thrown.
 */
export async function scanPages(
  fetchPage: (page: number) => Promise<TmdbPage | null>,
  keep: (item: TmdbItem) => boolean,
  need: number,
  o: ScanOptions,
): Promise<TmdbItem[]> {
  const out: TmdbItem[] = [];
  const seen = new Set<number>();
  let next = 1;
  let last = o.maxPages;
  let size = Math.max(1, o.first);
  let answered = 0;
  let failure: unknown = null;
  while (next <= last && out.length < need) {
    const pages: number[] = [];
    for (let p = next; p <= Math.min(last, next + size - 1); p++) pages.push(p);
    const settled = await Promise.allSettled(pages.map(fetchPage));
    settled.forEach((r, i) => {
      if (r.status === "rejected") {
        failure ??= r.reason;
        return;
      }
      answered++;
      const page = pages[i] ?? 0;
      if (!r.value) {
        last = Math.min(last, page - 1);
        return;
      }
      if (r.value.total_pages !== undefined) last = Math.min(last, r.value.total_pages);
      for (const item of r.value.results ?? []) {
        if (!item?.id || seen.has(item.id) || !keep(item)) continue;
        seen.add(item.id);
        out.push(item);
      }
    });
    next += pages.length;
    size = Math.max(1, o.batch);
  }
  if (answered === 0 && failure) throw failure;
  return out;
}
