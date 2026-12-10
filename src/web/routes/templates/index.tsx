import type { Template } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { DeleteTemplateDialog } from "@/components/templates/delete-template-dialog";
import { TemplateCard } from "@/components/templates/template-card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { templatesQuery } from "@/lib/api";

export const Route = createFileRoute("/templates/")({
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(templatesQuery);
  },
  component: TemplatesPage,
});

function TemplateGrid({
  templates,
  onDelete,
}: {
  templates: Template[];
  onDelete: (t: Template) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {templates.map((t) => (
        <TemplateCard key={t.id} template={t} onDelete={onDelete} />
      ))}
    </div>
  );
}

function TemplatesPage() {
  const templates = useQuery(templatesQuery);
  const [deleting, setDeleting] = useState<Template | null>(null);
  const builtins = templates.data?.filter((t) => t.builtin) ?? [];
  const custom = templates.data?.filter((t) => !t.builtin) ?? [];

  return (
    <>
      <PageHeader
        title="Templates"
        description="Filter presets to start new addons from. Each addon gets its own copy, so editing a template never changes existing addons."
        actions={
          <Button nativeButton={false} render={<Link to="/templates/new" />}>
            <PlusIcon data-icon="inline-start" aria-hidden />
            New template
          </Button>
        }
      />
      {templates.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy>
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-44" />
          ))}
        </div>
      ) : templates.isError ? (
        <QueryError error={templates.error} onRetry={() => void templates.refetch()} />
      ) : (
        <>
          <section className="flex flex-col gap-3" aria-labelledby="custom-templates">
            <h2 id="custom-templates" className="text-sm font-medium">
              Your templates
            </h2>
            {custom.length === 0 ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                None yet. Duplicate a built-in one below, or save an addon's filters as a template.
              </p>
            ) : (
              <TemplateGrid templates={custom} onDelete={setDeleting} />
            )}
          </section>
          {builtins.length > 0 && (
            <section className="flex flex-col gap-3" aria-labelledby="builtin-templates">
              <h2 id="builtin-templates" className="text-sm font-medium">
                Built-in
              </h2>
              <TemplateGrid templates={builtins} onDelete={setDeleting} />
            </section>
          )}
        </>
      )}
      <DeleteTemplateDialog
        template={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      />
    </>
  );
}
