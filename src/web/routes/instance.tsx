import type { IntegrationStatus } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { FlaskConicalIcon, InfoIcon } from "lucide-react";
import { IntegrationCard } from "@/components/instance/integration-card";
import { ProviderHealth } from "@/components/instance/provider-health";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { instanceQuery, useTestInstance } from "@/lib/api";
import { INTEGRATIONS, type IntegrationInfo } from "@/lib/integrations";
import { cachedIsAdmin } from "@/lib/me";

export const Route = createFileRoute("/instance")({
  loader: ({ context: { queryClient } }) => {
    // admins only: users see the "admins only" notice instead (root route)
    if (cachedIsAdmin(queryClient)) void queryClient.prefetchQuery(instanceQuery);
  },
  component: InstancePage,
});

function InstancePage() {
  const instance = useQuery(instanceQuery);
  const test = useTestInstance();
  // Partial: an older Worker may not report every integration yet (shown as "Not reported").
  const integrations: Partial<Record<IntegrationInfo["key"], IntegrationStatus>> | undefined =
    instance.data?.integrations;

  return (
    <>
      <PageHeader
        title="Instance"
        description="Integrations shared by every addon on this instance."
        actions={
          <Button disabled={test.isPending || instance.isPending} onClick={() => test.mutate()}>
            {test.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <FlaskConicalIcon data-icon="inline-start" aria-hidden />
            )}
            Test all
          </Button>
        }
      />
      {instance.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2" aria-busy>
          {INTEGRATIONS.map((i) => (
            <Skeleton key={i.key} className="h-32" />
          ))}
        </div>
      ) : instance.isError ? (
        <QueryError error={instance.error} onRetry={() => void instance.refetch()} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {INTEGRATIONS.map((info) => (
            <IntegrationCard key={info.key} info={info} status={integrations?.[info.key]} />
          ))}
        </div>
      )}
      <ProviderHealth />
      <Alert>
        <InfoIcon aria-hidden />
        <AlertTitle>Keys are Worker secrets</AlertTitle>
        <AlertDescription>
          API keys and URLs aren't editable here. Set them as secrets on the Worker with the
          Cloudflare CLI (<code>cf workers secrets update</code>), then press Test all. Secret
          names: {INTEGRATIONS.flatMap((i) => i.secrets).join(", ")}.
        </AlertDescription>
      </Alert>
    </>
  );
}
