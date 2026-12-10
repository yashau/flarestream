/** Library clean-up of a debrid account (`src/shared/library-cleanup.ts`). */
import type {
  CleanupMode,
  CleanupPreview,
  CleanupRunInput,
  CleanupRunResult,
  CleanupSetting,
} from "@shared/library-cleanup.ts";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiRequest, errorMessage } from "./api-client.ts";

const enc = encodeURIComponent;

export const cleanupKeys = {
  settings: (id: string) => ["accounts", id, "cleanup", "settings"] as const,
  preview: (id: string, mode: CleanupMode) => ["accounts", id, "cleanup", "preview", mode] as const,
};

export const cleanupSettingsQuery = (accountId: string) =>
  queryOptions({
    queryKey: cleanupKeys.settings(accountId),
    queryFn: () =>
      apiRequest<CleanupSetting>("GET", `/api/accounts/${enc(accountId)}/cleanup/settings`),
  });

/** dry run: never removes anything */
export const cleanupPreviewQuery = (accountId: string, mode: CleanupMode) =>
  queryOptions({
    queryKey: cleanupKeys.preview(accountId, mode),
    queryFn: () =>
      apiRequest<CleanupPreview>(
        "GET",
        `/api/accounts/${enc(accountId)}/cleanup?mode=${enc(mode)}`,
      ),
    // always ask again: the account changes outside this app
    staleTime: 0,
  });

export function useSaveCleanupSettings(accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: CleanupSetting) =>
      apiRequest<CleanupSetting>("PUT", `/api/accounts/${enc(accountId)}/cleanup/settings`, s),
    onSuccess: (s) => {
      qc.setQueryData(cleanupKeys.settings(accountId), s);
      void qc.invalidateQueries({ queryKey: ["accounts", accountId, "cleanup", "preview"] });
      toast.success(
        s.enabled ? `Automatic clean-up on (${s.days} days)` : "Automatic clean-up off",
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

export function useRunCleanup(accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CleanupRunInput) =>
      apiRequest<CleanupRunResult>("POST", `/api/accounts/${enc(accountId)}/cleanup`, input),
    onSuccess: (out) => {
      void qc.invalidateQueries({ queryKey: ["accounts", accountId, "cleanup", "preview"] });
      const n = out.removed.length;
      if (out.failed.length > 0) {
        toast.error(`Removed ${n}; ${out.failed.length} failed: ${out.failed[0]?.error ?? ""}`);
      } else toast.success(`Removed ${n} torrent${n === 1 ? "" : "s"}`);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/** One-line description of what a mode removes. */
export const CLEANUP_MODE_LABELS: Record<CleanupMode, { title: string; description: string }> = {
  unwatched: {
    title: "Unwatched",
    description: "Added by FlareStream and not played for the account's number of days.",
  },
  "all-added": {
    title: "Everything FlareStream added",
    description: "Every torrent FlareStream added by playback that is still in the account.",
  },
  stale: {
    title: "Stale downloads",
    description: "FlareStream's downloads still unfinished after a day (each holds a slot).",
  },
};
