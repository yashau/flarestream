import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { useId } from "react";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { groupRules, regexRules, type ChipRules } from "@/lib/chips";
import { visibleErrors, withFieldGroup } from "@/lib/form";
import { ChipInput } from "../chip-input.tsx";
import { SwitchRow } from "../switch-row.tsx";
import { FilterSection } from "./filter-section.tsx";
import { NameRulesTester } from "./name-rules-tester.tsx";

interface ListField {
  name: "requireRegex" | "excludeRegex" | "preferRegex" | "preferGroups" | "excludeGroups";
  label: string;
  description: string;
  placeholder: string;
  rules: ChipRules;
  mono: boolean;
}

const PATTERN_FIELDS: readonly ListField[] = [
  {
    name: "excludeRegex",
    label: "Hide names matching",
    description: "A release whose name matches any of these patterns is hidden.",
    placeholder: "e.g. \\bHC\\b",
    rules: regexRules,
    mono: true,
  },
  {
    name: "requireRegex",
    label: "Only names matching",
    description: "If set, a release must match at least one of these patterns. Usually left empty.",
    placeholder: "e.g. \\b(?:REMUX|BluRay)\\b",
    rules: regexRules,
    mono: true,
  },
  {
    name: "preferRegex",
    label: "Prefer names matching",
    description:
      "Matching releases rank higher; the first pattern in the list counts most. Nothing is hidden.",
    placeholder: "e.g. HDR10\\+",
    rules: regexRules,
    mono: true,
  },
];

const GROUP_FIELDS: readonly ListField[] = [
  {
    name: "preferGroups",
    label: "Preferred release groups",
    description:
      'Ranked in the order added: the first group counts most. Scene groups end the name ("…-FLUX"), fansub groups start it ("[SubsPlease] …").',
    placeholder: "e.g. FraMeSToR, SubsPlease",
    rules: groupRules,
    mono: false,
  },
  {
    name: "excludeGroups",
    label: "Hidden release groups",
    description: "Releases from these groups are hidden. Not case-sensitive.",
    placeholder: "e.g. YIFY",
    rules: groupRules,
    mono: false,
  },
];

/** Regular-expression and release-group rules, with a tester for sample names. */
export const ReleaseNamesSection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function ReleaseNamesSection({ group }) {
    const id = useId();
    const list = (lf: ListField) => (
      <group.Field key={lf.name} name={lf.name}>
        {(field) => {
          const errors = visibleErrors(field.state.meta);
          const inputId = `${id}-${lf.name}`;
          return (
            <Field data-invalid={errors.length > 0}>
              <FieldLabel htmlFor={inputId}>{lf.label}</FieldLabel>
              <ChipInput
                id={inputId}
                rules={lf.rules}
                value={field.state.value ?? []}
                onChange={field.handleChange}
                onBlur={field.handleBlur}
                placeholder={lf.placeholder}
                invalidHint="use a group name such as FLUX"
                mono={lf.mono}
                aria-describedby={`${inputId}-desc`}
              />
              <FieldDescription id={`${inputId}-desc`}>{lf.description}</FieldDescription>
              <FieldError errors={errors} />
            </Field>
          );
        }}
      </group.Field>
    );
    return (
      <FilterSection
        title="Release names"
        description="Patterns are regular expressions tested against the release name and the file name; press Enter after each one. Preferred patterns and groups rank just above the quality keys unless you place them in the sort order yourself."
      >
        {PATTERN_FIELDS.map(list)}
        <group.Field name="regexCaseSensitive">
          {(field) => (
            <SwitchRow
              id={`${id}-case`}
              title="Case-sensitive patterns"
              description="Off: REMUX, Remux and remux all match the same pattern."
              checked={field.state.value === true}
              onCheckedChange={field.handleChange}
            />
          )}
        </group.Field>
        {GROUP_FIELDS.map(list)}
        <group.Subscribe selector={(s) => s.values}>
          {(profile) => <NameRulesTester profile={profile} />}
        </group.Subscribe>
      </FilterSection>
    );
  },
});
