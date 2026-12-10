import type { Addon } from "@shared/api.ts";
import { filterProfileSchema } from "@shared/filters.ts";
import { BookmarkPlusIcon, LayersIcon } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { useUpdateAddon } from "@/lib/api";
import { useAppForm } from "@/lib/form";
import { FilterFormBar } from "../filter-form-bar.tsx";
import { FilterEditor } from "../filters/filter-editor.tsx";
import { ApplyTemplateDialog } from "./apply-template-dialog.tsx";
import { SaveAsTemplateDialog } from "./save-as-template-dialog.tsx";

const addonFiltersSchema = z.object({
  filters: filterProfileSchema,
  templateId: z.string().min(1).nullable(),
});

export function FiltersTab({ addon }: { addon: Addon }) {
  const update = useUpdateAddon(addon.id, "Filters saved");
  const [applyOpen, setApplyOpen] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);

  const form = useAppForm({
    defaultValues: { filters: addon.filters, templateId: addon.templateId },
    validators: { onChange: addonFiltersSchema },
    onSubmit: async ({ value }) => {
      const saved = await update.mutateAsync(value);
      form.reset({ filters: saved.filters, templateId: saved.templateId });
    },
  });

  return (
    <>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit().catch(() => undefined);
        }}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-auto text-sm text-muted-foreground">
            What {addon.recipient} sees. Save, then check the result in the Preview tab.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => setApplyOpen(true)}>
            <LayersIcon data-icon="inline-start" aria-hidden />
            Apply template…
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setSaveAsOpen(true)}>
            <BookmarkPlusIcon data-icon="inline-start" aria-hidden />
            Save as template…
          </Button>
        </div>

        <FilterEditor form={form} fields="filters" addonId={addon.id} />

        <form.Subscribe
          selector={(s) => ({
            isDirty: s.isDirty,
            isSubmitting: s.isSubmitting,
            canSubmit: s.canSubmit,
          })}
        >
          {({ isDirty, isSubmitting, canSubmit }) => (
            <FilterFormBar
              isDirty={isDirty}
              isSubmitting={isSubmitting}
              canSubmit={canSubmit}
              onReset={() => form.reset()}
            />
          )}
        </form.Subscribe>
      </form>

      {/* Dialogs live outside the <form>: React submit events bubble through portals. */}
      <form.Subscribe selector={(s) => s.values.filters}>
        {(filters) => (
          <SaveAsTemplateDialog
            open={saveAsOpen}
            onOpenChange={setSaveAsOpen}
            filters={filters}
            defaultName={`${addon.recipient}'s filters`}
          />
        )}
      </form.Subscribe>
      <ApplyTemplateDialog
        open={applyOpen}
        onOpenChange={setApplyOpen}
        onApply={(template) => {
          form.setFieldValue("filters", template.filters);
          form.setFieldValue("templateId", template.id);
        }}
      />
    </>
  );
}
