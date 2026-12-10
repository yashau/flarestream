import type { CatalogDef } from "@shared/browse.ts";
import { CheckIcon, EyeIcon, KeyRoundIcon } from "lucide-react";
import { useId } from "react";
import { ITEM_ROW, ITEM_ROW_TITLE } from "@/components/item-row";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { rowTitle, TYPE_LABEL, type CatalogRow as Row, type KeyNote } from "@/lib/browse-settings";

/**
 * The item-row first line (item-row.ts), kept on one centre line on touch screens too: there
 * controls grow to 44 px, so the slot and the title's line box grow with them (19.25 px text +
 * 2 × 12.375 px = 44 px).
 */
export const BROWSE_ROW_TITLE = `${ITEM_ROW_TITLE} pointer-coarse:py-[12.375px]`;
export const BROWSE_ROW_SLOT = "flex h-7 shrink-0 items-center pointer-coarse:h-11";

interface CatalogRowProps {
  row: Row;
  isOn: (def: CatalogDef) => boolean;
  onToggle: (def: CatalogDef, on: boolean) => void;
  note: KeyNote | null;
  /** absent: no preview (template editor) */
  onPreview?: (defs: readonly CatalogDef[]) => void;
}

/**
 * One catalog id: its name(s), a Movies/Series chip per type it has (pressed = on), an optional
 * preview button, then a key note and the description. Title, chips and button share the 28 px
 * first line (item-row.ts) from `sm`; below it the title has its own line and the chips and
 * button share the next one.
 */
export function CatalogRow({ row, isOn, onToggle, note, onPreview }: CatalogRowProps) {
  const id = useId();
  const title = rowTitle(row);
  const on = row.defs.filter(isOn).map((d) => d.type);
  return (
    <Item variant="outline" size="sm" className={ITEM_ROW}>
      <ItemTitle id={`${id}-name`} className={`${BROWSE_ROW_TITLE} basis-full sm:basis-0`}>
        {title}
      </ItemTitle>
      <div className={BROWSE_ROW_SLOT}>
        <ToggleGroup
          multiple
          variant="outline"
          size="sm"
          spacing={1}
          value={on}
          onValueChange={(next: string[]) => {
            for (const def of row.defs) {
              const want = next.includes(def.type);
              if (want !== on.includes(def.type)) onToggle(def, want);
            }
          }}
          aria-labelledby={`${id}-name`}
        >
          {row.defs.map((def) => (
            <ToggleGroupItem
              key={def.type}
              value={def.type}
              aria-label={`${def.name} (${TYPE_LABEL[def.type]})`}
              className="data-pressed:border-primary/40 data-pressed:bg-primary/10"
            >
              {on.includes(def.type) && <CheckIcon data-icon="inline-start" aria-hidden />}
              {TYPE_LABEL[def.type]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {onPreview && (
        <ItemActions className={`${BROWSE_ROW_SLOT} ml-auto`}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Preview ${title}`}
            title="Preview"
            onClick={() => onPreview(row.defs)}
          >
            <EyeIcon aria-hidden />
          </Button>
        </ItemActions>
      )}
      <ItemContent className="basis-full">
        {note && (
          <div className="flex flex-wrap gap-1.5">
            <Badge variant={note.kind === "needs" ? "destructive" : "outline"}>
              <KeyRoundIcon data-icon="inline-start" aria-hidden />
              {note.text}
            </Badge>
          </div>
        )}
        <ItemDescription className="line-clamp-none">{row.defs[0]?.description}</ItemDescription>
      </ItemContent>
    </Item>
  );
}
