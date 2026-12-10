/**
 * TanStack Query layer over the admin API. Query keys live here so invalidation stays consistent:
 *   ["instance"], ["accounts"], ["templates"], ["addons"], ["addons", id], ["addons", id, "stats", days],
 *   ["addons", id, "devices"], ["addons-owner", ownerId],
 *   ["preview", id, type, streamId, explain] (own root: list invalidations must not re-run live searches).
 */
import type {
  AccountTestResult,
  Addon,
  AddonDevices,
  AddonStats,
  CreateAccountInput,
  CreateAddonInput,
  DebridAccount,
  InstanceInfo,
  PreviewResult,
  Template,
  TemplateInput,
  UpdateAccountInput,
  UpdateAddonInput,
} from "@shared/api.ts";
import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiRequest, errorMessage } from "./api-client.ts";
import type { MediaType } from "./media-id.ts";

export const queryKeys = {
  instance: ["instance"] as const,
  accounts: ["accounts"] as const,
  templates: ["templates"] as const,
  addons: ["addons"] as const,
  /** admins' `?owner=` addon lists (own root: ["addons"] is only invalidated exactly) */
  addonsByOwner: ["addons-owner"] as const,
  addon: (id: string) => ["addons", id] as const,
  addonStats: (id: string, days: number) => ["addons", id, "stats", days] as const,
  addonDevices: (id: string) => ["addons", id, "devices"] as const,
  preview: (id: string) => ["preview", id] as const,
  previewFor: (id: string, type: MediaType, streamId: string, explain = false) =>
    ["preview", id, type, streamId, explain] as const,
};

const enc = encodeURIComponent;

// ---------- Queries ----------

export const instanceQuery = queryOptions({
  queryKey: queryKeys.instance,
  queryFn: () => apiRequest<InstanceInfo>("GET", "/api/instance"),
  staleTime: 5 * 60_000,
});

export const accountsQuery = queryOptions({
  queryKey: queryKeys.accounts,
  queryFn: () => apiRequest<DebridAccount[]>("GET", "/api/accounts"),
});

export const templatesQuery = queryOptions({
  queryKey: queryKeys.templates,
  queryFn: () => apiRequest<Template[]>("GET", "/api/templates"),
});

export const addonsQuery = queryOptions({
  queryKey: queryKeys.addons,
  queryFn: () => apiRequest<Addon[]>("GET", "/api/addons"),
});

export const addonQuery = (id: string) =>
  queryOptions({
    queryKey: queryKeys.addon(id),
    queryFn: () => apiRequest<Addon>("GET", `/api/addons/${enc(id)}`),
  });

export const addonStatsQuery = (id: string, days: number) =>
  queryOptions({
    queryKey: queryKeys.addonStats(id, days),
    queryFn: () => apiRequest<AddonStats>("GET", `/api/addons/${enc(id)}/stats?days=${days}`),
  });

export const addonDevicesQuery = (id: string) =>
  queryOptions({
    queryKey: queryKeys.addonDevices(id),
    queryFn: () => apiRequest<AddonDevices>("GET", `/api/addons/${enc(id)}/devices`),
  });

/** Runs a live search: never retried or refetched behind the owner's back. */
/** `explain` (admins only): also what became of every candidate (PreviewResult.explain) */
export const previewQuery = (id: string, type: MediaType, streamId: string, explain = false) =>
  queryOptions({
    queryKey: queryKeys.previewFor(id, type, streamId, explain),
    queryFn: () =>
      apiRequest<PreviewResult>(
        "GET",
        `/api/addons/${enc(id)}/preview?type=${type}&id=${enc(streamId)}${explain ? "&explain=1" : ""}`,
      ),
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

// ---------- Mutations ----------

const onError = (error: unknown) => {
  toast.error(errorMessage(error));
};

function cacheAddon(qc: QueryClient, addon: Addon) {
  qc.setQueryData(queryKeys.addon(addon.id), addon);
  void qc.invalidateQueries({ queryKey: queryKeys.addons, exact: true });
  void qc.invalidateQueries({ queryKey: queryKeys.addonsByOwner });
  // addonCount on accounts may have changed
  void qc.invalidateQueries({ queryKey: queryKeys.accounts });
}

/** Errors (e.g. 409 account full, 400 bad key) are shown inline in the new-addon form. */
export function useCreateAddon() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateAddonInput) => apiRequest<Addon>("POST", "/api/addons", input),
    onSuccess: (addon) => {
      cacheAddon(qc, addon);
      toast.success(`Addon for ${addon.recipient} created`);
    },
  });
}

