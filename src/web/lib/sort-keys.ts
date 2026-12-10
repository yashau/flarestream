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

/** Remove a sort key; the last remaining key cannot be removed (schema requires at least one). */
export function removeSortKey(sort: readonly SortKey[], key: SortKey): SortKey[] {
  if (sort.length <= 1) return [...sort];
  return sort.filter((k) => k !== key);
}

/** Append a key at the lowest priority, unless already present. */
export function addSortKey(sort: readonly SortKey[], key: SortKey): SortKey[] {
  return sort.includes(key) ? [...sort] : [...sort, key];
}

/** Keys not yet in the sort list, in canonical order. */
export function availableSortKeys(sort: readonly SortKey[]): SortKey[] {
  return SORT_KEYS.filter((k) => !sort.includes(k));
}
