import type { SortKey } from "@shared/filters.ts";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SORT_KEY_INFO } from "@/lib/filter-labels";
import { addSortKey, availableSortKeys, moveItem, removeSortKey } from "@/lib/sort-keys";

interface SortPriorityListProps {
  value: readonly SortKey[];
  onChange: (value: SortKey[]) => void;
  "aria-labelledby"?: string;
}

/** Ordered sort keys with up/down/remove buttons; first key dominates. */
export function SortPriorityList({ value, onChange, ...aria }: SortPriorityListProps) {
  const available = availableSortKeys(value);
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col divide-y rounded-lg border" {...aria}>
        {value.map((key, index) => (
          <li key={key} className="flex items-center gap-3 px-3 py-2">
            <span
              className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium tabular-nums"
              aria-hidden
            >
              {index + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{SORT_KEY_INFO[key].title}</div>
              <div className="text-xs text-muted-foreground">{SORT_KEY_INFO[key].description}</div>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Move ${SORT_KEY_INFO[key].title} up`}
                disabled={index === 0}
                onClick={() => onChange(moveItem(value, index, -1))}
              >
                <ArrowUpIcon aria-hidden />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Move ${SORT_KEY_INFO[key].title} down`}
                disabled={index === value.length - 1}
                onClick={() => onChange(moveItem(value, index, 1))}
              >
                <ArrowDownIcon aria-hidden />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${SORT_KEY_INFO[key].title}`}
                disabled={value.length <= 1}
                onClick={() => onChange(removeSortKey(value, key))}
              >
                <XIcon aria-hidden />
              </Button>
            </div>
          </li>
        ))}
      </ol>
      {available.length > 0 && (
        <div>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="outline" size="sm" />}>
              <PlusIcon data-icon="inline-start" aria-hidden />
              Add sort key
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {available.map((key) => (
                <DropdownMenuItem key={key} onClick={() => onChange(addSortKey(value, key))}>
                  <div className="flex flex-col">
                    <span>{SORT_KEY_INFO[key].title}</span>
                    <span className="text-xs text-muted-foreground">
                      {SORT_KEY_INFO[key].description}
                    </span>
                  </div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}
