import { DEFAULT_FILTERS, SEASON_PACK_MODES } from "@shared/filters.ts";
import { useId } from "react";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { SEASON_PACK_INFO } from "@/lib/filter-labels";
import { visibleErrors, withFieldGroup } from "@/lib/form";
import { NumberInput } from "../number-input.tsx";
import { ChoiceCards } from "./choice-cards.tsx";
import { FilterSection } from "./filter-section.tsx";

const SIZE_FIELDS = [
  {
    key: "movieSizeGb",
    title: "Movie size",
    description: "Per file.",
  },
  {
    key: "episodeSizeGb",
    title: "Episode size",
    description:
      "Size of one episode. For season packs it's the pack divided by its episode count; packs whose episode count isn't known aren't limited.",
  },
] as const;

export const SizeSection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function SizeSection({ group }) {
    const id = useId();
    return (
      <FilterSection title="Size & availability" description="Leave a size box empty for no limit.">
        {SIZE_FIELDS.map(({ key, title, description }) => (
          <FieldSet key={key}>
            <FieldLegend variant="label">{title}</FieldLegend>
            <FieldDescription>{description}</FieldDescription>
            <div className="grid grid-cols-2 gap-3">
              {(["min", "max"] as const).map((bound) => (
                <group.Field key={bound} name={`${key}.${bound}`}>
                  {(field) => {
                    const errors = visibleErrors(field.state.meta);
                    const inputId = `${id}-${key}-${bound}`;
                    return (
                      <Field data-invalid={errors.length > 0}>
                        <FieldLabel htmlFor={inputId} className="text-muted-foreground">
                          {bound === "min" ? "Minimum" : "Maximum"}
                        </FieldLabel>
                        <NumberInput
                          id={inputId}
                          nullable
                          suffix="GB"
                          placeholder="No limit"
                          value={field.state.value}
                          onValueChange={field.handleChange}
                          onBlur={field.handleBlur}
                          aria-invalid={errors.length > 0}
                        />
                        <FieldError errors={errors} />
                      </Field>
                    );
                  }}
                </group.Field>
              ))}
            </div>
          </FieldSet>
        ))}

        <group.Field name="seasonPacks">
          {(field) => (
            <FieldSet>
              <FieldLegend variant="label" id={`${id}-packs`}>
                Season packs
              </FieldLegend>
              <ChoiceCards
                options={SEASON_PACK_MODES}
                info={SEASON_PACK_INFO}
                value={field.state.value}
                onChange={field.handleChange}
                columns={3}
                aria-labelledby={`${id}-packs`}
              />
            </FieldSet>
          )}
        </group.Field>

        <group.Field name="cachedOnly">
          {(field) => (
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={`${id}-cached`}>Cached only</FieldLabel>
                <FieldDescription>
                  On: only results the debrid service already has, so everything starts instantly.
                  Off on a TorBox account: uncached results are listed after cached ones, and
                  playing one queues a download on TorBox that plays when it's ready (up to 5 per
                  person per hour). Real-Debrid stays cached-only.
                </FieldDescription>
              </FieldContent>
              <Switch
                id={`${id}-cached`}
                checked={field.state.value}
                onCheckedChange={(checked) => field.handleChange(checked)}
              />
            </Field>
          )}
        </group.Field>

        <group.Field name="minSeeders">
          {(field) => {
            const errors = visibleErrors(field.state.meta);
            return (
              <Field data-invalid={errors.length > 0} className="sm:max-w-xs">
                <FieldLabel htmlFor={`${id}-seeders`}>Minimum seeders</FieldLabel>
                <NumberInput
                  id={`${id}-seeders`}
                  inputMode="numeric"
                  value={field.state.value}
                  onValueChange={(v) => field.handleChange(v ?? 0)}
                  onBlur={field.handleBlur}
                  aria-invalid={errors.length > 0}
                />
                <FieldDescription>
                  0 = no minimum. Ignored for cached results, which don't need seeders.
                </FieldDescription>
                <FieldError errors={errors} />
              </Field>
            );
          }}
        </group.Field>
      </FilterSection>
    );
  },
});
