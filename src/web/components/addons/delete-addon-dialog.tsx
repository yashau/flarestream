import type { Addon } from "@shared/api.ts";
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
import { useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { useDeleteAddon } from "@/lib/api";

interface DeleteAddonDialogProps {
  addon: Addon | null;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}

/** Controlled confirm dialog; open while `addon` is set. */
export function DeleteAddonDialog({ addon, onOpenChange, onDeleted }: DeleteAddonDialogProps) {
  const remove = useDeleteAddon();
  // keep the last addon so the text doesn't blank out during the close animation
  const [shown, setShown] = useState(addon);
  if (addon !== null && addon !== shown) setShown(addon);
  return (
    <AlertDialog open={addon !== null} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {shown?.recipient}'s addon?</AlertDialogTitle>
          <AlertDialogDescription>
            The addon stops working in their app straight away, and the install link can't be
            restored. This can't be undone. To pause it instead, disable it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => {
              if (!addon) return;
              remove.mutate(addon, {
                onSuccess: () => {
                  onOpenChange(false);
                  onDeleted?.();
                },
              });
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
