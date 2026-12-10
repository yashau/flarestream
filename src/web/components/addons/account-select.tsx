import type { DebridAccount } from "@shared/api.ts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PROVIDER_LABELS } from "@/lib/providers";

interface AccountSelectProps {
  id: string;
  accounts: DebridAccount[];
  value: string;
  onChange: (id: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
}

export function AccountSelect({
  id,
  accounts,
  value,
  onChange,
  onBlur,
  invalid,
}: AccountSelectProps) {
  const items = accounts.map((a) => ({
    value: a.id,
    label: `${a.name} · ${PROVIDER_LABELS[a.provider]}`,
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
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid}>
        <SelectValue placeholder="Choose an account" />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
