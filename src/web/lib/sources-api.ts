/**
 * TanStack Query layer for /api/sources. Keys: ["sources"] for the list and
 * ["sources", "test", id] for the last test result of each source in this session.
 */
import type { Source, SourceInput, SourcePatch, SourceTestResult } from "@shared/api.ts";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiRequest, errorMessage } from "./api-client.ts";

export const sourceKeys = {
  all: ["sources"] as const,
  test: (id: string) => ["sources", "test", id] as const,
};

const enc = encodeURIComponent;

export const sourcesQuery = queryOptions({
  queryKey: sourceKeys.all,
  queryFn: () => apiRequest<Source[]>("GET", "/api/sources"),
});

/** The last test of a source, kept in the cache so the list can show it; never fetched. */
export const sourceTestQuery = (id: string) =>
  queryOptions<SourceTestResult | null>({
    queryKey: sourceKeys.test(id),
    queryFn: () => null,
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });

const onError = (error: unknown) => {
  toast.error(errorMessage(error));
};

/** Errors are shown inline in the dialog. */
export function useCreateSource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SourceInput) => apiRequest<Source>("POST", "/api/sources", input),
    onSuccess: (source) => {
      void qc.invalidateQueries({ queryKey: sourceKeys.all, exact: true });
      toast.success(`Added ${source.name}`);
    },
  });
}

/** Errors are shown inline in the dialog. */
export function useUpdateSource(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: SourcePatch) =>
      apiRequest<Source>("PATCH", `/api/sources/${enc(id)}`, patch),
    onSuccess: (source) => {
      void qc.invalidateQueries({ queryKey: sourceKeys.all, exact: true });
      toast.success(`Saved ${source.name}`);
    },
  });
}

export function useToggleSource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiRequest<Source>("PATCH", `/api/sources/${enc(id)}`, { enabled }),
    onSuccess: (source) => {
      qc.setQueryData<Source[]>(sourceKeys.all, (list) =>
        list?.map((s) => (s.id === source.id ? source : s)),
      );
      toast.success(`${source.name} ${source.enabled ? "enabled" : "disabled"}`);
    },
    onError,
  });
}

export function useDeleteSource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (source: Source) =>
      apiRequest<{ ok: true }>("DELETE", `/api/sources/${enc(source.id)}`),
    onSuccess: (_, source) => {
      qc.removeQueries({ queryKey: sourceKeys.test(source.id) });
      void qc.invalidateQueries({ queryKey: sourceKeys.all, exact: true });
      toast.success(`Deleted ${source.name}`);
    },
    onError,
  });
}

/** No toast on success: the result is shown next to the source. */
export function useTestSource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiRequest<SourceTestResult>("POST", `/api/sources/${enc(id)}/test`),
    onSuccess: (result, id) => {
      qc.setQueryData(sourceKeys.test(id), result);
    },
    onError,
  });
}
