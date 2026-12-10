import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon, TvIcon } from "lucide-react";
import { useState } from "react";
import { AddonsTable } from "@/components/addons/addons-table";
import { NewAddonDialog } from "@/components/addons/new-addon-dialog";
import { PageHeader } from "@/components/page-header";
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
  const addons = useQuery(addonsQuery);
  const accounts = useQuery(accountsQuery);
  const [creating, setCreating] = useState(false);

  const newButton = (
    <Button onClick={() => setCreating(true)}>
      <PlusIcon data-icon="inline-start" aria-hidden />
      New addon
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Addons"
        description="One addon per person. Send each person their install link."
        actions={addons.data?.length ? newButton : undefined}
      />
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
            <EmptyTitle>No addons yet</EmptyTitle>
            <EmptyDescription>
              {accounts.data.length === 0
                ? "Start by adding the TorBox or Real-Debrid account the addons will stream through. Then create one addon per person you share with."
                : "Create one addon per person you share with. They get their own install link, filters and stats."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {accounts.data.length === 0 ? (
              <Button nativeButton={false} render={<Link to="/accounts" />}>
                Add debrid account
              </Button>
            ) : (
              newButton
            )}
          </EmptyContent>
        </Empty>
      ) : (
        <AddonsTable addons={addons.data} accounts={accounts.data} />
      )}
      <NewAddonDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
