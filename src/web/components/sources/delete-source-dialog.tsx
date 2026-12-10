import type { Source } from "@shared/api.ts";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Spinner } from "@/components/ui/spinner";
import { useDeleteSource } from "@/lib/sources-api";

interface DeleteSourceDialogProps {
  source: Source | null;
  onOpenChange: (open: boolean) => void;
}

export function DeleteSourceDialog({ source, onOpenChange }: DeleteSourceDialogProps) {
  const remove = useDeleteSource();
  // keep the name on screen while the dialog animates closed
  const [shown, setShown] = useState(source);
  if (source !== null && source !== shown) setShown(source);

  return (
    <AlertDialog open={source !== null} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">Delete "{shown?.name}"?</AlertDialogTitle>
          <AlertDialogDescription>
            Addons stop searching it, and its stored key or URL is deleted. This can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => {
              if (source) remove.mutate(source, { onSuccess: () => onOpenChange(false) });
            }}
          >
            {remove.isPending && <Spinner data-icon="inline-start" />}
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
