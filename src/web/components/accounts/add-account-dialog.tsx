import { createAccountSchema, DEBRID_PROVIDERS, type DebridProviderId } from "@shared/api.ts";
import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useId, useState } from "react";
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { useCreateAccount } from "@/lib/api";
import { useAppForm, visibleErrors } from "@/lib/form";
import { PROVIDER_LABELS } from "@/lib/providers";
import { ChoiceCards } from "../filters/choice-cards.tsx";

const PROVIDER_INFO: Record<DebridProviderId, { title: string; description: string }> = {
  torbox: {
    title: PROVIDER_LABELS.torbox,
    description:
      "Reports which results are cached. One account can be shared with up to 10 people.",
  },
  realdebrid: {
    title: PROVIDER_LABELS.realdebrid,
    description: "Can't report cache status, so results show as unknown until played.",
  },
};

const KEY_HELP: Record<DebridProviderId, string> = {
  torbox: "TorBox: Settings → API key.",
  realdebrid: "Real-Debrid: real-debrid.com/apitoken.",
};

function AddAccountForm({ onDone }: { onDone: () => void }) {
  const id = useId();
  const [showKey, setShowKey] = useState(false);
  const create = useCreateAccount();
  const form = useAppForm({
    defaultValues: { name: "", provider: "torbox" as DebridProviderId, apiKey: "" },
    validators: { onChange: createAccountSchema },
    onSubmit: async ({ value }) => {
      await create.mutateAsync(value);
      onDone();
    },
  });

  return (
    <form
      noValidate
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit().catch(() => undefined);
      }}
    >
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
                <InputGroup>
                  <InputGroupInput
                    id={`${id}-key`}
                    type={showKey ? "text" : "password"}
                    autoComplete="new-password"
                    spellCheck={false}
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={errors.length > 0}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      size="icon-xs"
                      aria-label={showKey ? "Hide API key" : "Show API key"}
                      onClick={() => setShowKey((v) => !v)}
                    >
                      {showKey ? <EyeOffIcon aria-hidden /> : <EyeIcon aria-hidden />}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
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
      </FieldGroup>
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add debrid account</DialogTitle>
          <DialogDescription>Addons stream through this account.</DialogDescription>
        </DialogHeader>
        {open && <AddAccountForm onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
