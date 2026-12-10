import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  addItem,
  availableItems,
  dropSlot,
  moveItem,
  removeItem,
  slotDelta,
} from "@/lib/sort-keys";
import { cn } from "@/lib/utils";

export interface RankedInfo {
  title: string;
  description?: string;
}

interface RankedListProps<T extends string> {
  /** every value that can be listed, in the order the add menu shows them */
  options: readonly T[];
  info: Record<T, RankedInfo>;
  value: readonly T[];
  onChange: (value: T[]) => void;
  /** the list can't shrink below this many entries */
  min?: number;
  addLabel: string;
  /** shown in place of the list while it is empty */
  emptyText?: string;
  "aria-labelledby"?: string;
}

interface Drag {
  from: number;
  /** gap 0..n under the pointer */
  slot: number;
  /** row midpoints captured at drag start (rows don't move until drop) */
  midpoints: number[];
}

/**
 * An ordered list, first entry ranks highest. Reorder by dragging the grip (mouse, touch or
 * pen), with arrow keys on the focused grip, or with the up/down buttons.
 */
export function RankedList<T extends string>({
  options,
  info,
  value,
  onChange,
  min = 0,
  addLabel,
  emptyText,
  ...aria
}: RankedListProps<T>) {
  const available = availableItems(options, value);
  const rows = useRef(new Map<T, HTMLLIElement>());
  const grips = useRef(new Map<T, HTMLButtonElement>());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // Moving a focused node in the DOM drops focus. Put it back on the control that had it, or
  // on the moved row's grip when that control is now disabled (e.g. "up" at the top).
  const refocus = useRef<{ el: HTMLElement; key: T } | null>(null);
  useEffect(() => {
    const target = refocus.current;
    refocus.current = null;
    if (!target || document.activeElement === target.el) return;
    if (target.el.isConnected && !target.el.matches(":disabled")) target.el.focus();
    else grips.current.get(target.key)?.focus();
  }, [value]);

  const move = (index: number, delta: number) => {
    const next = moveItem(value, index, delta);
    const key = value[index];
    if (key === undefined || delta === 0 || next.indexOf(key) === index) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && rows.current.get(key)?.contains(active)) {
      refocus.current = { el: active, key };
    }
    onChange(next);
    setAnnouncement(
      `${info[key].title} moved to position ${next.indexOf(key) + 1} of ${next.length}.`,
    );
  };

  const onGripPointerDown = (e: PointerEvent<HTMLButtonElement>, index: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const midpoints = value.map((k) => {
      const r = rows.current.get(k)?.getBoundingClientRect();
      return r ? r.top + r.height / 2 : 0;
    });
    setDrag({ from: index, slot: index, midpoints });
  };
  const onGripPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag) return;
    const slot = dropSlot(drag.midpoints, e.clientY);
    if (slot !== drag.slot) setDrag({ ...drag, slot });
  };
  const onGripPointerUp = () => {
    if (!drag) return;
    move(drag.from, slotDelta(drag.from, drag.slot));
    setDrag(null);
  };
  const onGripKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (delta === 0) return;
    e.preventDefault();
    move(index, delta);
  };

  // where the drop line shows: only for gaps that would actually move the row
  const lineAt = drag && slotDelta(drag.from, drag.slot) !== 0 ? drag.slot : null;

  return (
    <div className="flex flex-col gap-2">
      {value.length === 0 && emptyText && (
        <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
          {emptyText}
        </p>
      )}
      {value.length > 0 && (
        <ol className="flex flex-col divide-y rounded-lg border" {...aria}>
          {value.map((key, index) => {
            const item = info[key];
            return (
              <li
                key={key}
                ref={(el) => {
                  if (el) rows.current.set(key, el);
                  else rows.current.delete(key);
                }}
                className={cn(
                  "relative flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-2 transition-opacity select-none",
                  drag?.from === index && "bg-muted/50 opacity-60",
                )}
              >
                {lineAt === index && <DropLine edge="top" />}
                {lineAt === value.length && index === value.length - 1 && (
                  <DropLine edge="bottom" />
                )}
                <button
                  ref={(el) => {
                    if (el) grips.current.set(key, el);
                    else grips.current.delete(key);
                  }}
                  type="button"
                  className="flex size-7 shrink-0 cursor-grab touch-none pointer-coarse:size-11 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing"
                  aria-label={`Reorder ${item.title}, position ${index + 1} of ${value.length}. Drag, or use the arrow keys.`}
                  onPointerDown={(e) => onGripPointerDown(e, index)}
                  onPointerMove={onGripPointerMove}
                  onPointerUp={onGripPointerUp}
                  onPointerCancel={() => setDrag(null)}
                  onKeyDown={(e) => onGripKeyDown(e, index)}
                >
                  <GripVerticalIcon className="size-4" aria-hidden />
                </button>
                <span
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium tabular-nums"
                  aria-hidden
                >
                  {index + 1}
                </span>
                {/* a title-only entry is short: keep its buttons on the same line on phones */}
                <div className={cn("flex-1", item.description ? "min-w-40" : "min-w-16")}>
                  <div className="text-sm font-medium">{item.title}</div>
                  {item.description && (
                    <div className="text-xs text-muted-foreground">{item.description}</div>
                  )}
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${item.title} up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUpIcon aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${item.title} down`}
                    disabled={index === value.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDownIcon aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${item.title}`}
                    disabled={value.length <= min}
                    onClick={() => onChange(removeItem(value, key, min))}
                  >
                    <XIcon aria-hidden />
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      {available.length > 0 && (
        <div>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="outline" size="sm" />}>
              <PlusIcon data-icon="inline-start" aria-hidden />
              {addLabel}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {available.map((key) => (
                <DropdownMenuItem key={key} onClick={() => onChange(addItem(value, key))}>
                  <div className="flex flex-col">
                    <span>{info[key].title}</span>
                    {info[key].description && (
                      <span className="text-xs text-muted-foreground">{info[key].description}</span>
                    )}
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

function DropLine({ edge }: { edge: "top" | "bottom" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-primary",
        edge === "top" ? "-top-px" : "-bottom-px",
      )}
    />
  );
}
