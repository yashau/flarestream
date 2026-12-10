import { Badge } from "@/components/ui/badge";

export function AddonStatusBadge({ enabled }: { enabled: boolean }) {
  return enabled ? (
    <Badge variant="secondary">Enabled</Badge>
  ) : (
    <Badge variant="outline" className="text-muted-foreground">
      Disabled
    </Badge>
  );
}
