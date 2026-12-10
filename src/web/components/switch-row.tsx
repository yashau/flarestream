import type { ReactNode } from "react";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";

interface SwitchRowProps {
  id: string;
  title: ReactNode;
  description?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/** A switch whose whole row (title and description) is the label, so all of it is tappable. */
export function SwitchRow({
  id,
  title,
  description,
  checked,
  disabled,
  onCheckedChange,
}: SwitchRowProps) {
  return (
    <FieldLabel htmlFor={id} className={disabled ? undefined : "cursor-pointer"}>
      <Field orientation="horizontal" data-disabled={disabled}>
        <FieldContent>
          <FieldTitle id={`${id}-title`}>{title}</FieldTitle>
          {description && <FieldDescription id={`${id}-desc`}>{description}</FieldDescription>}
        </FieldContent>
        <Switch
          id={id}
          checked={checked}
          disabled={disabled}
          // name it by the title alone; the description is read as a description
          aria-labelledby={`${id}-title`}
          aria-describedby={description ? `${id}-desc` : undefined}
          onCheckedChange={(next) => onCheckedChange(next)}
        />
      </Field>
    </FieldLabel>
  );
}
