import type { Template } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CopyPlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { DeleteTemplateDialog } from "@/components/templates/delete-template-dialog";
import { TemplateBreadcrumb } from "@/components/templates/template-breadcrumb";
import { TemplateForm } from "@/components/templates/template-form";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { templatesQuery } from "@/lib/api";

export const Route = createFileRoute("/templates/$templateId")({
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(templatesQuery);
  },
  component: EditTemplatePage,
});

function DuplicateButton({ template }: { template: Template }) {
  return (
    <Button
      variant="outline"
      nativeButton={false}
      render={<Link to="/templates/new" search={{ from: template.id }} />}
    >
      <CopyPlusIcon data-icon="inline-start" aria-hidden />
      Duplicate
    </Button>
  );
}

function EditTemplatePage() {
  const { templateId } = Route.useParams();
  const navigate = Route.useNavigate();
  const templates = useQuery(templatesQuery);
  const [deleting, setDeleting] = useState<Template | null>(null);

  if (templates.isPending) return <Skeleton className="h-96 w-full" />;
  if (templates.isError) {
    return <QueryError error={templates.error} onRetry={() => void templates.refetch()} />;
  }
  const template = templates.data.find((t) => t.id === templateId);
  if (!template) {
    return (
      <>
        <TemplateBreadcrumb current="Not found" />
        <QueryError
          error={new Error("This template doesn't exist (it may have been deleted).")}
          title="Template not found"
        />
      </>
    );
  }

  if (template.builtin) {
    return (
      <>
        <TemplateBreadcrumb current={template.name} />
        <PageHeader
          title={template.name}
          description={template.description}
          actions={<DuplicateButton template={template} />}
        />
        <Alert>
          <AlertTitle>Built-in templates can't be edited</AlertTitle>
          <AlertDescription>Duplicate it to make your own version.</AlertDescription>
          <AlertAction>
            <DuplicateButton template={template} />
          </AlertAction>
        </Alert>
      </>
    );
  }

  return (
    <>
      <TemplateBreadcrumb current={template.name} />
      <PageHeader
        title={template.name}
        description="Changes apply to addons created from now on; existing addons keep their own copy."
        actions={
          <>
            <DuplicateButton template={template} />
            <Button variant="destructive" onClick={() => setDeleting(template)}>
              <Trash2Icon data-icon="inline-start" aria-hidden />
              Delete
            </Button>
          </>
        }
      />
      <TemplateForm
        key={template.id}
        templateId={template.id}
        initial={{
          name: template.name,
          description: template.description,
          filters: template.filters,
        }}
        onSaved={() => undefined}
      />
      <DeleteTemplateDialog
        template={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        onDeleted={() => void navigate({ to: "/templates" })}
      />
    </>
  );
}