/** `toastErrors: false` when the caller shows errors inline (e.g. 409 account full). */
export function useUpdateAddon(id: string, successMessage = "Addon saved", toastErrors = true) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateAddonInput) =>
      apiRequest<Addon>("PATCH", `/api/addons/${enc(id)}`, input),
    onSuccess: (addon, input) => {
      cacheAddon(qc, addon);
      if (input.filters) void qc.invalidateQueries({ queryKey: queryKeys.preview(id) });
      toast.success(successMessage);
    },
    onError: toastErrors ? onError : undefined,
  });
}

/** Enable/disable from the list, where the id varies per call. */
export function useToggleAddon() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiRequest<Addon>("PATCH", `/api/addons/${enc(id)}`, { enabled }),
    onSuccess: (addon) => {
      cacheAddon(qc, addon);
      toast.success(`${addon.recipient}'s addon ${addon.enabled ? "enabled" : "disabled"}`);
    },
    onError,
  });
}

export function useDeleteAddon() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (addon: Addon) =>
      apiRequest<{ ok: true }>("DELETE", `/api/addons/${enc(addon.id)}`),
    onSuccess: (_, addon) => {
      qc.removeQueries({ queryKey: queryKeys.addon(addon.id) });
      qc.removeQueries({ queryKey: queryKeys.preview(addon.id) });
      void qc.invalidateQueries({ queryKey: queryKeys.addons, exact: true });
      void qc.invalidateQueries({ queryKey: queryKeys.addonsByOwner });
      void qc.invalidateQueries({ queryKey: queryKeys.accounts });
      toast.success(`Deleted ${addon.recipient}'s addon`);
    },
    onError,
  });
}

export function useRotateToken(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<Addon>("POST", `/api/addons/${enc(id)}/rotate-token`),
    onSuccess: (addon) => {
      cacheAddon(qc, addon);
      toast.success("New install link created — send it again");
    },
    onError,
  });
}

export function useCreateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateAccountInput) =>
      apiRequest<DebridAccount>("POST", "/api/accounts", input),
    onSuccess: (account) => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts });
      toast.success(`Added ${account.name}`);
    },
    // errors (400 bad key / limit) are shown inline in the form
  });
}

/** Errors (400 Real-Debrid limit, 409 limit below usage) are shown inline by the caller. */
export function useUpdateAccount(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateAccountInput) =>
      apiRequest<DebridAccount>("PATCH", `/api/accounts/${enc(id)}`, input),
    onSuccess: (account) => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts });
      toast.success(`Saved ${account.name}`);
    },
  });
}

export function useDeleteAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (account: DebridAccount) =>
      apiRequest<{ ok: true }>("DELETE", `/api/accounts/${enc(account.id)}`),
    onSuccess: (_, account) => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts });
      toast.success(`Deleted ${account.name}`);
    },
    // 409 handling (account in use) is done by the caller for a better explanation.
  });
}

/** No toast: the result is shown inline next to the account. */
export function useTestAccount() {
  return useMutation({
    mutationFn: (id: string) =>
      apiRequest<AccountTestResult>("POST", `/api/accounts/${enc(id)}/test`),
    onError,
  });
}

export function useSaveTemplate(id: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TemplateInput) =>
      id === null
        ? apiRequest<Template>("POST", "/api/templates", input)
        : apiRequest<Template>("PUT", `/api/templates/${enc(id)}`, input),
    onSuccess: (template) => {
      void qc.invalidateQueries({ queryKey: queryKeys.templates });
      toast.success(`Template "${template.name}" saved`);
    },
    onError,
  });
}

export function useDeleteTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (template: Template) =>
      apiRequest<{ ok: true }>("DELETE", `/api/templates/${enc(template.id)}`),
    onSuccess: (_, template) => {
      void qc.invalidateQueries({ queryKey: queryKeys.templates });
      toast.success(`Deleted template "${template.name}"`);
    },
    onError,
  });
}

export function useTestInstance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<InstanceInfo>("POST", "/api/instance/test"),
    onSuccess: (info) => {
      qc.setQueryData(queryKeys.instance, info);
      toast.success("Integrations tested");
    },
    onError,
  });
}
