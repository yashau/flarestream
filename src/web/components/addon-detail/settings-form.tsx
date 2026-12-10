import { updateAddonSchema, type Addon, type DebridAccount } from "@shared/api.ts";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useUpdateAddon } from "@/lib/api";
import { useAppForm, visibleErrors } from "@/lib/form";
import { AccountSelect } from "../addons/account-select.tsx";

const settingsSchema = updateAddonSchema
  .required()
  .pick({ recipient: true, name: true, note: true, debridAccountId: true, enabled: true });

const TEXT_FIELDS = [
  {
    name: "recipient",
    label: "Recipient",
    description: "Who this addon is for. Only you see this.",
  },
  { name: "name", label: "Addon name", description: "Shown in their Stremio / Nuvio addon list." },
] as const;

export function SettingsForm({ addon, accounts }: { addon: Addon; accounts: DebridAccount[] }) {
  const id = useId();
  const update = useUpdateAddon(addon.id, "Settings saved");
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
      const saved = await update.mutateAsync(value);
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
              <FieldLabel htmlFor={`${id}-account`}>Debrid account</FieldLabel>
              <AccountSelect
                id={`${id}-account`}
                accounts={accounts}
                value={field.state.value}
                onChange={field.handleChange}
                onBlur={field.handleBlur}
              />
            </Field>
          )}
        </form.Field>

        <form.Field name="enabled">
          {(field) => (
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={`${id}-enabled`}>Enabled</FieldLabel>
                <FieldDescription>
                  When disabled, the addon stays installed but returns no streams.
                </FieldDescription>
              </FieldContent>
              <Switch
                id={`${id}-enabled`}
                checked={field.state.value}
                onCheckedChange={(checked) => field.handleChange(checked)}
              />
            </Field>
          )}
        </form.Field>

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
