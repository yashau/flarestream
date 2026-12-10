import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { useId } from "react";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { keywordRules, languageRules } from "@/lib/chips";
import { FILTER_FIELDS } from "@/lib/filter-fields";
import { visibleErrors, withFieldGroup } from "@/lib/form";
import { ChipInput } from "../chip-input.tsx";
import { FilterSection } from "./filter-section.tsx";
import { LanguageLists } from "./language-lists.tsx";
import { OriginalLanguageRules } from "./original-language-rules.tsx";

const KEYWORD_FIELDS = [
  {
    name: "requireKeywords",
    label: "Must contain",
    description:
      "If set, a release must contain at least one of these words (not case-sensitive). Usually left empty.",
    placeholder: "e.g. REPACK",
  },
  {
    name: "excludeKeywords",
    label: "Must not contain",
    description:
      "Releases containing any of these words are hidden, e.g. a release group the person dislikes.",
    placeholder: "e.g. HC, Dubbed",
  },
] as const;

export const TextSection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function TextSection({ group }) {
    const id = useId();
    return (
      <FilterSection
        title="Languages & keywords"
        description="Type a value and press Enter, or paste a comma-separated list."
      >
        <group.Field name="preferredLanguages">
          {(field) => {
            const errors = visibleErrors(field.state.meta);
            return (
              <Field data-invalid={errors.length > 0}>
                <FieldLabel htmlFor={`${id}-lang`}>Preferred languages</FieldLabel>
                <ChipInput
                  id={`${id}-lang`}
                  rules={languageRules}
                  value={field.state.value}
                  onChange={field.handleChange}
                  onBlur={field.handleBlur}
                  placeholder="e.g. en, de"
                  invalidHint="use two-letter codes such as en, fr, de, es, ja"
                  aria-describedby={`${id}-lang-desc`}
                />
                <FieldDescription id={`${id}-lang-desc`}>
                  Two-letter codes (ISO 639-1). Releases with these audio languages rank higher when
                  "Language" is in the sort order; nothing is hidden. A release that names no
                  language counts as the title's original language.
                </FieldDescription>
                <FieldError errors={errors} />
              </Field>
            );
          }}
        </group.Field>

        <LanguageLists form={group} fields={FILTER_FIELDS} />
        <OriginalLanguageRules form={group} fields={FILTER_FIELDS} />

        {KEYWORD_FIELDS.map((kw) => (
          <group.Field key={kw.name} name={kw.name}>
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              return (
                <Field data-invalid={errors.length > 0}>
                  <FieldLabel htmlFor={`${id}-${kw.name}`}>{kw.label}</FieldLabel>
                  <ChipInput
                    id={`${id}-${kw.name}`}
                    rules={keywordRules}
                    value={field.state.value}
                    onChange={field.handleChange}
                    onBlur={field.handleBlur}
                    placeholder={kw.placeholder}
                    aria-describedby={`${id}-${kw.name}-desc`}
                  />
                  <FieldDescription id={`${id}-${kw.name}-desc`}>{kw.description}</FieldDescription>
                  <FieldError errors={errors} />
                </Field>
              );
            }}
          </group.Field>
        ))}
      </FilterSection>
    );
  },
});
