import {
  BROWSE_TYPES,
  findCatalog,
  LIST_SLOTS,
  type BrowseSettings,
  type BrowseType,
  type CatalogDef,
  type ListSource,
} from "@shared/browse.ts";
import { listSlotProblem, MDBLIST_SORTS, parseListRef } from "@shared/list-refs.ts";
import { EyeIcon, KeyRoundIcon } from "lucide-react";
import { useId } from "react";
import { ITEM_ROW } from "@/components/item-row";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemTitle } from "@/components/ui/item";
import {
  canonicalRef,
  setSlot,
  slotOf,
  slotSources,
  TYPE_LABEL,
  type KeyPresence,
} from "@/lib/browse-settings";
import { FilterSection } from "../filters/filter-section.tsx";
import { BrowseSelect } from "./browse-select.tsx";
import { BROWSE_ROW_SLOT, BROWSE_ROW_TITLE } from "./catalog-row.tsx";

const SOURCE_INFO: Record<ListSource, { label: string; placeholder: string; help: string }> = {
  mdblist: {
    label: "MDBList list",
    placeholder: "https://mdblist.com/lists/<user>/<list>",
    help: "A public MDBList list: its link, <user>/<list>, or its id.",
  },
  "tmdb-list": {
    label: "TMDB list",
    placeholder: "https://www.themoviedb.org/list/28",
    help: "A public TMDB list: its link or its number. It keeps its own order.",
  },
  "tmdb-collection": {
    label: "TMDB collection",
    placeholder: "https://www.themoviedb.org/collection/10",
    help: "A film series, e.g. every Star Wars film: its TMDB link or number.",
  },
  "tmdb-discover": {
    label: "TMDB discover query",
    placeholder: "with_genres=28&sort_by=vote_average.desc",
    help: "TMDB discover options joined with &, e.g. with_original_language=ko&vote_count.gte=200 (sort with sort_by).",
  },
};

const sourceOptions = (type: BrowseType): [string, string][] => [
  ["", "Not bound (hidden)"],
  ...slotSources(type).map((v): [string, string] => [v, SOURCE_INFO[v].label]),
];

/** Sort choices per source ("" = the list's own order); TMDB lists and queries have none here. */
const SORT_OPTIONS: Partial<Record<ListSource, [string, string][]>> = {
  mdblist: [
    ["", "List order"],
    ...MDBLIST_SORTS.flatMap((f): [string, string][] => [
      [`${f}.desc`, `${f} (high to low)`],
      [`${f}.asc`, `${f} (low to high)`],
    ]),
  ],
  "tmdb-collection": [
    ["", "Collection order"],
    ["release.asc", "Oldest first"],
    ["release.desc", "Newest first"],
  ],
};

const isSource = (v: string): v is ListSource => v in SOURCE_INFO;

function KeyBadge({ children }: { children: string }) {
  return (
    <div>
      <Badge variant="destructive">
        <KeyRoundIcon data-icon="inline-start" aria-hidden />
        {children}
      </Badge>
    </div>
  );
}

interface SlotEditorProps {
  type: BrowseType;
  slot: number;
  browse: BrowseSettings | undefined;
  onChange: (next: BrowseSettings) => void;
  keys: KeyPresence;
  onPreview?: (defs: readonly CatalogDef[]) => void;
}

