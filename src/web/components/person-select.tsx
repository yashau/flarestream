import { useQuery } from "@tanstack/react-query";
import { UsersIcon } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { personOptions } from "@/lib/users";
import { usersQuery } from "@/lib/users-api";
import { cn } from "@/lib/utils";

interface PersonSelectProps {
  id?: string;
  /** a user id; "" = everyone (only with `allowEveryone`) */
  value: string;
  onChange: (userId: string) => void;
  /** a filter: offers "Everyone" (value "") first */
  allowEveryone?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}

/** Pick a person (admins only: reads GET /api/users). */
export function PersonSelect({
  id,
  value,
  onChange,
  allowEveryone = false,
  className,
  ...aria
}: PersonSelectProps) {
  const users = useQuery(usersQuery);
  const all = personOptions(users.data ?? []);
  const items = allowEveryone ? all : all.slice(1);
  // before the list loads, keep the current value visible
  if (!items.some((i) => i.value === value)) items.push({ value, label: "…" });
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => {
        const item = items.find((i) => i.value === next);
        if (item) onChange(item.value);
      }}
    >
      <SelectTrigger id={id} className={cn("w-full sm:w-56", className)} {...aria}>
        <UsersIcon aria-hidden className="text-muted-foreground" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
