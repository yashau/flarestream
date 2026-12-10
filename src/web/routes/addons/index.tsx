import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon, TvIcon } from "lucide-react";
import { useState } from "react";
import { AddonsTable } from "@/components/addons/addons-table";
import { NewAddonDialog } from "@/components/addons/new-addon-dialog";
import { PageHeader } from "@/components/page-header";
import { PersonSelect } from "@/components/person-select";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { accountsQuery, addonsQuery, templatesQuery } from "@/lib/api";
import { useIsAdmin } from "@/lib/me";
import { ALL_SERVICES, SHAREABLE_SERVICES } from "@/lib/providers";
import { ownedAddonsQuery, usableAccountsQuery } from "@/lib/users-api";

export const Route = createFileRoute("/addons/")({
  loader: ({ context: { queryClient } }) => {
    // warm the cache without blocking navigation; the page shows skeletons meanwhile
    void queryClient.prefetchQuery(addonsQuery);
    void queryClient.prefetchQuery(accountsQuery);
    void queryClient.prefetchQuery(templatesQuery);
  },
  component: AddonsPage,
});

function AddonsPage() {
  const admin = useIsAdmin();
  const [owner, setOwner] = useState("");
  const addons = useQuery(ownedAddonsQuery(owner));
  const accounts = useQuery(accountsQuery);
  // a user's addons may sit on accounts an admin shared with them (not in their list)
  const usable = useQuery({ ...usableAccountsQuery(), enabled: !admin });
  const [creating, setCreating] = useState(false);
  const names = [...(accounts.data ?? []), ...(usable.data ?? [])];

  const newButton = (
    <Button onClick={() => setCreating(true)}>
      <PlusIcon data-icon="inline-start" aria-hidden />
      New addon
    </Button>
  );
  const filtered = owner !== "";

  return (
    <>
      <PageHeader
        title="Addons"
        description={
          admin
            ? "Everyone's addons. Each has its own install link, filters and stats."
            : "Your addons. Each has its own install link, filters and stats."
        }
        actions={addons.data?.length || filtered ? newButton : undefined}
      />
      {admin && (
        <PersonSelect
          allowEveryone
          aria-label="Filter by person"
          value={owner}
          onChange={setOwner}
        />
      )}
      {addons.isPending || accounts.isPending ? (
        <div className="flex flex-col gap-2" aria-busy>
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : addons.isError || accounts.isError ? (
        <QueryError
          error={addons.error ?? accounts.error}
          onRetry={() => {
            void addons.refetch();
            void accounts.refetch();
          }}
        />
      ) : addons.data.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TvIcon aria-hidden />
            </EmptyMedia>
            <EmptyTitle>{filtered ? "No addons for this person" : "No addons yet"}</EmptyTitle>
            <EmptyDescription>
              Create one addon per person or screen. Each gets its own install link, filters and
              stats. Use a {ALL_SERVICES} key, or a {SHAREABLE_SERVICES} account shared with you.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center">
            {newButton}
            {accounts.data.length === 0 && (
              <Button variant="outline" nativeButton={false} render={<Link to="/accounts" />}>
                Add a debrid account
              </Button>
            )}
          </EmptyContent>
        </Empty>
      ) : (
        <AddonsTable addons={addons.data} accounts={names} showPerson={admin} />
      )}
      <NewAddonDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
