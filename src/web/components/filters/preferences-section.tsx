import {
  AUDIO_TAGS,
  CHANNEL_LAYOUTS,
  CODECS,
  DEFAULT_FILTERS,
  SOURCES,
  VISUAL_TAGS,
  type SortKey,
} from "@shared/filters.ts";
import { useId, useMemo } from "react";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import {
  AUDIO_LABELS,
  CHANNEL_LABELS,
  CODEC_LABELS,
  SORT_KEY_INFO,
  SOURCE_LABELS,
  titlesOnly,
  VISUAL_LABELS,
} from "@/lib/filter-labels";
import { withFieldGroup } from "@/lib/form";
import { FilterSection } from "./filter-section.tsx";
import { RankedList } from "./ranked-list.tsx";

interface PreferListProps<T extends string> {
  title: string;
  /** the sort key this list reorders */
  sortKey: SortKey;
  sort: readonly SortKey[];
  options: readonly T[];
  labels: Record<T, string>;
  value: readonly T[] | undefined;
  onChange: (value: T[]) => void;
  /** spell out the usual order while the list is empty (when it is simply `options`' order) */
  showUsualOrder?: boolean;
}

/** what an empty list ranks by */
function usualOrderText<T extends string>(
  options: readonly T[],
  labels: Record<T, string>,
  spellOut: boolean,
): string {
  if (!spellOut) return "No preference: the usual order.";
  return `No preference: the usual order, ${options.map((o) => labels[o]).join(", ")}.`;
}

function PreferList<T extends string>({
  title,
  sortKey,
  sort,
  options,
  labels,
  value = [],
  onChange,
  showUsualOrder = false,
}: PreferListProps<T>) {
  const id = useId();
  const info = useMemo(() => titlesOnly(labels), [labels]);
  return (
    <FieldSet>
      <FieldLegend variant="label" id={`${id}-legend`}>
        {title}
      </FieldLegend>
      <RankedList
        options={options}
        info={info}
        value={value}
        onChange={onChange}
        addLabel="Add a preference"
        emptyText={usualOrderText(options, labels, showUsualOrder)}
        aria-labelledby={`${id}-legend`}
      />
      {value.length > 0 && !sort.includes(sortKey) && (
        <FieldDescription>
          Add "{SORT_KEY_INFO[sortKey].title}" to the sort order for this list to take effect.
        </FieldDescription>
      )}
    </FieldSet>
  );
}

/** Ordered per-value preferences that change how their sort key ranks. */
export const PreferencesSection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function PreferencesSection({ group }) {
    return (
      <FilterSection
        title="Preferences"
        description="Put values in the order you prefer them: listed values rank first, in this order, then everything else in the usual order. Each list reorders its sort key, so it only matters when that key is in the sort order. Nothing is hidden."
      >
        <group.Subscribe selector={(s) => s.values.sort}>
          {(sort) => (
            <>
              <group.Field name="preferSources">
                {(f) => (
                  <PreferList
                    title="Source"
                    sortKey="source"
                    sort={sort}
                    options={SOURCES}
                    labels={SOURCE_LABELS}
                    value={f.state.value}
                    onChange={f.handleChange}
                    showUsualOrder
                  />
                )}
              </group.Field>
              <group.Field name="preferCodecs">
                {(f) => (
                  <PreferList
                    title="Video codec"
                    sortKey="codec"
                    sort={sort}
                    options={CODECS}
                    labels={CODEC_LABELS}
                    value={f.state.value}
                    onChange={f.handleChange}
                  />
                )}
              </group.Field>
              <group.Field name="preferVisual">
                {(f) => (
                  <PreferList
                    title="HDR and video tags"
                    sortKey="visual"
                    sort={sort}
                    options={VISUAL_TAGS}
                    labels={VISUAL_LABELS}
                    value={f.state.value}
                    onChange={f.handleChange}
                  />
                )}
              </group.Field>
              <group.Field name="preferAudio">
                {(f) => (
                  <PreferList
                    title="Audio format"
                    sortKey="audio"
                    sort={sort}
                    options={AUDIO_TAGS}
                    labels={AUDIO_LABELS}
                    value={f.state.value}
                    onChange={f.handleChange}
                  />
                )}
              </group.Field>
              <group.Field name="preferChannels">
                {(f) => (
                  <PreferList
                    title="Audio channels"
                    sortKey="channels"
                    sort={sort}
                    options={CHANNEL_LAYOUTS}
                    labels={CHANNEL_LABELS}
                    value={f.state.value}
                    onChange={f.handleChange}
                  />
                )}
              </group.Field>
            </>
          )}
        </group.Subscribe>
      </FilterSection>
    );
  },
});
