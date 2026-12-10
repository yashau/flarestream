import { useQuery } from "@tanstack/react-query";
import { CircleAlertIcon, CircleCheckIcon, RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { accessSyncLine, accessSyncQuery, useSyncAccessNow } from "@/lib/access-sync";
import { formatDateTime } from "@/lib/format";

/**
 * "Sign-in list: in sync · Sync now". Renders nothing on a Worker without Access sync (404)
 * or while it loads.
 */
export function AccessSyncStatus() {
  const status = useQuery(accessSyncQuery);
  const sync = useSyncAccessNow();
  const s = status.data;
  if (!s) return null;
  const ok = s.enabled && s.inSync && !s.lastError;
  const Icon = ok ? CircleCheckIcon : CircleAlertIcon;
  return (
    <div
      className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
      role="status"
      title={s.lastSyncAt ? `Last synced ${formatDateTime(s.lastSyncAt)}` : undefined}
    >
      <Icon className={ok ? "size-4" : "size-4 text-destructive"} aria-hidden />
      <span>{accessSyncLine(s)}</span>
      {s.enabled && (
        <Button variant="ghost" size="sm" disabled={sync.isPending} onClick={() => sync.mutate()}>
          {sync.isPending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <RefreshCwIcon data-icon="inline-start" aria-hidden />
          )}
          Sync now
        </Button>
      )}
    </div>
  );
}
