import { templateInputSchema } from "@shared/api.ts";
import type { FilterProfile } from "@shared/filters.ts";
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
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { useSaveTemplate } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAppForm } from "@/lib/form";
import { TemplateMetaFields } from "../templates/template-meta-fields.tsx";

interface SaveAsTemplateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filters: FilterProfile;
  defaultName: string;
}

function SaveAsTemplateForm({
  filters,
  defaultName,
  onDone,
}: {
  filters: FilterProfile;
  defaultName: string;
  onDone: () => void;
}) {
  const save = useSaveTemplate(null);
  const form = useAppForm({
    defaultValues: { name: defaultName, description: "", filters },
    validators: { onChange: templateInputSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value);
      onDone();
    },
  });
  return (
    <form
      className={DIALOG_FORM}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit().catch(() => undefined);
      }}
    >
      <DialogBody>
        <FieldGroup>
          <TemplateMetaFields form={form} fields={{ name: "name", description: "description" }} />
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
              Save template
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}

/** Saves the editor's current (possibly unsaved) filters as a new custom template. */
export function SaveAsTemplateDialog({
  open,
  onOpenChange,
  filters,
  defaultName,
}: SaveAsTemplateDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SCROLLING_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader>
          <DialogTitle>Save as template</DialogTitle>
          <DialogDescription>
            Reuse these filters for other people. Changing the template later doesn't affect addons
            already created from it.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <SaveAsTemplateForm
            filters={filters}
            defaultName={defaultName}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
