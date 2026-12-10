import { useQuery } from "@tanstack/react-query";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { instanceQuery } from "@/lib/api";
import { ThemeToggle } from "./theme-toggle.tsx";

function AccessUser() {
  const { data, isPending, isError } = useQuery(instanceQuery);
  if (isPending) return <Skeleton className="h-5 w-40" />;
  if (isError) return null;
  const initial = data.user.trim().charAt(0).toUpperCase() || "?";
  return (
    <div
      className="flex min-w-0 items-center gap-2"
      title={`Signed in via Cloudflare Access as ${data.user}`}
    >
      <span className="hidden truncate text-sm text-muted-foreground sm:inline">{data.user}</span>
      <Avatar size="sm">
        <AvatarFallback>{initial}</AvatarFallback>
      </Avatar>
    </div>
  );
}

export function AppHeader() {
  return (
    <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <SidebarTrigger />
      <Separator orientation="vertical" className="h-4 data-vertical:self-center" />
      <span className="text-sm font-medium md:hidden">FlareStream</span>
      <div className="ml-auto flex min-w-0 items-center gap-2">
        <AccessUser />
        <ThemeToggle />
      </div>
    </header>
  );
}
