import { useId } from "react";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { Explained } from "@/lib/filter-labels";
import { cn } from "@/lib/utils";

interface ChoiceCardsProps<T extends string> {
  options: readonly T[];
  info: Record<T, Explained>;
  value: T;
  onChange: (value: T) => void;
  "aria-labelledby"?: string;
  /** Lay cards out in columns from `sm` up. */
  columns?: 1 | 2 | 3;
}

/** Radio group rendered as selectable cards with a title and a plain-English explanation. */
export function ChoiceCards<T extends string>({
  options,
  info,
  value,
  onChange,
  columns = 1,
  ...aria
}: ChoiceCardsProps<T>) {
  const id = useId();
  return (
    <RadioGroup
      value={value}
      onValueChange={(next) => {
        const match = options.find((o) => o === next);
        if (match !== undefined) onChange(match);
      }}
      className={cn(columns === 2 && "sm:grid-cols-2", columns === 3 && "sm:grid-cols-3")}
      {...aria}
    >
      {options.map((option) => (
        <FieldLabel key={option} htmlFor={`${id}-${option}`}>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle>{info[option].title}</FieldTitle>
              <FieldDescription>{info[option].description}</FieldDescription>
            </FieldContent>
            <RadioGroupItem value={option} id={`${id}-${option}`} />
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}
