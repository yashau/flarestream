import { updateAddonSchema, type Addon } from "@shared/api.ts";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleAlertIcon } from "lucide-react";
import { useId } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { PickerAccount } from "@/lib/accounts";
import { NO_USABLE_ACCOUNT, ADDON_LABELS } from "@/lib/addon-labels";
import { queryKeys, useUpdateAddon } from "@/lib/api";
import { errorMessage, isAccountFull } from "@/lib/api-client";
import { useAppForm, visibleErrors } from "@/lib/form";
import { AccountPicker } from "../addons/account-picker.tsx";
import { SwitchRow } from "../switch-row.tsx";

const settingsSchema = updateAddonSchema
  .required()
  .pick({ recipient: true, name: true, note: true, debridAccountId: true, enabled: true });

const TEXT_FIELDS = [
  { name: "recipient", label: ADDON_LABELS.recipient, description: ADDON_LABELS.recipientHelp },
  { name: "name", label: "Addon name", description: "Shown in their Stremio / Nuvio addon list." },
] as const;

export function SettingsForm({ addon, accounts }: { addon: Addon; accounts: PickerAccount[] }) {
  const id = useId();
  const qc = useQueryClient();
  // errors are shown inline below (a 409 means the chosen account filled up meanwhile)
  const update = useUpdateAddon(addon.id, "Settings saved", false);
  const form = useAppForm({
    defaultValues: {
      recipient: addon.recipient,
      name: addon.name,
      note: addon.note,
      debridAccountId: addon.debridAccountId,
      enabled: addon.enabled,
    },
    validators: { onChange: settingsSchema },
    onSubmit: async ({ value }) => {
      const saved = await update.mutateAsync(value).catch((e: unknown) => {
        // refresh usage so the select disables the account that filled up
        if (isAccountFull(e)) void qc.invalidateQueries({ queryKey: queryKeys.accounts });
        throw e;
      });
      form.reset({
        recipient: saved.recipient,
        name: saved.name,
        note: saved.note,
        debridAccountId: saved.debridAccountId,
        enabled: saved.enabled,
      });
    },
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit().catch(() => undefined);
      }}
    >
      <FieldGroup>
        {TEXT_FIELDS.map((tf) => (
          <form.Field key={tf.name} name={tf.name}>
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              return (
                <Field data-invalid={errors.length > 0}>
                  <FieldLabel htmlFor={`${id}-${tf.name}`}>{tf.label}</FieldLabel>
                  <Input
                    id={`${id}-${tf.name}`}
                    autoComplete="off"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={errors.length > 0}
                  />
                  <FieldDescription>{tf.description}</FieldDescription>
                  <FieldError errors={errors} />
                </Field>
              );
            }}
          </form.Field>
        ))}

        <form.Field name="note">
          {(field) => {
            const errors = visibleErrors(field.state.meta);
            return (
              <Field data-invalid={errors.length > 0}>
                <FieldLabel htmlFor={`${id}-note`}>Note</FieldLabel>
                <Textarea
                  id={`${id}-note`}
                  rows={3}
                  placeholder="Private note, e.g. which TV they use"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  aria-invalid={errors.length > 0}
                />
                <FieldError errors={errors} />
              </Field>
            );
          }}
        </form.Field>

        <form.Field name="debridAccountId">
          {(field) => (
            <Field>
              <FieldTitle id={`${id}-account-label`}>Debrid account</FieldTitle>
              {addon.accountUsable === false && (
                <Alert variant="destructive">
                  <CircleAlertIcon aria-hidden />
                  <AlertTitle>{NO_USABLE_ACCOUNT}</AlertTitle>
                  <AlertDescription>
                    This addon's person may no longer use its account (no longer shared with them,
                    or they are disabled), so it returns no streams. Pick another account.
                  </AlertDescription>
                </Alert>
              )}
              <AccountPicker
                aria-labelledby={`${id}-account-label`}
                id={`${id}-account`}
                accounts={accounts}
                currentAccountId={addon.debridAccountId}
                value={field.state.value}
                onChange={field.handleChange}
                onBlur={field.handleBlur}
                aria-describedby={`${id}-account-desc`}
              />
              <FieldDescription id={`${id}-account-desc`} className="text-pretty!">
                Full accounts can't take another person. Raise a TorBox account's limit on the{" "}
                <Link to="/accounts">Debrid accounts</Link> page.
              </FieldDescription>
            </Field>
          )}
        </form.Field>

        <form.Field name="enabled">
          {(field) => (
            <SwitchRow
              id={`${id}-enabled`}
              title="Enabled"
              description="When disabled, the addon stays installed but returns no streams."
              checked={field.state.value}
              onCheckedChange={(checked) => field.handleChange(checked)}
            />
          )}
        </form.Field>

        {update.isError && (
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden />
            <AlertTitle>
              {isAccountFull(update.error) ? "That account is full" : "Couldn't save settings"}
            </AlertTitle>
            <AlertDescription>{errorMessage(update.error)}</AlertDescription>
          </Alert>
        )}

        <form.Subscribe selector={(s) => ({ isDirty: s.isDirty, isSubmitting: s.isSubmitting })}>
          {({ isDirty, isSubmitting }) => (
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!isDirty || isSubmitting}
                onClick={() => form.reset()}
              >
                Reset
              </Button>
              <Button type="submit" disabled={!isDirty || isSubmitting}>
                {isSubmitting && <Spinner data-icon="inline-start" />}
                Save settings
              </Button>
            </div>
          )}
        </form.Subscribe>
      </FieldGroup>
    </form>
  );
}
