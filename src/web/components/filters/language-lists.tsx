import { DEFAULT_FILTERS, type SpecialLanguage } from "@shared/filters.ts";
import { PlusIcon } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import type { ChipRules } from "@/lib/chips";
import { visibleErrors, withFieldGroup } from "@/lib/form";
import {
  excludedLanguageRules,
  languageChipLabel,
  requiredLanguageRules,
  SPECIAL_LANGUAGE_LABELS,
} from "@/lib/language-choices";
import { ChipInput } from "../chip-input.tsx";
import { SwitchRow } from "../switch-row.tsx";

interface ListField {
  name: "requiredLanguages" | "excludedLanguages";
  label: string;
  description: string;
  placeholder: string;
  rules: ChipRules;
  specials: readonly SpecialLanguage[];
}

const LIST_FIELDS: readonly ListField[] = [
  {
    name: "requiredLanguages",
    label: "Required audio languages",
    description:
      "Only releases with at least one of these audio languages are shown. Releases whose language can't be told are kept; a multi-audio release that doesn't name its languages counts as a match. Empty = no rule.",
    placeholder: "e.g. en, original",
    rules: requiredLanguageRules,
    specials: ["original", "multi"],
  },
  {
    name: "excludedLanguages",
    label: "Excluded audio languages",
    description:
      "Releases whose audio is only in these languages are hidden (an English + Russian release stays when Russian is excluded). Add Unknown to hide releases whose language can't be told.",
    placeholder: "e.g. ru",
    rules: excludedLanguageRules,
    specials: ["original", "multi", "unknown"],
  },
];

/** Required / excluded audio language chip lists, with quick chips for the special values. */
export const LanguageLists = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function LanguageLists({ group }) {
    const id = useId();
    return (
      <>
        {LIST_FIELDS.map((lf) => (
          <group.Field key={lf.name} name={lf.name}>
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              const value = field.state.value ?? [];
              const inputId = `${id}-${lf.name}`;
              return (
                <Field data-invalid={errors.length > 0}>
                  <FieldLabel htmlFor={inputId}>{lf.label}</FieldLabel>
                  <ChipInput
                    id={inputId}
                    rules={lf.rules}
                    value={value}
                    onChange={field.handleChange}
                    onBlur={field.handleBlur}
                    formatChip={languageChipLabel}
                    placeholder={lf.placeholder}
                    invalidHint={`use two-letter codes such as en, fr, ja, or ${lf.specials.join(", ")}`}
                    aria-describedby={`${inputId}-desc`}
                  />
                  <div className="flex flex-wrap gap-2">
                    {lf.specials.map((s) => (
                      <Button
                        key={s}
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={value.includes(s)}
                        onClick={() => field.handleChange([...value, s])}
                      >
                        <PlusIcon data-icon="inline-start" aria-hidden />
                        {SPECIAL_LANGUAGE_LABELS[s]}
                      </Button>
                    ))}
                  </div>
                  <FieldDescription id={`${inputId}-desc`}>{lf.description}</FieldDescription>
                  <FieldError errors={errors} />
                </Field>
              );
            }}
          </group.Field>
        ))}
        <group.Field name="strictLanguageExclusion">
          {(field) => (
            <SwitchRow
              id={`${id}-strict`}
              title="Strict exclusion"
              description="Hide a release when any of its audio languages is excluded, even if it also has others."
              checked={field.state.value === true}
              onCheckedChange={field.handleChange}
            />
          )}
        </group.Field>
      </>
    );
  },
});
