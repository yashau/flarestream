import { MAX_ADDONS_LIMIT } from "@shared/api.ts";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { NumberInput } from "../number-input.tsx";

interface MaxAddonsFieldProps {
  id: string;
  value: number;
  onChange: (value: number) => void;
  onBlur: () => void;
  errors: { message?: string }[];
}

/** TorBox only: how many people (addons) may share this account. */
export function MaxAddonsField({ id, value, onChange, onBlur, errors }: MaxAddonsFieldProps) {
  return (
    <Field data-invalid={errors.length > 0}>
      <FieldLabel htmlFor={id}>People who can share this account</FieldLabel>
      <div className="max-w-40">
        <NumberInput
          id={id}
          inputMode="numeric"
          value={value}
          suffix={value === 1 ? "person" : "people"}
          onValueChange={(v) => {
            if (v !== null) onChange(v);
          }}
          onBlur={onBlur}
          aria-invalid={errors.length > 0}
        />
      </div>
      <FieldDescription>
        Each person gets their own addon. Up to {MAX_ADDONS_LIMIT}; pick what you're comfortable
        sharing. TorBox's "concurrent slots" count uncached downloads, not people.
      </FieldDescription>
      <FieldError errors={errors} />
    </Field>
  );
}
