import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { TemplateBreadcrumb } from "@/components/templates/template-breadcrumb";
import { TemplateForm } from "@/components/templates/template-form";
import { Skeleton } from "@/components/ui/skeleton";
import { templatesQuery } from "@/lib/api";

export const Route = createFileRoute("/templates/new")({
  validateSearch: (search: Record<string, unknown>): { from?: string } =>
    typeof search.from === "string" && search.from !== "" ? { from: search.from } : {},
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(templatesQuery);
  },
  component: NewTemplatePage,
});

function NewTemplatePage() {
  const { from } = Route.useSearch();
  const navigate = Route.useNavigate();
  const templates = useQuery({ ...templatesQuery, enabled: from !== undefined });
  const source = from ? templates.data?.find((t) => t.id === from) : undefined;

  if (from && templates.isPending) {
    return <Skeleton className="h-96 w-full" />;
  }
  if (from && templates.isError) {
    return <QueryError error={templates.error} onRetry={() => void templates.refetch()} />;
  }

  return (
    <>
      <TemplateBreadcrumb current="New template" />
      <PageHeader
        title={source ? `Duplicate "${source.name}"` : "New template"}
        description={
          from && !source ? "The template to copy wasn't found; starting from defaults." : undefined
        }
      />
      <TemplateForm
        key={source?.id ?? "new"}
        templateId={null}
        initial={{
          name: source ? `${source.name} (copy)` : "",
          description: source?.description ?? "",
          filters: source?.filters ?? DEFAULT_FILTERS,
        }}
        onSaved={(id) =>
          void navigate({ to: "/templates/$templateId", params: { templateId: id }, replace: true })
        }
      />
    </>
  );
}
