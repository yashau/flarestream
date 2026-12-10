import type { DebridAccount } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { InfoIcon, KeyRoundIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { AccountItem } from "@/components/accounts/account-item";
import { AddAccountDialog } from "@/components/accounts/add-account-dialog";
import { DeleteAccountDialog } from "@/components/accounts/delete-account-dialog";
import { EditAccountDialog } from "@/components/accounts/edit-account-dialog";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ItemGroup } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { accountsQuery } from "@/lib/api";

export const Route = createFileRoute("/accounts")({
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(accountsQuery);
  },
  component: AccountsPage,
});

function AccountsPage() {
  const accounts = useQuery(accountsQuery);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<DebridAccount | null>(null);
  const [deleting, setDeleting] = useState<DebridAccount | null>(null);

  const addButton = (
    <Button onClick={() => setAdding(true)}>
      <PlusIcon data-icon="inline-start" aria-hidden />
      Add account
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Debrid accounts"
        description="The accounts your addons stream through. A TorBox account can be shared by as many people as you allow; a Real-Debrid key serves one person."
        actions={accounts.data?.length ? addButton : undefined}
      />
      <Alert>
        <InfoIcon aria-hidden />
        <AlertTitle>Real-Debrid can't report cache status</AlertTitle>
        <AlertDescription>
          Real-Debrid no longer tells apps which torrents are cached, so results from Real-Debrid
          accounts show cache status as "unknown". TorBox reports it.
        </AlertDescription>
      </Alert>
      {accounts.isPending ? (
        <div className="flex flex-col gap-3" aria-busy>
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : accounts.isError ? (
        <QueryError error={accounts.error} onRetry={() => void accounts.refetch()} />
      ) : accounts.data.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <KeyRoundIcon aria-hidden />
            </EmptyMedia>
            <EmptyTitle>No accounts yet</EmptyTitle>
            <EmptyDescription>
              Add your TorBox or Real-Debrid API key to start creating addons.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{addButton}</EmptyContent>
        </Empty>
      ) : (
        <ItemGroup>
          {accounts.data.map((account) => (
            <AccountItem
              key={account.id}
              account={account}
              onEdit={setEditing}
              onDelete={setDeleting}
            />
          ))}
        </ItemGroup>
      )}
      <AddAccountDialog open={adding} onOpenChange={setAdding} />
      <EditAccountDialog
        account={editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      />
      <DeleteAccountDialog
        account={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      />
    </>
  );
}
