import type { Template } from "@shared/api.ts";
import { useId } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { summarizeFilters } from "@/lib/filter-summary";

interface TemplatePickerProps {
  templates: Template[];
  value: string | null;
  onChange: (id: string) => void;
  "aria-labelledby"?: string;
}

/** Template cards (name, description, key facts); the API already returns builtins first. */
export function TemplatePicker({ templates, value, onChange, ...aria }: TemplatePickerProps) {
  const id = useId();
  return (
    <RadioGroup
      value={value}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next);
      }}
      {...aria}
    >
      {templates.map((t) => (
        <FieldLabel key={t.id} htmlFor={`${id}-${t.id}`}>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle>
                {t.name}
                {!t.builtin && <Badge variant="outline">Custom</Badge>}
              </FieldTitle>
              {t.description && <FieldDescription>{t.description}</FieldDescription>}
              <p className="text-xs text-muted-foreground">
                {summarizeFilters(t.filters).join(" · ")}
              </p>
            </FieldContent>
            <RadioGroupItem value={t.id} id={`${id}-${t.id}`} />
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}
