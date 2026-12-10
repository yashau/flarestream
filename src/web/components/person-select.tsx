import { useQuery } from "@tanstack/react-query";
import { UsersIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from "@/components/ui/combobox";
import {
  matchesPerson,
  pickedPersonId,
  personPickerOptions,
  type PersonOption,
} from "@/lib/person-picker";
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

/** Pick a person, searchable by nickname or email (admins only: reads GET /api/users). */
export function PersonSelect({
  id,
  value,
  onChange,
  allowEveryone = false,
  className,
  ...aria
}: PersonSelectProps) {
  const users = useQuery(usersQuery);
  const items = personPickerOptions(users.data ?? [], { allowEveryone, value });
  const selected = items.find((i) => i.value === value) ?? null;
  return (
    <Combobox<PersonOption>
      items={items}
      value={selected}
      onValueChange={(next) => {
        const userId = pickedPersonId(next);
        if (userId !== null) onChange(userId);
      }}
      filter={matchesPerson}
      itemToStringLabel={(i) => i.label}
      isItemEqualToValue={(a, b) => a.value === b.value}
      autoHighlight
    >
      <ComboboxTrigger
        id={id}
        {...aria}
        render={
          <Button
            variant="outline"
            className={cn("w-full justify-start font-normal sm:w-56", className)}
          />
        }
      >
        <UsersIcon aria-hidden className="text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-left">
          <ComboboxValue />
        </span>
      </ComboboxTrigger>
      <ComboboxContent className="min-w-(--anchor-width)">
        <ComboboxInput
          showTrigger={false}
          placeholder="Search people…"
          aria-label="Search people"
        />
        <ComboboxEmpty>No one found.</ComboboxEmpty>
        <ComboboxList>
          {(item: PersonOption) => (
            <ComboboxItem key={item.value} value={item}>
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{item.label}</span>
                {item.detail && (
                  <span className="truncate text-xs text-muted-foreground">{item.detail}</span>
                )}
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
