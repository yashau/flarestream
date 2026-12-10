import type { User } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { UserPlusIcon } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AccessSyncStatus } from "@/components/users/access-sync-status";
import { CreateUserDialog } from "@/components/users/create-user-dialog";
import { DeleteUserDialog } from "@/components/users/delete-user-dialog";
import { EditUserDialog } from "@/components/users/edit-user-dialog";
import { UsersTable } from "@/components/users/users-table";
import { accountsQuery } from "@/lib/api";
import { cachedIsAdmin, useMe } from "@/lib/me";
import { usersQuery } from "@/lib/users-api";

export const Route = createFileRoute("/users")({
  loader: ({ context: { queryClient } }) => {
    // admins only: users see the "admins only" notice instead (root route)
    if (!cachedIsAdmin(queryClient)) return;
    void queryClient.prefetchQuery(usersQuery);
    void queryClient.prefetchQuery(accountsQuery);
  },
  component: UsersPage,
});

function UsersPage() {
  const me = useMe();
  const users = useQuery(usersQuery);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [deleting, setDeleting] = useState<User | null>(null);

  return (
    <>
      <PageHeader
        title="Users"
        description="Who can sign in. Each person manages their own addons, templates and debrid accounts; admins manage everyone's."
        actions={
          <Button onClick={() => setCreating(true)}>
            <UserPlusIcon data-icon="inline-start" aria-hidden />
            Add person
          </Button>
        }
      />
      <AccessSyncStatus />
      {users.isPending ? (
        <div className="flex flex-col gap-2" aria-busy>
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : users.isError ? (
        <QueryError error={users.error} onRetry={() => void users.refetch()} />
      ) : (
        <UsersTable users={users.data} meId={me?.id} onEdit={setEditing} onDelete={setDeleting} />
      )}
      <CreateUserDialog open={creating} onOpenChange={setCreating} />
      <EditUserDialog
        user={editing}
        users={users.data ?? []}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      />
      <DeleteUserDialog
        user={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      />
    </>
  );
}
