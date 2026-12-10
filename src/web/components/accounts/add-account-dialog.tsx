import { DEBRID_PROVIDERS, type DebridProviderId } from "@shared/api.ts";
import { CircleAlertIcon } from "lucide-react";
import { useId } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { DIALOG_FORM, DialogBody, SCROLLING_DIALOG_CONTENT } from "@/components/dialog-body";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { addAccountFormSchema } from "@/lib/account-form-schema";
import { cn } from "@/lib/utils";
import { toCreateAccountInput, type AccountFormValues } from "@/lib/accounts";
import { useCreateAccount } from "@/lib/api";
import { errorMessage } from "@/lib/api-client";
import { useAppForm, visibleErrors } from "@/lib/form";
import { PROVIDER_LABELS } from "@/lib/providers";
import { ChoiceCards } from "../filters/choice-cards.tsx";
import { SecretInput } from "../secret-input.tsx";
import { MaxAddonsField } from "./max-addons-field.tsx";

const PROVIDER_INFO: Record<DebridProviderId, { title: string; description: string }> = {
  torbox: {
    title: PROVIDER_LABELS.torbox,
    description: "Reports which results are cached. You choose how many people can share it.",
  },
  realdebrid: {
    title: PROVIDER_LABELS.realdebrid,
    description:
      "One person per key: Real-Debrid streams to one place at a time. Cache status shows as unknown.",
  },
};

const KEY_HELP: Record<DebridProviderId, string> = {
  torbox: "TorBox: Settings → API key.",
  realdebrid: "Real-Debrid: real-debrid.com/apitoken.",
};

function AddAccountForm({ onDone }: { onDone: () => void }) {
  const id = useId();
  const create = useCreateAccount();
  const defaultValues: AccountFormValues = {
    name: "",
    provider: "torbox",
    apiKey: "",
    maxAddons: 1,
  };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: addAccountFormSchema },
    onSubmit: async ({ value }) => {
      await create.mutateAsync(toCreateAccountInput(value));
      onDone();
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
          <form.Field name="name">
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              return (
                <Field data-invalid={errors.length > 0}>
                  <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
                  <Input
                    id={`${id}-name`}
                    autoFocus
                    autoComplete="off"
                    placeholder="e.g. My TorBox"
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
          <form.Field name="provider">
            {(field) => (
              <FieldSet>
                <FieldLegend variant="label" id={`${id}-provider`}>
                  Service
                </FieldLegend>
                <ChoiceCards
                  options={DEBRID_PROVIDERS}
                  info={PROVIDER_INFO}
                  value={field.state.value}
                  onChange={field.handleChange}
                  columns={2}
                  aria-labelledby={`${id}-provider`}
                />
              </FieldSet>
            )}
          </form.Field>
          <form.Field name="apiKey">
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              return (
                <Field data-invalid={errors.length > 0}>
                  <FieldLabel htmlFor={`${id}-key`}>API key</FieldLabel>
                  <SecretInput
                    id={`${id}-key`}
                    value={field.state.value}
                    onChange={field.handleChange}
                    onBlur={field.handleBlur}
                    invalid={errors.length > 0}
                  />
                  <form.Subscribe selector={(s) => s.values.provider}>
                    {(provider) => (
                      <FieldDescription>
                        {KEY_HELP[provider]} Stored encrypted; only the last 4 characters are shown
                        afterwards.
                      </FieldDescription>
                    )}
                  </form.Subscribe>
                  <FieldError errors={errors} />
                </Field>
              );
            }}
          </form.Field>
          <form.Subscribe selector={(s) => s.values.provider}>
            {(provider) =>
              provider === "torbox" && (
                <form.Field name="maxAddons">
                  {(field) => (
                    <MaxAddonsField
                      id={`${id}-max`}
                      value={field.state.value}
                      onChange={field.handleChange}
                      onBlur={field.handleBlur}
                      errors={visibleErrors(field.state.meta)}
                    />
                  )}
                </form.Field>
              )
            }
          </form.Subscribe>
          {create.isError && (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden />
              <AlertTitle>Couldn't add the account</AlertTitle>
              <AlertDescription>{errorMessage(create.error)}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Spinner data-icon="inline-start" />}
              Add account
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}

export function AddAccountDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SCROLLING_DIALOG_CONTENT, "sm:max-w-lg")}>
        <DialogHeader>
          <DialogTitle>Add debrid account</DialogTitle>
          <DialogDescription>Addons stream through this account.</DialogDescription>
        </DialogHeader>
        {open && <AddAccountForm onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
