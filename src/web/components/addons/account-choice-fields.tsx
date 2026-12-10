import { DEBRID_PROVIDERS, type DebridProviderId } from "@shared/api.ts";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  defaultAccountName,
  firstAvailablePicker,
  type AccountMode,
  type PickerAccount,
} from "@/lib/accounts";
import { visibleErrors, withFieldGroup } from "@/lib/form";
import { PROVIDER_LABELS } from "@/lib/providers";
import { SecretInput } from "../secret-input.tsx";
import { AccountPicker } from "./account-picker.tsx";

const KEY_HELP: Record<DebridProviderId, string> = {
  torbox: "TorBox: Settings → API key.",
  realdebrid:
    "Real-Debrid: real-debrid.com/apitoken. Real-Debrid streams to one person at a time, so each person needs their own key.",
};

interface AccountChoiceProps {
  accounts: PickerAccount[];
  recipient: string;
}

/** "Shared account" (existing, with capacity) or "Their own key" (creates a dedicated account). */
export const AccountChoiceFields = withFieldGroup({
  defaultValues: {
    accountMode: "existing" as AccountMode,
    debridAccountId: "",
    newProvider: "torbox" as DebridProviderId,
    newApiKey: "",
    newAccountName: "",
  },
  props: { accounts: [], recipient: "" } as AccountChoiceProps,
  render: function AccountChoiceFields({ group, accounts, recipient }) {
    const id = useId();
    const noneAvailable = firstAvailablePicker(accounts) === null;
    return (
      <FieldSet>
        <FieldLegend variant="label" id={`${id}-mode`}>
          Debrid account
        </FieldLegend>
        <group.Field name="accountMode">
          {(field) => (
            <ToggleGroup
              variant="outline"
              spacing={0}
              className="w-full"
              value={[field.state.value]}
              onValueChange={(next: string[]) => {
                if (next[0] === "existing" || next[0] === "new") field.handleChange(next[0]);
              }}
              aria-labelledby={`${id}-mode`}
            >
              <ToggleGroupItem value="existing" className="flex-1" disabled={accounts.length === 0}>
                Shared account
              </ToggleGroupItem>
              <ToggleGroupItem value="new" className="flex-1">
                Their own key
              </ToggleGroupItem>
            </ToggleGroup>
          )}
        </group.Field>

        <group.Subscribe selector={(s) => s.values.accountMode}>
          {(mode) =>
            mode === "existing" ? (
              <group.Field name="debridAccountId">
                {(field) => {
                  const errors = visibleErrors(field.state.meta);
                  return (
                    <Field data-invalid={errors.length > 0}>
                      <span id={`${id}-account-label`} className="sr-only">
                        Shared account
                      </span>
                      <AccountPicker
                        aria-labelledby={`${id}-account-label`}
                        id={`${id}-account`}
                        accounts={accounts}
                        value={field.state.value}
                        onChange={field.handleChange}
                        onBlur={field.handleBlur}
                        invalid={errors.length > 0}
                        aria-describedby={`${id}-account-desc`}
                      />
                      <FieldDescription id={`${id}-account-desc`} className="text-pretty!">
                        {noneAvailable
                          ? "Every account is full. Use their own key, or raise a TorBox account's limit on the "
                          : "Full accounts can't take more people. Raise a TorBox account's limit on the "}
                        <Link to="/accounts">Debrid accounts</Link> page.
                      </FieldDescription>
                      <FieldError errors={errors} />
                    </Field>
                  );
                }}
              </group.Field>
            ) : (
              <>
                <group.Field name="newProvider">
                  {(field) => (
                    <Field>
                      <FieldLabel id={`${id}-provider`}>Service</FieldLabel>
                      <ToggleGroup
                        variant="outline"
                        spacing={0}
                        value={[field.state.value]}
                        onValueChange={(next: string[]) => {
                          const p = DEBRID_PROVIDERS.find((x) => x === next[0]);
                          if (p) field.handleChange(p);
                        }}
                        aria-labelledby={`${id}-provider`}
                      >
                        {DEBRID_PROVIDERS.map((p) => (
                          <ToggleGroupItem key={p} value={p}>
                            {PROVIDER_LABELS[p]}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    </Field>
                  )}
                </group.Field>
                <group.Subscribe selector={(s) => s.values.newProvider}>
                  {(provider) => (
                    <>
                      <group.Field name="newApiKey">
                        {(field) => {
                          const errors = visibleErrors(field.state.meta);
                          return (
                            <Field data-invalid={errors.length > 0}>
                              <FieldLabel htmlFor={`${id}-key`}>Their API key</FieldLabel>
                              <SecretInput
                                id={`${id}-key`}
                                value={field.state.value}
                                onChange={field.handleChange}
                                onBlur={field.handleBlur}
                                invalid={errors.length > 0}
                              />
                              <FieldDescription>
                                {KEY_HELP[provider]} Stored encrypted as a separate account.
                              </FieldDescription>
                              <FieldError errors={errors} />
                            </Field>
                          );
                        }}
                      </group.Field>
                      <group.Field name="newAccountName">
                        {(field) => {
                          const errors = visibleErrors(field.state.meta);
                          return (
                            <Field data-invalid={errors.length > 0}>
                              <FieldLabel htmlFor={`${id}-acc-name`}>
                                Account name{" "}
                                <span className="text-muted-foreground">(optional)</span>
                              </FieldLabel>
                              <Input
                                id={`${id}-acc-name`}
                                autoComplete="off"
                                placeholder={defaultAccountName(recipient, provider)}
                                value={field.state.value}
                                onChange={(e) => field.handleChange(e.target.value)}
                                onBlur={field.handleBlur}
                                aria-invalid={errors.length > 0}
                              />
                              <FieldError errors={errors} />
                            </Field>
                          );
                        }}
                      </group.Field>
                    </>
                  )}
                </group.Subscribe>
              </>
            )
          }
        </group.Subscribe>
      </FieldSet>
    );
  },
});
