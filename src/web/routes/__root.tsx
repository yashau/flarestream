import { useQuery, type QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { ThemeProvider } from "next-themes";
import { AppFooter } from "@/components/app-footer";
import { AppHeader } from "@/components/app-header";
import { AppSidebar } from "@/components/app-sidebar";
import { AdminOnlyNotice, NoAccessScreen } from "@/components/no-access";
import { QueryError } from "@/components/query-error";
import { Spinner } from "@/components/ui/spinner";
import { meQuery, noAccess, useIsAdmin } from "@/lib/me";
import { isAdminOnlyPath } from "@/lib/nav";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  // who is signed in decides what every page shows; loaders below can read it from the cache
  beforeLoad: async ({ context: { queryClient } }) => {
    await queryClient.ensureQueryData(meQuery).catch(() => undefined);
  },
  component: RootLayout,
  notFoundComponent: NotFound,
  errorComponent: ({ error, reset }) => (
    <QueryError error={error} title="Something broke on this page" onRetry={reset} />
  ),
});

function RootLayout() {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      // next-themes renders an inline anti-flash script meant for server rendering; in this
      // client-only SPA it never runs, and React warns about it. Marking it as a data block
      // keeps React quiet (the provider still applies the theme on mount).
      scriptProps={{ type: "application/json" }}
    >
      <TooltipProvider>
        <Gate />
        <Toaster position="top-center" />
      </TooltipProvider>
    </ThemeProvider>
  );
}

/** The app for a known person; the "No access" page for an email without an invite. */
function Gate() {
  const me = useQuery(meQuery);
  if (me.isPending) {
    return (
      <div className="flex min-h-dvh items-center justify-center" aria-busy>
        <Spinner className="size-6" />
      </div>
    );
  }
  if (me.isError) {
    const refused = noAccess(me.error);
    if (refused) return <NoAccessScreen email={refused.email} />;
    return (
      <div className="mx-auto max-w-xl p-4 md:p-6">
        <QueryError
          error={me.error}
          title="Couldn't load your account"
          onRetry={() => void me.refetch()}
        />
      </div>
    );
  }
  return <AppShell />;
}

function AppShell() {
  const admin = useIsAdmin();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return (
    <SidebarProvider>
      <AppSidebar />
      {/* min-w-0: as a flex child it would otherwise grow to its widest content (the
          addons table) and push the header off screen instead of letting tables scroll */}
      <SidebarInset className="min-w-0">
        <AppHeader />
        <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 p-4 md:p-6">
          {/* admin pages never mount for users, so their admin-only requests never run */}
          {!admin && isAdminOnlyPath(pathname) ? <AdminOnlyNotice /> : <Outlet />}
        </main>
        <AppFooter />
      </SidebarInset>
    </SidebarProvider>
  );
}

function NotFound() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>Page not found</EmptyTitle>
        <EmptyDescription>This page doesn't exist (or the addon was deleted).</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button nativeButton={false} render={<Link to="/addons" />}>
          Back to addons
        </Button>
      </EmptyContent>
    </Empty>
  );
}
