import type { ReactNode } from "react";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface BrowseSelectProps {
  id: string;
  label: ReactNode;
  description?: ReactNode;
  /** [value, label] pairs, in display order */
  options: readonly (readonly [string, string])[];
  value: string;
  onChange: (value: string) => void;
}

/** A labelled single-choice select (value "" is a valid choice, e.g. "No limit"). */
export function BrowseSelect({
  id,
  label,
  description,
  options,
  value,
  onChange,
}: BrowseSelectProps) {
  const items = options.map(([v, l]) => ({ value: v, label: l }));
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          const item = items.find((i) => i.value === next);
          if (item) onChange(item.value);
        }}
      >
        <SelectTrigger
          id={id}
          className="w-full"
          aria-describedby={description ? `${id}-desc` : undefined}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {items.map((i) => (
            <SelectItem key={i.value} value={i.value}>
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {description && <FieldDescription id={`${id}-desc`}>{description}</FieldDescription>}
    </Field>
  );
}
