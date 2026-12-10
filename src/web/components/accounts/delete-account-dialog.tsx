import type { DebridAccount } from "@shared/api.ts";
import { useState } from "react";
import { toast } from "sonner";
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
import { useDeleteAccount } from "@/lib/api";
import { ApiRequestError, errorMessage } from "@/lib/api-client";

interface DeleteAccountDialogProps {
  account: DebridAccount | null;
  onOpenChange: (open: boolean) => void;
}

export function DeleteAccountDialog({ account, onOpenChange }: DeleteAccountDialogProps) {
  const remove = useDeleteAccount();
  const [shown, setShown] = useState(account);
  if (account !== null && account !== shown) setShown(account);
  const inUse = (shown?.addonCount ?? 0) > 0;

  return (
    <AlertDialog open={account !== null} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete "{shown?.name}"?</AlertDialogTitle>
          <AlertDialogDescription>
            {inUse
              ? `It's used by ${shown?.addonCount} addon(s). Move those addons to another account (addon → Settings) or delete them first.`
              : "The stored API key is deleted. This can't be undone."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending || inUse}
            onClick={() => {
              if (!account) return;
              remove.mutate(account, {
                onSuccess: () => onOpenChange(false),
                onError: (error) => {
                  toast.error(
                    error instanceof ApiRequestError && error.status === 409
                      ? `"${account.name}" is still used by an addon. Move or delete those addons first.`
                      : errorMessage(error),
                  );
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
