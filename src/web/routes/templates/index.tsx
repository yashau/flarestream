import type { Template } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { PersonSelect } from "@/components/person-select";
import { QueryError } from "@/components/query-error";
import { DeleteTemplateDialog } from "@/components/templates/delete-template-dialog";
import { TemplateCard } from "@/components/templates/template-card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { templatesQuery } from "@/lib/api";
import { useIsAdmin } from "@/lib/me";
import { ownerLabel } from "@/lib/users";
import { ownedTemplatesQuery, useMakeDefaultTemplate, usersQuery } from "@/lib/users-api";

export const Route = createFileRoute("/templates/")({
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(templatesQuery);
  },
  component: TemplatesPage,
});

function TemplateGrid({
  templates,
  onDelete,
  admin,
  adminIds,
  onMakeDefault,
}: {
  templates: Template[];
  onDelete: (t: Template) => void;
  admin: boolean;
  adminIds: ReadonlySet<string>;
  onMakeDefault: (t: Template) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {templates.map((t) => (
        <TemplateCard
          key={t.id}
          template={t}
          onDelete={onDelete}
          person={admin ? ownerLabel(t.owner) || undefined : undefined}
          // only an admin's template can be the default (the server refuses others)
          onMakeDefault={
            admin && !t.builtin && t.ownerUserId && adminIds.has(t.ownerUserId)
              ? onMakeDefault
              : undefined
          }
        />
      ))}
    </div>
  );
}

function TemplatesPage() {
  const admin = useIsAdmin();
  const [owner, setOwner] = useState("");
  const templates = useQuery(ownedTemplatesQuery(owner));
  const users = useQuery({ ...usersQuery, enabled: admin });
  const makeDefault = useMakeDefaultTemplate();
  const [deleting, setDeleting] = useState<Template | null>(null);
  const builtins = templates.data?.filter((t) => t.builtin) ?? [];
  const custom = templates.data?.filter((t) => !t.builtin) ?? [];
  const adminIds = new Set((users.data ?? []).filter((u) => u.role === "admin").map((u) => u.id));
  const grid = { onDelete: setDeleting, admin, adminIds, onMakeDefault: makeDefault.mutate };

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
      {admin && (
        <PersonSelect
          allowEveryone
          aria-label="Filter by person"
          value={owner}
          onChange={setOwner}
        />
      )}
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
              {admin ? "Custom templates" : "Your templates"}
            </h2>
            {admin && (
              <p className="text-sm text-muted-foreground">
                New users start with a copy of the default template.
              </p>
            )}
            {custom.length === 0 ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                None yet. Duplicate a built-in one below, or save an addon's filters as a template.
              </p>
            ) : (
              <TemplateGrid templates={custom} {...grid} />
            )}
          </section>
          {builtins.length > 0 && (
            <section className="flex flex-col gap-3" aria-labelledby="builtin-templates">
              <h2 id="builtin-templates" className="text-sm font-medium">
                Built-in
              </h2>
              <TemplateGrid templates={builtins} {...grid} />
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
