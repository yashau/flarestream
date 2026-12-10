import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Link, Outlet } from "@tanstack/react-router";
import { ThemeProvider } from "next-themes";
import { AppFooter } from "@/components/app-footer";
import { AppHeader } from "@/components/app-header";
import { AppSidebar } from "@/components/app-sidebar";
import { QueryError } from "@/components/query-error";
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
        <SidebarProvider>
          <AppSidebar />
          {/* min-w-0: as a flex child it would otherwise grow to its widest content (the
              addons table) and push the header off screen instead of letting tables scroll */}
          <SidebarInset className="min-w-0">
            <AppHeader />
            <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 p-4 md:p-6">
              <Outlet />
            </main>
            <AppFooter />
          </SidebarInset>
        </SidebarProvider>
        <Toaster position="top-center" />
      </TooltipProvider>
    </ThemeProvider>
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
