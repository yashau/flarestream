import { DEFAULT_DEBRID_PROVIDER, type Addon, type Template } from "@shared/api.ts";
import { useQueryClient } from "@tanstack/react-query";
import { CircleAlertIcon } from "lucide-react";
import { useId } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { DIALOG_FORM, DialogBody } from "@/components/dialog-body";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  firstAvailablePicker,
  toCreateAddonInput,
  type NewAddonFormValues,
  type PickerAccount,
} from "@/lib/accounts";
import { ADDON_LABELS } from "@/lib/addon-labels";
import { queryKeys, useCreateAddon } from "@/lib/api";
import { errorMessage, isAccountFull } from "@/lib/api-client";
import { useAppForm, visibleErrors } from "@/lib/form";
import { newAddonFormSchema } from "@/lib/new-addon-schema";
import { AccountChoiceFields } from "./account-choice-fields.tsx";
import { TemplatePicker } from "./template-picker.tsx";

interface NewAddonFormProps {
  /** what the addon's owner may use */
  accounts: PickerAccount[];
  templates: Template[];
  /** admins creating for someone else */
  ownerUserId?: string | undefined;
  onCreated: (addon: Addon) => void;
  onCancel: () => void;
}

const TEXT_FIELDS = [
  {
    name: "recipient",
    label: ADDON_LABELS.recipient,
    placeholder: "e.g. Living-room TV",
    description: ADDON_LABELS.recipientHelp,
    autoFocus: true,
  },
  {
    name: "name",
    label: "Addon name",
    placeholder: undefined,
    description: "Shown in their Stremio / Nuvio addon list.",
    autoFocus: false,
  },
] as const;

/** Name, display name, account (shared or their own key), template. */
export function NewAddonForm({
  accounts,
  templates,
  ownerUserId,
  onCreated,
  onCancel,
}: NewAddonFormProps) {
  const id = useId();
  const qc = useQueryClient();
  const create = useCreateAddon();
  const available = firstAvailablePicker(accounts);
  const defaultValues: NewAddonFormValues = {
    recipient: "",
    name: "FlareStream",
    templateId: templates[0]?.id ?? null,
    // no account with room (or none at all): start on "their own key"
    accountMode: available ? "existing" : "new",
    debridAccountId: available?.id ?? "",
    newProvider: DEFAULT_DEBRID_PROVIDER,
    newApiKey: "",
    newAccountName: "",
  };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: newAddonFormSchema },
    onSubmit: async ({ value }) => {
      const input = toCreateAddonInput(value, ownerUserId);
      const addon = await create.mutateAsync(input).catch((e: unknown) => {
        // refresh usage so the select disables the account that filled up
        if (isAccountFull(e)) void qc.invalidateQueries({ queryKey: queryKeys.accounts });
        throw e;
      });
      onCreated(addon);
    },
  });

  return (
    <form
      className={DIALOG_FORM}
      noValidate
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit().catch(() => undefined);
      }}
    >
      <DialogBody>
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
                      autoFocus={tf.autoFocus}
                      autoComplete="off"
                      placeholder={tf.placeholder}
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      aria-invalid={errors.length > 0}
                    />
                    {tf.description && <FieldDescription>{tf.description}</FieldDescription>}
                    <FieldError errors={errors} />
                  </Field>
                );
              }}
            </form.Field>
          ))}

          <form.Subscribe selector={(s) => s.values.recipient}>
            {(recipient) => (
              <AccountChoiceFields
                form={form}
                fields={{
                  accountMode: "accountMode",
                  debridAccountId: "debridAccountId",
                  newProvider: "newProvider",
                  newApiKey: "newApiKey",
                  newAccountName: "newAccountName",
                }}
                accounts={accounts}
                recipient={recipient}
              />
            )}
          </form.Subscribe>

          {templates.length > 0 && (
            <form.Field name="templateId">
              {(field) => (
                <FieldSet>
                  <FieldLegend variant="label" id={`${id}-template`}>
                    Filters
                  </FieldLegend>
                  <FieldDescription>
                    Start from a template; you can fine-tune this person's filters afterwards.
                  </FieldDescription>
                  <div className="scroll-gutter rounded-lg sm:max-h-72 sm:overflow-y-auto">
                    <TemplatePicker
                      templates={templates}
                      value={field.state.value}
                      onChange={field.handleChange}
                      aria-labelledby={`${id}-template`}
                    />
                  </div>
                </FieldSet>
              )}
            </form.Field>
          )}

          {create.isError && (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden />
              <AlertTitle>Couldn't create the addon</AlertTitle>
              <AlertDescription>{errorMessage(create.error)}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Spinner data-icon="inline-start" />}
              Create addon
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}
