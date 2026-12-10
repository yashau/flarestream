import { TriangleAlertIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { NO_USABLE_ACCOUNT } from "@/lib/addon-labels";

interface AddonStatusBadgeProps {
  enabled: boolean;
  /** Addon.accountUsable: false adds a warning (the owner may no longer use its account) */
  accountUsable?: boolean | undefined;
}

export function AddonStatusBadge({ enabled, accountUsable }: AddonStatusBadgeProps) {
  const status = enabled ? (
    <Badge variant="secondary">Enabled</Badge>
  ) : (
    <Badge variant="outline" className="text-muted-foreground">
      Disabled
    </Badge>
  );
  if (accountUsable !== false) return status;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {status}
      <Badge variant="destructive" title="Move it to another account in its settings">
        <TriangleAlertIcon data-icon="inline-start" aria-hidden />
        {NO_USABLE_ACCOUNT}
      </Badge>
    </span>
  );
}
