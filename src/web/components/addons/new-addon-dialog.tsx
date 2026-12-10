import type { Addon, DebridAccount, Template, UsableAccount } from "@shared/api.ts";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleCheckIcon } from "lucide-react";
import { useId, useState } from "react";
import { PersonSelect } from "@/components/person-select";
import { Label } from "@/components/ui/label";
import { pickerAccounts } from "@/lib/accounts";
import { isAdmin, useMe } from "@/lib/me";
import { ownedTemplatesQuery, usableAccountsQuery } from "@/lib/users-api";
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
import { accountsQuery } from "@/lib/api";
import { cn } from "@/lib/utils";
import { QueryError } from "../query-error.tsx";
import { NewAddonForm } from "./new-addon-form.tsx";
import { SharePanel } from "./share-panel.tsx";

interface NewAddonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Admins pick whose addon it is first; the account and template choices then list what that
 * person may use (their own and shared accounts; their templates and the built-ins).
 */
function FormBody({
  onCreated,
  onCancel,
}: {
  onCreated: (a: Addon) => void;
  onCancel: () => void;
}) {
  const me = useMe();
  const admin = isAdmin(me);
  const [owner, setOwner] = useState(me?.id ?? "");
  const forOther = admin && owner !== "" && owner !== me?.id;
  const usable = useQuery(usableAccountsQuery(forOther ? owner : undefined));
  const accounts = useQuery(accountsQuery);
  const templates = useQuery(ownedTemplatesQuery(admin ? owner : ""));
  const personId = useId();

  return (
    <>
      {admin && (
        <div className="flex flex-col gap-2">
          <Label id={personId}>Person</Label>
          <PersonSelect aria-labelledby={personId} value={owner} onChange={setOwner} />
        </div>
      )}
      <FormFields
        key={owner}
        usable={usable}
        accounts={accounts}
        templates={templates}
        ownerUserId={forOther ? owner : undefined}
        onCreated={onCreated}
        onCancel={onCancel}
      />
    </>
  );
}

function FormFields({
  usable,
  accounts,
  templates,
  ownerUserId,
  onCreated,
  onCancel,
}: {
  usable: UseQueryResult<UsableAccount[]>;
  accounts: UseQueryResult<DebridAccount[]>;
  templates: UseQueryResult<Template[]>;
  ownerUserId: string | undefined;
  onCreated: (a: Addon) => void;
  onCancel: () => void;
}) {
  if (usable.isPending || accounts.isPending || templates.isPending) {
    return (
      <DialogBody className="flex flex-col gap-4" aria-busy>
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-32 w-full" />
      </DialogBody>
    );
  }
  if (usable.isError || accounts.isError || templates.isError) {
    return (
      <DialogBody>
        <QueryError
          error={usable.error ?? accounts.error ?? templates.error}
          onRetry={() => {
            void usable.refetch();
            void accounts.refetch();
            void templates.refetch();
          }}
        />
      </DialogBody>
    );
  }
  // With no accounts the form starts on "their own key", which creates one.
  return (
    <NewAddonForm
      accounts={pickerAccounts(usable.data, accounts.data)}
      templates={templates.data}
      ownerUserId={ownerUserId}
      onCreated={onCreated}
      onCancel={onCancel}
    />
  );
}

/** Create an addon, then show the share panel for it in the same dialog. */
export function NewAddonDialog({ open, onOpenChange }: NewAddonDialogProps) {
  const [created, setCreated] = useState<Addon | null>(null);
  const close = () => onOpenChange(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => onOpenChange(next)}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) setCreated(null);
      }}
    >
      <DialogContent className={cn(SCROLLING_DIALOG_CONTENT, "sm:max-w-lg")}>
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CircleCheckIcon className="size-5 text-primary" aria-hidden />
                {created.recipient}'s addon is ready
              </DialogTitle>
              <DialogDescription>Send {created.recipient} the install link.</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <SharePanel addon={created} />
            </DialogBody>
            <DialogFooter>
              <Button
                variant="outline"
                nativeButton={false}
                render={
                  <Link to="/addons/$addonId" params={{ addonId: created.id }} onClick={close} />
                }
              >
                Fine-tune filters
              </Button>
              <Button onClick={close}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>New addon</DialogTitle>
              <DialogDescription>
                One addon per person, with its own link and stats.
              </DialogDescription>
            </DialogHeader>
            <FormBody onCreated={setCreated} onCancel={close} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
