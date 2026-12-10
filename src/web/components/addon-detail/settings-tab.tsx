import type { Addon } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { pickerAccounts } from "@/lib/accounts";
import { accountsQuery, useRotateToken } from "@/lib/api";
import { isAdmin, useMe } from "@/lib/me";
import { usableAccountsQuery } from "@/lib/users-api";
import { DeleteAddonDialog } from "../addons/delete-addon-dialog.tsx";
import { QueryError } from "../query-error.tsx";
import { SettingsForm } from "./settings-form.tsx";

function RotateTokenButton({ addon }: { addon: Addon }) {
  const rotate = useRotateToken(addon.id);
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="outline" />}>
        New install link…
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Create a new install link?</AlertDialogTitle>
          <AlertDialogDescription>
            The current link stops working immediately, including the addon already installed in{" "}
            {addon.recipient}'s app. They'll need to install again from the new link. Do this if the
            link leaked.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={rotate.isPending}
            onClick={() => rotate.mutate(undefined, { onSuccess: () => setOpen(false) })}
          >
            {rotate.isPending && <Spinner data-icon="inline-start" />}
            Replace link
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The accounts this addon's owner may use (admins viewing someone else's addon ask for theirs). */
function useOwnerAccounts(addon: Addon) {
  const me = useMe();
  const other = isAdmin(me) && addon.ownerUserId && addon.ownerUserId !== me?.id;
  const usable = useQuery(usableAccountsQuery(other ? addon.ownerUserId : undefined));
  const accounts = useQuery(accountsQuery);
  return {
    isPending: usable.isPending || accounts.isPending,
    error: usable.error ?? accounts.error,
    data: usable.data && accounts.data ? pickerAccounts(usable.data, accounts.data) : undefined,
    refetch: () => {
      void usable.refetch();
      void accounts.refetch();
    },
  };
}

export function SettingsTab({ addon }: { addon: Addon }) {
  const accounts = useOwnerAccounts(addon);
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState<Addon | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Settings</CardTitle>
        </CardHeader>
        <CardContent>
          {accounts.isPending ? (
            <div className="flex flex-col gap-4" aria-busy>
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
              <Skeleton className="h-20" />
            </div>
          ) : accounts.error || !accounts.data ? (
            <QueryError error={accounts.error} onRetry={accounts.refetch} />
          ) : (
            <SettingsForm addon={addon} accounts={accounts.data} />
          )}
        </CardContent>
      </Card>

      <Card className="ring-destructive/30">
        <CardHeader>
          <CardTitle>Danger zone</CardTitle>
          <CardDescription>These can't be undone.</CardDescription>
        </CardHeader>
        <CardContent>
          <ItemGroup>
            <Item variant="outline">
              <ItemContent>
                <ItemTitle>Replace install link</ItemTitle>
                <ItemDescription>Invalidates the current link and manifest URL.</ItemDescription>
              </ItemContent>
              <ItemActions>
                <RotateTokenButton addon={addon} />
              </ItemActions>
            </Item>
            <Item variant="outline">
              <ItemContent>
                <ItemTitle>Delete addon</ItemTitle>
                <ItemDescription>
                  Stops it working in {addon.recipient}'s app for good.
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button variant="destructive" onClick={() => setDeleting(addon)}>
                  Delete…
                </Button>
              </ItemActions>
            </Item>
          </ItemGroup>
        </CardContent>
      </Card>

      <DeleteAddonDialog
        addon={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        onDeleted={() => void navigate({ to: "/addons" })}
      />
    </div>
  );
}
