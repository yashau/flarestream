import {
  createAddonSchema,
  type Addon,
  type CreateAddonInput,
  type DebridAccount,
  type Template,
} from "@shared/api.ts";
import { useId } from "react";
import { Button } from "@/components/ui/button";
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
import { useCreateAddon } from "@/lib/api";
import { useAppForm, visibleErrors } from "@/lib/form";
import { AccountSelect } from "./account-select.tsx";
import { TemplatePicker } from "./template-picker.tsx";

interface NewAddonFormProps {
  accounts: DebridAccount[];
  templates: Template[];
  onCreated: (addon: Addon) => void;
  onCancel: () => void;
}

/** Recipient, display name, account, template. Everything else can be tuned later. */
export function NewAddonForm({ accounts, templates, onCreated, onCancel }: NewAddonFormProps) {
  const id = useId();
  const create = useCreateAddon();
  const form = useAppForm({
    defaultValues: {
      recipient: "",
      name: "FlareStream",
      debridAccountId: accounts[0]?.id ?? "",
      templateId: templates[0]?.id ?? null,
    } as CreateAddonInput,
    validators: { onChange: createAddonSchema },
    onSubmit: async ({ value }) => {
      const addon = await create.mutateAsync(value);
      onCreated(addon);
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
        <form.Field name="recipient">
          {(field) => {
            const errors = visibleErrors(field.state.meta);
            return (
              <Field data-invalid={errors.length > 0}>
                <FieldLabel htmlFor={`${id}-recipient`}>Who is it for?</FieldLabel>
                <Input
                  id={`${id}-recipient`}
                  autoFocus
                  autoComplete="off"
                  placeholder="e.g. Alice"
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

        <form.Field name="name">
          {(field) => {
            const errors = visibleErrors(field.state.meta);
            return (
              <Field data-invalid={errors.length > 0}>
                <FieldLabel htmlFor={`${id}-name`}>Addon name</FieldLabel>
                <Input
                  id={`${id}-name`}
                  autoComplete="off"
                  value={field.state.value ?? ""}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  aria-invalid={errors.length > 0}
                />
                <FieldDescription>Shown in their Stremio / Nuvio addon list.</FieldDescription>
                <FieldError errors={errors} />
              </Field>
            );
          }}
        </form.Field>

        <form.Field name="debridAccountId">
          {(field) => {
            const errors = visibleErrors(field.state.meta);
            return (
              <Field data-invalid={errors.length > 0}>
                <FieldLabel htmlFor={`${id}-account`}>Debrid account</FieldLabel>
                <AccountSelect
                  id={`${id}-account`}
                  accounts={accounts}
                  value={field.state.value}
                  onChange={field.handleChange}
                  onBlur={field.handleBlur}
                  invalid={errors.length > 0}
                />
                <FieldError errors={errors} />
              </Field>
            );
          }}
        </form.Field>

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
                <div className="max-h-72 overflow-y-auto rounded-lg">
                  <TemplatePicker
                    templates={templates}
                    value={field.state.value ?? null}
                    onChange={field.handleChange}
                    aria-labelledby={`${id}-template`}
                  />
                </div>
              </FieldSet>
            )}
          </form.Field>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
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
        </div>
      </FieldGroup>
    </form>
  );
}
