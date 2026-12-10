/**
 * Paging over a source whose items we filter. Stremio and Nuvio ask for the next page with
 * skip = items they already received, so a page built by filtering one source page would
 * start the next one too early (repeating items) whenever something was left out. Instead the
 * source is read in fixed blocks from the start (each block cached by the caller), filtered,
 * and the requested window cut from the filtered sequence. Earlier blocks are normally cache
 * hits: the client read them on its way to this page.
 */

export interface FilteredPageOptions<R> {
  /** items already received (the request's skip) */
  skip: number;
  /** items per answer */
  size: number;
  /** items per source block (a block shorter than this is the last one) */
  blockSize: number;
  /** most blocks read for one answer */
  maxBlocks: number;
  /** source block `index` (items index*blockSize …) */
  block(index: number): Promise<R[]>;
  keep(item: R): boolean;
}

export async function filteredPage<R>(o: FilteredPageOptions<R>): Promise<R[]> {
  const kept: R[] = [];
  for (let i = 0; i < o.maxBlocks && kept.length < o.skip + o.size; i++) {
    const raw = await o.block(i);
    for (const item of raw) if (o.keep(item)) kept.push(item);
    if (raw.length < o.blockSize) break;
  }
  return kept.slice(o.skip, o.skip + o.size);
}
