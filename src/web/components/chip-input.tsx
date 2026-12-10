import { XIcon } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { addChips, chipSeparators, type ChipRules } from "@/lib/chips";
import { cn } from "@/lib/utils";

interface ChipInputProps {
  id: string;
  value: readonly string[];
  onChange: (value: string[]) => void;
  onBlur?: () => void;
  rules: ChipRules;
  placeholder?: string;
  /** Shown when some typed tokens are rejected by `rules`. */
  invalidHint?: string;
  /** Display text for a stored value (default: the value itself). */
  formatChip?: (value: string) => string;
  /** monospace values that may wrap (regular expressions) */
  mono?: boolean;
  "aria-describedby"?: string;
}

/**
 * Free-text chips: Enter or comma adds, pasting "a, b, c" adds several, Backspace on an empty
 * box removes the last chip.
 */
export function ChipInput({
  id,
  value,
  onChange,
  onBlur,
  rules,
  placeholder,
  invalidHint,
  formatChip = (v) => v,
  mono = false,
  ...aria
}: ChipInputProps) {
  const [draft, setDraft] = useState("");
  const [rejected, setRejected] = useState<string[]>([]);
  const separators = chipSeparators(rules);

  const commit = (raw: string) => {
    const result = addChips(value, raw, rules);
    if (result.values.length !== value.length) onChange(result.values);
    setRejected(result.rejected);
    setDraft("");
  };

  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 && (
        <ul
          className="flex flex-wrap gap-1.5 pointer-coarse:gap-x-2 pointer-coarse:gap-y-3"
          aria-label="Current values"
        >
          {value.map((chip) => (
            <li key={chip}>
              <Badge
                variant="secondary"
                className={cn(
                  "h-6 gap-1 overflow-visible pr-1 pointer-coarse:h-8 pointer-coarse:pr-0 pointer-coarse:text-sm",
                  // long patterns wrap inside the chip instead of overflowing a phone screen
                  mono &&
                    "h-auto min-h-6 max-w-full shrink whitespace-normal pointer-coarse:h-auto pointer-coarse:min-h-8",
                )}
              >
                {mono ? (
                  <span className="font-mono break-all">{formatChip(chip)}</span>
                ) : (
                  formatChip(chip)
                )}
                <button
                  type="button"
                  // the badge clips by default; visible overflow lets the invisible hit area reach 44 px on touch
                  className="relative grid place-items-center rounded-full p-0.5 after:absolute after:-inset-1.5 hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-8"
                  aria-label={`Remove ${formatChip(chip)}`}
                  onClick={() => onChange(value.filter((v) => v !== chip))}
                >
                  <XIcon className="size-3" aria-hidden />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
      <Input
        id={id}
        className={mono ? "font-mono" : undefined}
        spellCheck={mono ? false : undefined}
        value={draft}
        placeholder={placeholder}
        autoComplete="off"
        enterKeyHint="done"
        aria-invalid={rejected.length > 0}
        {...aria}
        onChange={(e) => {
          const next = e.target.value;
          if (separators.test(next)) commit(next);
          else setDraft(next);
        }}
        onPaste={(e) => {
          // a one-line input drops pasted newlines; keep them as separators
          const text = e.clipboardData.getData("text");
          if (!text.includes("\n")) return;
          e.preventDefault();
          commit(draft + text);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (draft.trim()) commit(draft);
          } else if (e.key === "Backspace" && draft === "" && value.length > 0) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => {
          if (draft.trim()) commit(draft);
          onBlur?.();
        }}
      />
      {rejected.length > 0 && rules.explain && (
        <ul className="flex flex-col gap-1 text-sm text-destructive" role="alert">
          {rejected.map((r) => (
            <li key={r} className="break-words">
              Ignored "{r}": {rules.explain?.(r) ?? invalidHint ?? "not accepted"}.
            </li>
          ))}
        </ul>
      )}
      {rejected.length > 0 && !rules.explain && (
        <p className="text-sm text-destructive" role="alert">
          Ignored {rejected.map((r) => `"${r}"`).join(", ")}
          {invalidHint ? `: ${invalidHint}` : "."}
        </p>
      )}
    </div>
  );
}
