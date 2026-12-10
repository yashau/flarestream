import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

interface FilterFormBarProps {
  isDirty: boolean;
  isSubmitting: boolean;
  canSubmit: boolean;
  onReset: () => void;
  saveLabel?: string;
}

/** Sticky save bar at the bottom of long filter forms. */
export function FilterFormBar({
  isDirty,
  isSubmitting,
  canSubmit,
  onReset,
  saveLabel = "Save",
}: FilterFormBarProps) {
  return (
    <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-end gap-2 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur supports-[backdrop-filter]:bg-background/70 md:-mx-6 md:px-6">
      <span className="mr-auto text-sm text-muted-foreground" aria-live="polite">
        {!canSubmit
          ? "Fix the highlighted fields"
          : isDirty
            ? "Unsaved changes"
            : "All changes saved"}
      </span>
      <Button type="button" variant="outline" disabled={!isDirty || isSubmitting} onClick={onReset}>
        Reset
      </Button>
      <Button type="submit" disabled={!isDirty || isSubmitting}>
        {isSubmitting && <Spinner data-icon="inline-start" />}
        {saveLabel}
      </Button>
    </div>
  );
}
