import { templateInputSchema, type TemplateInput } from "@shared/api.ts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { useSaveTemplate } from "@/lib/api";
import { useAppForm } from "@/lib/form";
import { FilterFormBar } from "../filter-form-bar.tsx";
import { FilterEditor } from "../filters/filter-editor.tsx";
import { TemplateMetaFields } from "./template-meta-fields.tsx";

interface TemplateFormProps {
  /** null = create */
  templateId: string | null;
  initial: TemplateInput;
  onSaved: (id: string) => void;
}

/** Create or edit a custom template: name, description and the full filter editor. */
export function TemplateForm({ templateId, initial, onSaved }: TemplateFormProps) {
  const save = useSaveTemplate(templateId);
  const form = useAppForm({
    defaultValues: initial,
    validators: { onChange: templateInputSchema },
    onSubmit: async ({ value }) => {
      const saved = await save.mutateAsync(value);
      form.reset({ name: saved.name, description: saved.description, filters: saved.filters });
      onSaved(saved.id);
    },
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit().catch(() => undefined);
      }}
      className="flex flex-col gap-4"
    >
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <TemplateMetaFields form={form} fields={{ name: "name", description: "description" }} />
          </FieldGroup>
        </CardContent>
      </Card>
      <FilterEditor form={form} fields="filters" />
      <form.Subscribe
        selector={(s) => ({
          isDirty: s.isDirty,
          isSubmitting: s.isSubmitting,
          canSubmit: s.canSubmit,
        })}
      >
        {({ isDirty, isSubmitting, canSubmit }) => (
          <FilterFormBar
            // a new template (possibly a duplicate) is always savable
            isDirty={isDirty || templateId === null}
            isSubmitting={isSubmitting}
            canSubmit={canSubmit}
            onReset={() => form.reset()}
            saveLabel={templateId === null ? "Create template" : "Save"}
          />
        )}
      </form.Subscribe>
    </form>
  );
}