function SlotEditor({ type, slot, browse, onChange, keys, onPreview }: SlotEditorProps) {
  const id = useId();
  const binding = slotOf(browse, type, slot);
  const def = findCatalog(type, `fs.list.${slot}`);
  const info = binding ? SOURCE_INFO[binding.source] : null;
  const parsed = binding ? parseListRef(binding.source, binding.ref, type) : null;
  // the same check the save runs (list-refs.ts), so the message matches a refused save
  const error = binding ? listSlotProblem(binding) : null;
  const sorts = binding ? SORT_OPTIONS[binding.source] : undefined;
  const name = `My List ${slot}`;
  return (
    <Item variant="outline" size="sm" className={ITEM_ROW}>
      <ItemTitle id={`${id}-name`} className={BROWSE_ROW_TITLE}>
        {name}
      </ItemTitle>
      {onPreview && def && (
        <ItemActions className={BROWSE_ROW_SLOT}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Preview ${name} (${TYPE_LABEL[type]})`}
            title="Preview"
            disabled={!binding || error !== null}
            onClick={() => onPreview([def])}
          >
            <EyeIcon aria-hidden />
          </Button>
        </ItemActions>
      )}
      <ItemContent className="basis-full">
        <div className="grid gap-3 sm:grid-cols-[13rem_minmax(0,1fr)]">
          <BrowseSelect
            id={`${id}-source`}
            label="Source"
            options={sourceOptions(type)}
            value={binding?.source ?? ""}
            onChange={(v) =>
              onChange(
                setSlot(
                  browse,
                  type,
                  slot,
                  // a new source starts with the typed list but not the old source's order
                  isSource(v) ? { source: v, ref: binding?.ref ?? "" } : null,
                ),
              )
            }
          />
          {binding && info && (
            <Field data-invalid={error !== null}>
              <FieldLabel htmlFor={`${id}-ref`}>List</FieldLabel>
              <Input
                id={`${id}-ref`}
                value={binding.ref}
                placeholder={info.placeholder}
                aria-invalid={error !== null}
                aria-describedby={`${id}-ref-desc`}
                onChange={(e) =>
                  onChange(setSlot(browse, type, slot, { ...binding, ref: e.target.value }))
                }
                onBlur={() => {
                  // store the short form (a pasted link becomes its id)
                  const short = parsed?.ok ? canonicalRef(parsed.ref) : null;
                  if (short !== null && short !== binding.ref) {
                    onChange(setSlot(browse, type, slot, { ...binding, ref: short }));
                  }
                }}
              />
              <FieldDescription id={`${id}-ref-desc`}>{info.help}</FieldDescription>
              {error && <FieldError>{error}</FieldError>}
              {binding.source === "mdblist" && !keys.mdblist && (
                <KeyBadge>Needs MDBList key</KeyBadge>
              )}
              {binding.source !== "mdblist" && !keys.tmdb && <KeyBadge>Needs TMDB key</KeyBadge>}
            </Field>
          )}
          {binding && sorts && (
            <div className="sm:col-start-2">
              <BrowseSelect
                id={`${id}-sort`}
                label="Order"
                options={sorts}
                value={binding.sort ?? ""}
                onChange={(v) => {
                  const { sort: _old, ...rest } = binding;
                  onChange(setSlot(browse, type, slot, v ? { ...rest, sort: v } : rest));
                }}
              />
            </div>
          )}
        </div>
      </ItemContent>
    </Item>
  );
}

interface ListSlotsCardProps {
  browse: BrowseSettings | undefined;
  onChange: (next: BrowseSettings) => void;
  keys: KeyPresence;
  onPreview?: (defs: readonly CatalogDef[]) => void;
}

/** The fixed "My List 1–3" rows per type, each bound to a list (unbound: hidden). */
export function ListSlotsCard({ browse, onChange, keys, onPreview }: ListSlotsCardProps) {
  const slots = Array.from({ length: LIST_SLOTS }, (_, i) => i + 1);
  return (
    <FilterSection
      title="My lists"
      description={`Bind up to ${LIST_SLOTS} lists per type. They come first on the home board as “My List 1”, “My List 2”… (Nuvio users can rename them). An unbound slot is hidden.`}
    >
      {BROWSE_TYPES.map((type) => (
        <FieldSet key={type}>
          <FieldLegend variant="label">{TYPE_LABEL[type]}</FieldLegend>
          <div className="flex flex-col gap-2">
            {slots.map((slot) => (
              <SlotEditor
                key={slot}
                type={type}
                slot={slot}
                browse={browse}
                onChange={onChange}
                keys={keys}
                {...(onPreview ? { onPreview } : {})}
              />
            ))}
          </div>
        </FieldSet>
      ))}
    </FilterSection>
  );
}
