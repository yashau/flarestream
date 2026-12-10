import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { useId } from "react";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { DEBRID_TIERS_NOTE } from "@/lib/filter-labels";
import { visibleErrors, withFieldGroup } from "@/lib/form";
import { NumberInput } from "../number-input.tsx";
import { FilterSection } from "./filter-section.tsx";
import { SortPriorityList } from "./sort-priority-list.tsx";

const LIMIT_FIELDS = [
  {
    name: "maxResults",
    label: "Max results",
    description: "How many streams the person sees per title (1–100).",
  },
  {
    name: "maxPerResolution",
    label: "Max per resolution",
    description: "Keeps one resolution from crowding out the rest. 0 = unlimited.",
  },
] as const;

export const RankingSection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function RankingSection({ group }) {
    const id = useId();
    return (
      <FilterSection
        title="Sorting & limits"
        description="Results are ordered by the first key; later keys break ties."
      >
        <group.Field name="sort">
          {(field) => (
            <FieldSet>
              <FieldLegend variant="label" id={`${id}-sort`}>
                Sort priority
              </FieldLegend>
              <SortPriorityList
                value={field.state.value}
                onChange={field.handleChange}
                aria-labelledby={`${id}-sort`}
              />
              <FieldDescription>{DEBRID_TIERS_NOTE}</FieldDescription>
            </FieldSet>
          )}
        </group.Field>

        <div className="grid gap-4 sm:grid-cols-2">
          {LIMIT_FIELDS.map((limit) => (
            <group.Field key={limit.name} name={limit.name}>
              {(field) => {
                const errors = visibleErrors(field.state.meta);
                return (
                  <Field data-invalid={errors.length > 0}>
                    <FieldLabel htmlFor={`${id}-${limit.name}`}>{limit.label}</FieldLabel>
                    <NumberInput
                      id={`${id}-${limit.name}`}
                      inputMode="numeric"
                      value={field.state.value}
                      onValueChange={(v) => {
                        if (v !== null) field.handleChange(v);
                      }}
                      onBlur={field.handleBlur}
                      aria-invalid={errors.length > 0}
                    />
                    <FieldDescription>{limit.description}</FieldDescription>
                    <FieldError errors={errors} />
                  </Field>
                );
              }}
            </group.Field>
          ))}
          <group.Field name="maxPerSource">
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              return (
                <Field data-invalid={errors.length > 0}>
                  <FieldLabel htmlFor={`${id}-per-source`}>Max per source</FieldLabel>
                  <NumberInput
                    id={`${id}-per-source`}
                    inputMode="numeric"
                    value={field.state.value ?? 0}
                    onValueChange={(v) => field.handleChange(v ?? 0)}
                    onBlur={field.handleBlur}
                    aria-invalid={errors.length > 0}
                  />
                  <FieldDescription>
                    Keeps one source (REMUX, BluRay, WEB-DL…) from crowding out the rest; the same
                    number for every source. Their order is the Source list under Preferences. 0 =
                    unlimited.
                  </FieldDescription>
                  <FieldError errors={errors} />
                </Field>
              );
            }}
          </group.Field>
          <group.Field name="maxPerLanguage">
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              return (
                <Field data-invalid={errors.length > 0}>
                  <FieldLabel htmlFor={`${id}-per-language`}>Max per audio language</FieldLabel>
                  <NumberInput
                    id={`${id}-per-language`}
                    inputMode="numeric"
                    value={field.state.value ?? 0}
                    onValueChange={(v) => field.handleChange(v ?? 0)}
                    onBlur={field.handleBlur}
                    aria-invalid={errors.length > 0}
                  />
                  <FieldDescription>
                    Keeps one dub from crowding out the rest; a release counts under its most
                    preferred language. 0 = unlimited.
                  </FieldDescription>
                  <FieldError errors={errors} />
                </Field>
              );
            }}
          </group.Field>
        </div>
      </FilterSection>
    );
  },
});
