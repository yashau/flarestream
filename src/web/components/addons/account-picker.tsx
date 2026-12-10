import { Badge } from "@/components/ui/badge";
import { Field, FieldContent, FieldLabel, FieldTitle } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { pickerChoice, type PickerAccount } from "@/lib/accounts";

interface AccountPickerProps {
  id: string;
  /** the accounts the addon's owner may use (their own and those shared with them) */
  accounts: PickerAccount[];
  value: string;
  onChange: (id: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  /** The addon's current account stays selectable even when full. */
  currentAccountId?: string;
  "aria-labelledby": string;
  "aria-describedby"?: string;
}

/**
 * Debrid account picker as radio cards: names wrap, provider and usage always show, full
 * accounts are disabled. A handful of accounts at most, so a list beats a dropdown on phones.
 */
export function AccountPicker({
  id,
  accounts,
  value,
  onChange,
  onBlur,
  invalid,
  currentAccountId,
  ...aria
}: AccountPickerProps) {
  return (
    <RadioGroup
      id={id}
      value={value === "" ? null : value}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next);
      }}
      onBlur={onBlur}
      aria-invalid={invalid}
      {...aria}
    >
      {accounts.map((account) => {
        const choice = pickerChoice(account, currentAccountId);
        const itemId = `${id}-${account.id}`;
        return (
          <FieldLabel key={account.id} htmlFor={itemId}>
            <Field orientation="horizontal" data-disabled={choice.disabled}>
              <FieldContent className="min-w-0">
                <FieldTitle className="w-full break-words">{choice.title}</FieldTitle>
                <span className="flex flex-wrap gap-1.5">
                  {choice.provider && <Badge variant="outline">{choice.provider}</Badge>}
                  {choice.shared && <Badge variant="outline">Shared by an admin</Badge>}
                  <Badge variant={choice.disabled ? "outline" : "secondary"}>{choice.usage}</Badge>
                </span>
              </FieldContent>
              {/* radio on the right, like the template list in the same dialog */}
              <RadioGroupItem
                id={itemId}
                value={account.id}
                disabled={choice.disabled}
                aria-invalid={invalid}
              />
            </Field>
          </FieldLabel>
        );
      })}
    </RadioGroup>
  );
}
