import type { IntegrationStatus } from "@shared/api.ts";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { IntegrationInfo } from "@/lib/integrations";

function StatusBadge({
  info,
  status,
}: {
  info: IntegrationInfo;
  status: IntegrationStatus | undefined;
}) {
  if (!status) return <Badge variant="outline">Not reported</Badge>;
  if (!status.configured && !info.keyless) return <Badge variant="outline">Not configured</Badge>;
  if (status.ok === true) return <Badge variant="secondary">Working</Badge>;
  if (status.ok === false) return <Badge variant="destructive">Failing</Badge>;
  return (
    <Badge variant="outline">
      {info.keyless ? "Keyless · not tested" : "Configured · not tested"}
    </Badge>
  );
}

export function IntegrationCard({
  info,
  status,
}: {
  info: IntegrationInfo;
  status: IntegrationStatus | undefined;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{info.name}</CardTitle>
        <CardDescription>{info.purpose}</CardDescription>
        <CardAction className="flex">
          <StatusBadge info={info} status={status} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-1 text-sm">
        {status?.detail && (
          <p className={status.ok === false ? "text-destructive" : "text-muted-foreground"}>
            {status.detail}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {info.keyless
            ? "Keyless: no secret needed."
            : `Secret${info.secrets.length > 1 ? "s" : ""}: ${info.secrets.join(", ")}`}
        </p>
        {!status && (
          <p className="text-xs text-muted-foreground">
            This server doesn't report this integration yet.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
