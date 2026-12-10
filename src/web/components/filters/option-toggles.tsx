import { BanIcon } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

interface OptionTogglesProps<T extends string> {
  options: readonly T[];
  labels: Record<T, string>;
  value: readonly T[];
  onChange: (value: T[]) => void;
  /** "exclude": pressed items are hidden from results and show a ban icon. */
  mode?: "include" | "exclude";
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

/** Multi-select toggle chips; the emitted value keeps the canonical `options` order. */
export function OptionToggles<T extends string>({
  options,
  labels,
  value,
  onChange,
  mode = "include",
  ...aria
}: OptionTogglesProps<T>) {
  return (
    <ToggleGroup
      multiple
      variant="outline"
      size="sm"
      spacing={1}
      className="w-full flex-wrap"
      value={[...value]}
      onValueChange={(next: string[]) => onChange(options.filter((o) => next.includes(o)))}
      {...aria}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option}
          value={option}
          className={
            mode === "exclude"
              ? "data-pressed:border-destructive/40 data-pressed:bg-destructive/10 data-pressed:text-destructive data-pressed:line-through"
              : undefined
          }
          aria-label={mode === "exclude" ? `Exclude ${labels[option]}` : labels[option]}
        >
          {mode === "exclude" && value.includes(option) && <BanIcon aria-hidden />}
          {labels[option]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
