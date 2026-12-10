import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiRequestError } from "./lib/api-client.ts";
import { syncThinScrollbarWidth } from "./lib/scrollbar-width.ts";
import { routeTree } from "./routeTree.gen.ts";
import "./styles.css";

syncThinScrollbarWidth(window);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      // a 4xx (no access, admins only, not found) won't change on a second try
      retry: (failures, error) =>
        failures < 1 && !(error instanceof ApiRequestError && error.status < 500),
    },
  },
});

const router = createRouter({ routeTree, context: { queryClient }, defaultPreload: "intent" });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
