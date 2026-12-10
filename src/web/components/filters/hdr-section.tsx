import { DEFAULT_FILTERS, HDR_MODES, VISUAL_TAGS } from "@shared/filters.ts";
import { useId } from "react";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { HDR_MODE_INFO, VISUAL_LABELS } from "@/lib/filter-labels";
import { withFieldGroup } from "@/lib/form";
import { ChoiceCards } from "./choice-cards.tsx";
import { FilterSection } from "./filter-section.tsx";
import { OptionToggles } from "./option-toggles.tsx";

export const HdrSection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function HdrSection({ group }) {
    const id = useId();
    return (
      <FilterSection
        title="HDR & Dolby Vision"
        description="Match the person's screen. Wrong choices here are the usual cause of strange colours."
      >
        <group.Field name="hdrMode">
          {(field) => (
            <FieldSet>
              <FieldLegend variant="label" id={`${id}-mode`}>
                Display
              </FieldLegend>
              <ChoiceCards
                options={HDR_MODES}
                info={HDR_MODE_INFO}
                value={field.state.value}
                onChange={field.handleChange}
                columns={2}
                aria-labelledby={`${id}-mode`}
              />
            </FieldSet>
          )}
        </group.Field>

        <group.Subscribe selector={(s) => s.values.hdrMode}>
          {(hdrMode) => (
            <group.Field name="preferHdr">
              {(field) => (
                <Field orientation="horizontal" data-disabled={hdrMode === "sdr-only"}>
                  <FieldContent>
                    <FieldLabel htmlFor={`${id}-prefer`}>Prefer HDR</FieldLabel>
                    <FieldDescription>
                      {hdrMode === "sdr-only"
                        ? "Not used with SDR only."
                        : "At the same resolution, rank HDR and Dolby Vision above SDR."}
                    </FieldDescription>
                  </FieldContent>
                  <Switch
                    id={`${id}-prefer`}
                    checked={field.state.value}
                    disabled={hdrMode === "sdr-only"}
                    onCheckedChange={(checked) => field.handleChange(checked)}
                  />
                </Field>
              )}
            </group.Field>
          )}
        </group.Subscribe>

        <group.Field name="excludeVisual">
          {(field) => (
            <FieldSet>
              <FieldLegend variant="label" id={`${id}-visual`}>
                Hide visual tags
              </FieldLegend>
              <FieldDescription>
                Fine-grained extras on top of the display choice, e.g. hide 3D or HDR10+.
              </FieldDescription>
              <OptionToggles
                mode="exclude"
                options={VISUAL_TAGS}
                labels={VISUAL_LABELS}
                value={field.state.value}
                onChange={field.handleChange}
                aria-labelledby={`${id}-visual`}
              />
            </FieldSet>
          )}
        </group.Field>
      </FilterSection>
    );
  },
});
