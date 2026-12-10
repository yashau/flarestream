import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ChipRules } from "@/lib/chips";
import type { ConfigField, ConfigValue } from "@/lib/source-form";
import { ChipInput } from "../chip-input.tsx";
import { NumberInput } from "../number-input.tsx";
import { SwitchRow } from "../switch-row.tsx";

const NUMBER_CHIPS: ChipRules = { normalize: (t) => (/^\d{1,6}$/.test(t) ? t : null) };
const TEXT_CHIPS: ChipRules = { normalize: (t) => (t.trim() === "" ? null : t.trim()) };

interface ConfigFieldInputProps {
  id: string;
  field: ConfigField;
  value: ConfigValue;
  onChange: (value: ConfigValue) => void;
  onBlur: () => void;
  error?: string;
}

/** One generated config field; which control depends on the field's kind. */
export function ConfigFieldInput({
  id,
  field,
  value,
  onChange,
  onBlur,
  error,
}: ConfigFieldInputProps) {
  const inputId = `${id}-${field.key}`;
  const descId = `${inputId}-desc`;
  const label =
    field.optional && field.kind !== "boolean" ? `${field.label} (optional)` : field.label;
  const describedBy = field.help ? descId : undefined;

  if (field.kind === "boolean") {
    return (
      <SwitchRow
        id={inputId}
        title={field.label}
        description={field.help}
        checked={value === true}
        onCheckedChange={onChange}
      />
    );
  }

  let control;
  switch (field.kind) {
    case "number":
    case "seconds":
      control = (
        <NumberInput
          id={inputId}
          nullable
          value={typeof value === "number" ? value : null}
          onValueChange={onChange}
          onBlur={onBlur}
          suffix={field.kind === "seconds" ? "s" : undefined}
          placeholder={
            field.min !== undefined && field.max !== undefined
              ? `${field.min}–${field.max}`
              : undefined
          }
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
      );
      break;
    case "enum":
      control = (
        <ToggleGroup
          variant="outline"
          spacing={0}
          className="flex-wrap"
          value={typeof value === "string" && value !== "" ? [value] : []}
          onValueChange={(next: string[]) => onChange(next[0] ?? "")}
          aria-labelledby={`${inputId}-label`}
        >
          {(field.options ?? []).map((option) => (
            <ToggleGroupItem key={option} value={option}>
              {option}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      );
      break;
    case "number-list":
    case "text-list":
      control = (
        <ChipInput
          id={inputId}
          value={Array.isArray(value) ? value : []}
          onChange={onChange}
          onBlur={onBlur}
          rules={field.kind === "number-list" ? NUMBER_CHIPS : TEXT_CHIPS}
          placeholder={field.kind === "number-list" ? "e.g. 2000, 5000" : undefined}
          invalidHint={field.kind === "number-list" ? "Only whole numbers." : undefined}
          aria-describedby={describedBy}
        />
      );
      break;
    default:
      control = (
        <Input
          id={inputId}
          type={field.kind === "url" ? "url" : "text"}
          inputMode={field.kind === "url" ? "url" : undefined}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={field.kind === "url" ? "https://" : undefined}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
      );
  }

  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel id={`${inputId}-label`} htmlFor={field.kind === "enum" ? undefined : inputId}>
        {label}
      </FieldLabel>
      {control}
      {field.help && (
        <FieldDescription id={descId} className="[overflow-wrap:anywhere]">
          {field.help}
        </FieldDescription>
      )}
      <FieldError errors={error ? [{ message: error }] : []} />
    </Field>
  );
}
