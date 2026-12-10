import type { DebridAccount } from "@shared/api.ts";
import { CircleAlertIcon } from "lucide-react";
import { useId, useState } from "react";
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { editAccountFormSchema } from "@/lib/account-form-schema";
import { cn } from "@/lib/utils";
import { toUpdateAccountInput } from "@/lib/accounts";
import { useUpdateAccount } from "@/lib/api";
import { errorMessage } from "@/lib/api-client";
import { useAppForm, visibleErrors } from "@/lib/form";
import { PROVIDER_LABELS } from "@/lib/providers";
import { SecretInput } from "../secret-input.tsx";
import { MaxAddonsField } from "./max-addons-field.tsx";

function EditAccountForm({ account, onDone }: { account: DebridAccount; onDone: () => void }) {
  const id = useId();
  const update = useUpdateAccount(account.id);
  const form = useAppForm({
    defaultValues: { name: account.name, apiKey: "", maxAddons: account.maxAddons },
    validators: { onChange: editAccountFormSchema(account) },
    onSubmit: async ({ value }) => {
      const patch = toUpdateAccountInput(account, value);
      if (Object.keys(patch).length > 0) await update.mutateAsync(patch);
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
                    autoComplete="off"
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
          <form.Field name="apiKey">
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              return (
                <Field data-invalid={errors.length > 0}>
                  <FieldLabel htmlFor={`${id}-key`}>Replace API key</FieldLabel>
                  <SecretInput
                    id={`${id}-key`}
                    placeholder={`Keep ••••${account.keyHint}`}
                    value={field.state.value}
                    onChange={field.handleChange}
                    onBlur={field.handleBlur}
                    invalid={errors.length > 0}
                  />
                  <FieldDescription>
                    Leave empty to keep the current key. Addons on this account use the new key from
                    now on; their install links don't change.
                  </FieldDescription>
                  <FieldError errors={errors} />
                </Field>
              );
            }}
          </form.Field>
          {account.provider === "torbox" ? (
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
          ) : (
            <p className="text-sm text-muted-foreground">
              Real-Debrid streams to one place at a time, so each key serves one person. Give others
              their own Real-Debrid key, or share a TorBox account.
            </p>
          )}
          {update.isError && (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden />
              <AlertTitle>Couldn't save</AlertTitle>
              <AlertDescription>{errorMessage(update.error)}</AlertDescription>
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
              Save
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}

interface EditAccountDialogProps {
  account: DebridAccount | null;
  onOpenChange: (open: boolean) => void;
}

/** Rename, replace the key, or (TorBox) change how many people can share the account. */
export function EditAccountDialog({ account, onOpenChange }: EditAccountDialogProps) {
  // keep the last account rendered while the close animation runs
  const [shown, setShown] = useState(account);
  if (account !== null && account !== shown) setShown(account);

  return (
    <Dialog open={account !== null} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SCROLLING_DIALOG_CONTENT, "sm:max-w-lg")}>
        <DialogHeader>
          <DialogTitle>Edit {shown?.name}</DialogTitle>
          <DialogDescription>
            {shown ? PROVIDER_LABELS[shown.provider] : null} account
          </DialogDescription>
        </DialogHeader>
        {account && (
          <EditAccountForm key={account.id} account={account} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}
