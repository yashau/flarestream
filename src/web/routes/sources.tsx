import type { Source } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon, RadarIcon } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { DeleteSourceDialog } from "@/components/sources/delete-source-dialog";
import { SourceDialog } from "@/components/sources/source-dialog";
import { SourceItem } from "@/components/sources/source-item";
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
import { cachedIsAdmin } from "@/lib/me";
import { sourcesQuery } from "@/lib/sources-api";

export const Route = createFileRoute("/sources")({
  loader: ({ context: { queryClient } }) => {
    // admins only: users see the "admins only" notice instead (root route)
    if (cachedIsAdmin(queryClient)) void queryClient.prefetchQuery(sourcesQuery);
  },
  component: SourcesPage,
});

function SourcesPage() {
  const sources = useQuery(sourcesQuery);
  const [dialog, setDialog] = useState<{ source: Source | null } | null>(null);
  const [deleting, setDeleting] = useState<Source | null>(null);
  // keep the edited source while the dialog animates closed
  const [lastSource, setLastSource] = useState<Source | null>(null);
  if (dialog && dialog.source !== lastSource) setLastSource(dialog.source);

  const addButton = (
    <Button onClick={() => setDialog({ source: null })}>
      <PlusIcon data-icon="inline-start" aria-hidden />
      Add source
    </Button>
  );
  const ordered = sources.data ? [...sources.data].sort((a, b) => a.position - b.position) : [];
  const editable = ordered.filter((s) => !s.readOnly);

  return (
    <>
      <PageHeader
        title="Sources"
        description="Where addons look for torrents. Every enabled source is searched unless a template or addon picks its own (Filters → Sources)."
        actions={addButton}
      />
      {sources.isPending ? (
        <div className="flex flex-col gap-3" aria-busy>
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      ) : sources.isError ? (
        <QueryError error={sources.error} onRetry={() => void sources.refetch()} />
      ) : (
        <div className="flex flex-col gap-4">
          {editable.length === 0 && (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <RadarIcon aria-hidden />
                </EmptyMedia>
                <EmptyTitle>No sources added yet</EmptyTitle>
                <EmptyDescription>
                  Add a Torznab endpoint (Jackett, BitMagnet) or another addon so searches find
                  torrents.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>{addButton}</EmptyContent>
            </Empty>
          )}
          {ordered.length > 0 && (
            <ItemGroup>
              {ordered.map((source) => (
                <SourceItem
                  key={source.id}
                  source={source}
                  onEdit={(s) => setDialog({ source: s })}
                  onDelete={setDeleting}
                />
              ))}
            </ItemGroup>
          )}
        </div>
      )}
      <SourceDialog
        open={dialog !== null}
        source={dialog ? dialog.source : lastSource}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
      />
      <DeleteSourceDialog
        source={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      />
    </>
  );
}
