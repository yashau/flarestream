/** Browse preview: the first items of one catalog for an addon (never cached by the server). */
import type { BrowsePreviewInput, BrowsePreviewResult } from "@shared/api.ts";
import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./api-client.ts";

/** Keyed by the whole input (unsaved settings included); errors are shown in the dialog. */
export const browsePreviewQuery = (addonId: string, input: BrowsePreviewInput) =>
  queryOptions({
    queryKey: ["addons", addonId, "browse-preview", input] as const,
    queryFn: () =>
      apiRequest<BrowsePreviewResult>(
        "POST",
        `/api/addons/${encodeURIComponent(addonId)}/browse-preview`,
        input,
      ),
    retry: false,
    staleTime: 0,
    gcTime: 60_000,
  });
