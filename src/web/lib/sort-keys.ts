import { SORT_KEYS, type SortKey } from "@shared/filters.ts";

/** Move the item at `from` by `delta` positions; out-of-range moves return the list unchanged. */
export function moveItem<T>(list: readonly T[], from: number, delta: number): T[] {
  const to = from + delta;
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

/** Remove an item, unless the list would fall below `min` items. */
export function removeItem<T>(list: readonly T[], item: T, min = 0): T[] {
  if (list.length <= min) return [...list];
  return list.filter((k) => k !== item);
}

/** Append an item at the lowest priority, unless already present. */
export function addItem<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? [...list] : [...list, item];
}

/** Items of `all` not yet in the list, in `all`'s order. */
export function availableItems<T>(all: readonly T[], list: readonly T[]): T[] {
  return all.filter((k) => !list.includes(k));
}

/** Remove a sort key; the last remaining key cannot be removed (schema requires at least one). */
export function removeSortKey(sort: readonly SortKey[], key: SortKey): SortKey[] {
  return removeItem(sort, key, 1);
}

/** Append a key at the lowest priority, unless already present. */
export function addSortKey(sort: readonly SortKey[], key: SortKey): SortKey[] {
  return addItem(sort, key);
}

/** Keys not yet in the sort list, in canonical order. */
export function availableSortKeys(sort: readonly SortKey[]): SortKey[] {
  return availableItems(SORT_KEYS, sort);
}

/**
 * Drag and drop: the gap (0..n) the pointer is over, given each row's vertical midpoint in
 * list order. Gap i means "before row i"; gap n means "after the last row".
 */
export function dropSlot(midpoints: readonly number[], y: number): number {
  return midpoints.filter((mid) => mid < y).length;
}

/** The `moveItem` delta that drops row `from` into gap `slot` (0 when it would not move). */
export function slotDelta(from: number, slot: number): number {
  // gaps right before and right after the row itself leave it where it is
  return slot > from ? slot - 1 - from : slot - from;
}
