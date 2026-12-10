import type { DebridAccount } from "@shared/api.ts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { canAssign, usageLabel } from "@/lib/accounts";
import { PROVIDER_LABELS } from "@/lib/providers";

interface AccountSelectProps {
  id: string;
  accounts: DebridAccount[];
  value: string;
  onChange: (id: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  /** The addon's current account stays selectable even when full. */
  currentAccountId?: string;
  "aria-describedby"?: string;
}

/** Debrid account picker showing usage; full accounts are disabled. */
export function AccountSelect({
  id,
  accounts,
  value,
  onChange,
  onBlur,
  invalid,
  currentAccountId,
  ...aria
}: AccountSelectProps) {
  const items = accounts.map((a) => ({
    value: a.id,
    label: `${a.name} · ${PROVIDER_LABELS[a.provider]}`,
    usage: usageLabel(a),
    fullLabel: a.provider === "realdebrid" ? "In use" : `Full · ${usageLabel(a)}`,
    disabled: !canAssign(a, currentAccountId),
  }));
  return (
    <Select
      items={items}
      value={value === "" ? null : value}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next);
      }}
      onOpenChange={(open) => {
        if (!open) onBlur?.();
      }}
    >
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid} {...aria}>
        <SelectValue placeholder="Choose an account" />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value} disabled={item.disabled}>
            <span className="flex w-full items-baseline justify-between gap-3">
              <span className="truncate">{item.label}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {item.disabled ? item.fullLabel : item.usage}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
