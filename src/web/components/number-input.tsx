import { useState, type ComponentProps } from "react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { formatNumberText, parseNumberText } from "@/lib/number-text";

type InputProps = Omit<ComponentProps<"input">, "value" | "onChange" | "type">;

interface NumberInputProps extends InputProps {
  value: number | null;
  /** Called with a parsed number, or null when cleared (only if `nullable`). */
  onValueChange: (value: number | null) => void;
  nullable?: boolean;
  suffix?: string;
}

/**
 * Text-backed number input: keeps what the user typed ("1.", "") while the form holds a number.
 * Non-nullable inputs restore the last valid value on blur when left empty.
 */
export function NumberInput({
  value,
  onValueChange,
  nullable = false,
  suffix,
  onBlur,
  ...props
}: NumberInputProps) {
  const [state, setState] = useState({ text: formatNumberText(value), value });
  let text = state.text;
  if (!Object.is(state.value, value)) {
    // value changed from outside (reset, template applied): show it
    text = formatNumberText(value);
    setState({ text, value });
  }

  return (
    <InputGroup>
      <InputGroupInput
        inputMode="decimal"
        autoComplete="off"
        {...props}
        type="text"
        value={text}
        onChange={(e) => {
          const raw = e.target.value;
          const parsed = parseNumberText(raw);
          if (parsed === undefined || (parsed === null && !nullable)) {
            setState({ text: raw, value });
            return;
          }
          setState({ text: raw, value: parsed });
          onValueChange(parsed);
        }}
        onBlur={(e) => {
          if (parseNumberText(text) === undefined || (text.trim() === "" && !nullable)) {
            setState({ text: formatNumberText(value), value });
          }
          onBlur?.(e);
        }}
      />
      {suffix && (
        <InputGroupAddon align="inline-end">
          <InputGroupText>{suffix}</InputGroupText>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
