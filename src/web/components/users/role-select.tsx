import { USER_ROLES, type UserRole } from "@shared/api.ts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ROLE_LABELS } from "@/lib/me";

export const ROLE_HELP: Record<UserRole, string> = {
  user: "Manages their own addons, templates and debrid accounts.",
  admin: "Sees and manages everyone's, plus people, sources and the instance.",
};

const ITEMS = USER_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }));

interface RoleSelectProps {
  id: string;
  value: UserRole;
  onChange: (role: UserRole) => void;
  disabled?: boolean;
  "aria-describedby"?: string;
}

export function RoleSelect({ id, value, onChange, disabled, ...aria }: RoleSelectProps) {
  return (
    <Select
      items={ITEMS}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        const item = ITEMS.find((i) => i.value === next);
        if (item) onChange(item.value);
      }}
    >
      <SelectTrigger id={id} className="w-full" {...aria}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {ITEMS.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
