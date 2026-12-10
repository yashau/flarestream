import type { Addon } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleCheckIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { accountsQuery, templatesQuery } from "@/lib/api";
import { QueryError } from "../query-error.tsx";
import { NewAddonForm } from "./new-addon-form.tsx";
import { SharePanel } from "./share-panel.tsx";

interface NewAddonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function FormBody({
  onCreated,
  onCancel,
}: {
  onCreated: (a: Addon) => void;
  onCancel: () => void;
}) {
  const accounts = useQuery(accountsQuery);
  const templates = useQuery(templatesQuery);

  if (accounts.isPending || templates.isPending) {
    return (
      <div className="flex flex-col gap-4" aria-busy>
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (accounts.isError || templates.isError) {
    return (
      <QueryError
        error={accounts.error ?? templates.error}
        onRetry={() => {
          void accounts.refetch();
          void templates.refetch();
        }}
      />
    );
  }
  if (accounts.data.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>Add a debrid account first</EmptyTitle>
          <EmptyDescription>
            Each addon streams through one of your TorBox or Real-Debrid accounts.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button nativeButton={false} render={<Link to="/accounts" onClick={onCancel} />}>
            Add debrid account
          </Button>
        </EmptyContent>
      </Empty>
    );
  }
  return (
    <NewAddonForm
      accounts={accounts.data}
      templates={templates.data}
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CircleCheckIcon className="size-5 text-primary" aria-hidden />
                {created.recipient}'s addon is ready
              </DialogTitle>
              <DialogDescription>Send {created.recipient} the install link.</DialogDescription>
            </DialogHeader>
            <SharePanel addon={created} />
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
