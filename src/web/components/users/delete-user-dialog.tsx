import { userLabel, type User } from "@shared/api.ts";
import { CircleAlertIcon } from "lucide-react";
import { useState } from "react";
import { DialogBody } from "@/components/dialog-body";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { deleteUserEffects, userRefusal } from "@/lib/users";
import { useDeleteUser } from "@/lib/users-api";

/** One person's confirm (its own mutation, so an earlier refusal never shows for another). */
function DeleteUserContent({ user, onDone }: { user: User; onDone: () => void }) {
  const remove = useDeleteUser();
  const label = userLabel(user);
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Remove {label}?</AlertDialogTitle>
        <AlertDialogDescription>
          {user.email ? `${user.email} can no longer sign in. ` : ""}This also deletes, for good:
        </AlertDialogDescription>
      </AlertDialogHeader>
      <DialogBody>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
          {deleteUserEffects(user).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {remove.isError && (
          <Alert variant="destructive" className="mt-3">
            <CircleAlertIcon aria-hidden />
            <AlertTitle>Not removed</AlertTitle>
            <AlertDescription>{userRefusal(remove.error)}</AlertDescription>
          </Alert>
        )}
      </DialogBody>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction
          variant="destructive"
          disabled={remove.isPending}
          onClick={() => remove.mutate(user, { onSuccess: onDone })}
        >
          {remove.isPending && <Spinner data-icon="inline-start" />}
          Remove
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

interface DeleteUserDialogProps {
  user: User | null;
  onOpenChange: (open: boolean) => void;
}

/** Says exactly what goes with the person; the server's refusals (409) are shown inline. */
export function DeleteUserDialog({ user, onOpenChange }: DeleteUserDialogProps) {
  // keep the last user rendered while the close animation runs
  const [shown, setShown] = useState(user);
  if (user !== null && user !== shown) setShown(user);
  return (
    <AlertDialog open={user !== null} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        {shown && (
          <DeleteUserContent key={shown.id} user={shown} onDone={() => onOpenChange(false)} />
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
