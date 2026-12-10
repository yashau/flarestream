import type { Template } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { DialogBody, SCROLLING_DIALOG_CONTENT } from "@/components/dialog-body";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { templatesQuery } from "@/lib/api";
import { cn } from "@/lib/utils";
import { TemplatePicker } from "../addons/template-picker.tsx";
import { QueryError } from "../query-error.tsx";

interface ApplyTemplateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApply: (template: Template) => void;
}

/** Pick a template whose filters replace the editor's current values (not saved until Save). */
export function ApplyTemplateDialog({ open, onOpenChange, onApply }: ApplyTemplateDialogProps) {
  const id = useId();
  const templates = useQuery({ ...templatesQuery, enabled: open });
  const [picked, setPicked] = useState<string | null>(null);
  const selected = templates.data?.find((t) => t.id === picked) ?? null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SCROLLING_DIALOG_CONTENT, "sm:max-w-lg")}>
        <DialogHeader>
          <DialogTitle id={`${id}-title`}>Apply a template</DialogTitle>
          <DialogDescription>
            Replaces all filters below with the template's. Nothing is saved until you press Save.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {templates.isPending ? (
            <div className="flex flex-col gap-2" aria-busy>
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
            </div>
          ) : templates.isError ? (
            <QueryError error={templates.error} onRetry={() => void templates.refetch()} />
          ) : templates.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">No templates yet.</p>
          ) : (
            <TemplatePicker
              templates={templates.data}
              value={picked}
              onChange={setPicked}
              aria-labelledby={`${id}-title`}
            />
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={selected === null}
            onClick={() => {
              if (!selected) return;
              onApply(selected);
              onOpenChange(false);
              setPicked(null);
            }}
          >
            Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
