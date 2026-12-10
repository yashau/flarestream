import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { PROVIDER_LABELS } from "@/lib/providers";
import { usableAccountsQuery } from "@/lib/users-api";
import { QueryError } from "../query-error.tsx";

/**
 * A user's view of the admin accounts shared with them: read-only, and never a key (GET
 * /api/accounts/usable carries none). Nothing is shown when none are shared.
 */
export function SharedAccounts() {
  const usable = useQuery(usableAccountsQuery());
  if (usable.isPending) return <Skeleton className="h-16" />;
  if (usable.isError) {
    return <QueryError error={usable.error} onRetry={() => void usable.refetch()} />;
  }
  const shared = usable.data.filter((a) => a.access === "granted");
  if (shared.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="shared-accounts">
      <div className="flex flex-col gap-1">
        <h2 id="shared-accounts" className="text-sm font-medium">
          Shared with you
        </h2>
        <p className="text-sm text-muted-foreground">
          An admin lets your addons use these accounts. Only admins can change them.
        </p>
      </div>
      <ItemGroup>
        {shared.map((a) => (
          <Item key={a.id} variant="outline">
            <ItemContent>
              <ItemTitle>{a.name}</ItemTitle>
              <ItemDescription className="flex flex-wrap gap-1.5">
                <Badge variant="secondary">{PROVIDER_LABELS[a.provider]}</Badge>
                <Badge variant={a.full ? "outline" : "secondary"}>
                  {a.full ? "Full: no room for another addon" : "Has room"}
                </Badge>
              </ItemDescription>
            </ItemContent>
          </Item>
        ))}
      </ItemGroup>
    </section>
  );
}
