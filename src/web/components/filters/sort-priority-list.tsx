import { SORT_KEYS, type SortKey } from "@shared/filters.ts";
import { SORT_KEY_INFO } from "@/lib/filter-labels";
import { RankedList } from "./ranked-list.tsx";

interface SortPriorityListProps {
  value: readonly SortKey[];
  onChange: (value: SortKey[]) => void;
  "aria-labelledby"?: string;
}

/** Ordered sort keys; first key dominates. At least one key always stays. */
export function SortPriorityList(props: SortPriorityListProps) {
  return (
    <RankedList
      options={SORT_KEYS}
      info={SORT_KEY_INFO}
      min={1}
      addLabel="Add sort key"
      {...props}
    />
  );
}
