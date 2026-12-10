/**
 * TanStack Query layer for /api/sources. Key: ["sources"] (each source carries its last test).
 */
import type { Source, SourceInput, SourcePatch, SourceTestResult } from "@shared/api.ts";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiRequest, errorMessage } from "./api-client.ts";

export const sourceKeys = {
  all: ["sources"] as const,
};

const enc = encodeURIComponent;

export const sourcesQuery = queryOptions({
  queryKey: sourceKeys.all,
  queryFn: () => apiRequest<Source[]>("GET", "/api/sources"),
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
      // the endpoint saves it as the source's lastTest: show it now, then refetch
      const at = new Date().toISOString();
      qc.setQueryData<Source[]>(sourceKeys.all, (list) =>
        list?.map((s) => (s.id === id ? { ...s, lastTest: { ...result, at } } : s)),
      );
      void qc.invalidateQueries({ queryKey: sourceKeys.all, exact: true });
    },
    onError,
  });
}
