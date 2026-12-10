import { AUDIO_TAGS, CHANNEL_LAYOUTS, DEFAULT_FILTERS } from "@shared/filters.ts";
import { useId } from "react";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import { AUDIO_LABELS, CHANNEL_LABELS } from "@/lib/filter-labels";
import { withFieldGroup } from "@/lib/form";
import { FilterSection } from "./filter-section.tsx";
import { OptionToggles } from "./option-toggles.tsx";

export const AudioSection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function AudioSection({ group }) {
    const id = useId();
    return (
      <FilterSection title="Audio">
        <group.Field name="excludeAudio">
          {(field) => (
            <FieldSet>
              <FieldLegend variant="label" id={`${id}-audio`}>
                Hide audio formats
              </FieldLegend>
              <FieldDescription>
                Hide formats the person's setup can't play. Some TVs and sticks can't pass through
                TrueHD or DTS, which leads to silent playback or transcoding.
              </FieldDescription>
              <OptionToggles
                mode="exclude"
                options={AUDIO_TAGS}
                labels={AUDIO_LABELS}
                value={field.state.value}
                onChange={field.handleChange}
                aria-labelledby={`${id}-audio`}
              />
            </FieldSet>
          )}
        </group.Field>
        <group.Field name="excludeChannels">
          {(field) => (
            <FieldSet>
              <FieldLegend variant="label" id={`${id}-channels`}>
                Hide audio channels
              </FieldLegend>
              <FieldDescription>
                E.g. hide Stereo and Mono to keep only surround releases. Most names don't state
                their channels; hide "Not stated" too to drop those.
              </FieldDescription>
              <OptionToggles
                mode="exclude"
                options={CHANNEL_LAYOUTS}
                labels={CHANNEL_LABELS}
                value={field.state.value ?? []}
                onChange={field.handleChange}
                aria-labelledby={`${id}-channels`}
              />
            </FieldSet>
          )}
        </group.Field>
      </FilterSection>
    );
  },
});
