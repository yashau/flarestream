import { CODECS, DEFAULT_FILTERS, RESOLUTIONS, SOURCES } from "@shared/filters.ts";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldError, FieldLegend, FieldSet } from "@/components/ui/field";
import { CODEC_LABELS, RESOLUTION_LABELS, SOURCE_LABELS, TRASH_SOURCES } from "@/lib/filter-labels";
import { visibleErrors, withFieldGroup } from "@/lib/form";
import { FilterSection } from "./filter-section.tsx";
import { OptionToggles } from "./option-toggles.tsx";

export const QualitySection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function QualitySection({ group }) {
    const id = useId();
    return (
      <FilterSection
        title="Quality"
        description="Which releases are allowed at all. Everything not listed here can still show up."
      >
        <group.Field name="resolutions">
          {(field) => {
            const errors = visibleErrors(field.state.meta);
            return (
              <FieldSet data-invalid={errors.length > 0}>
                <FieldLegend variant="label" id={`${id}-res`}>
                  Resolutions
                </FieldLegend>
                <FieldDescription>Only these resolutions are shown.</FieldDescription>
                <OptionToggles
                  options={RESOLUTIONS}
                  labels={RESOLUTION_LABELS}
                  value={field.state.value}
                  onChange={(v) => {
                    field.handleChange(v);
                    field.handleBlur();
                  }}
                  aria-labelledby={`${id}-res`}
                />
                <FieldError
                  errors={errors.length ? [{ message: "Pick at least one resolution." }] : []}
                />
              </FieldSet>
            );
          }}
        </group.Field>

        <group.Field name="excludeSources">
          {(field) => {
            const value = field.state.value;
            const allTrash = TRASH_SOURCES.every((s) => value.includes(s));
            return (
              <FieldSet>
                <FieldLegend variant="label" id={`${id}-src`}>
                  Hide sources
                </FieldLegend>
                <FieldDescription>
                  Selected sources are removed. CAM, Telesync and Screener are recordings or early
                  copies with poor picture and sound.
                </FieldDescription>
                <OptionToggles
                  mode="exclude"
                  options={SOURCES}
                  labels={SOURCE_LABELS}
                  value={value}
                  onChange={field.handleChange}
                  aria-labelledby={`${id}-src`}
                />
                {!allTrash && (
                  <div>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="px-0"
                      onClick={() =>
                        field.handleChange(
                          SOURCES.filter((s) => value.includes(s) || TRASH_SOURCES.includes(s)),
                        )
                      }
                    >
                      Hide CAM, Telesync and Screener
                    </Button>
                  </div>
                )}
              </FieldSet>
            );
          }}
        </group.Field>

        <group.Field name="excludeCodecs">
          {(field) => (
            <FieldSet>
              <FieldLegend variant="label" id={`${id}-codec`}>
                Hide codecs
              </FieldLegend>
              <FieldDescription>
                Hide codecs the person's device can't decode, e.g. AV1 on older TVs and sticks.
              </FieldDescription>
              <OptionToggles
                mode="exclude"
                options={CODECS}
                labels={CODEC_LABELS}
                value={field.state.value}
                onChange={field.handleChange}
                aria-labelledby={`${id}-codec`}
              />
            </FieldSet>
          )}
        </group.Field>
      </FilterSection>
    );
  },
});
