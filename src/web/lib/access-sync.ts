/**
 * Optional: keeping the Cloudflare Access allow list in step with the users table. A Worker
 * without it answers GET /api/users/access-sync with 404; the UI then shows nothing. These
 * types mirror the planned contract and are local until it lands in src/shared.
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiRequestError, apiRequest, errorMessage } from "./api-client.ts";

/** GET /api/users/access-sync */
export interface AccessSyncStatus {
  enabled: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  emailsInPolicy: number;
  inSync: boolean;
}

/** `accessSync` on user create / edit / delete responses */
export interface AccessSyncOutcome {
  ok: boolean;
  error?: string;
}

const PATH = "/api/users/access-sync";
const key = ["users", "access-sync"] as const;

/** null when this Worker has no Access sync (404). */
export const accessSyncQuery = queryOptions({
  queryKey: key,
  queryFn: async (): Promise<AccessSyncStatus | null> => {
    try {
      return await apiRequest<AccessSyncStatus>("GET", PATH);
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 404) return null;
      throw e;
    }
  },
  retry: false,
});

export function useSyncAccessNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<AccessSyncStatus>("POST", PATH),
    onSuccess: (status) => {
      qc.setQueryData(key, status);
      toast.success(status.inSync ? "Sign-in list is in sync" : "Sign-in list synced");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** The `accessSync` outcome a user response carries, if the Worker sent one. */
export function accessSyncOutcome(body: unknown): AccessSyncOutcome | null {
  if (typeof body !== "object" || body === null || !("accessSync" in body)) return null;
  const v = (body as { accessSync: unknown }).accessSync;
  if (typeof v !== "object" || v === null || !("ok" in v)) return null;
  const ok = (v as { ok: unknown }).ok === true;
  const err = (v as { error?: unknown }).error;
  return typeof err === "string" ? { ok, error: err } : { ok };
}

/** One line for the status bar of the Users page. */
export function accessSyncLine(s: AccessSyncStatus): string {
  if (!s.enabled) return "Sign-in list: not synced automatically. Add people to Access by hand.";
  if (s.lastError) return `Sign-in list: sync failed (${s.lastError})`;
  return s.inSync
    ? `Sign-in list: in sync (${s.emailsInPolicy} ${s.emailsInPolicy === 1 ? "email" : "emails"})`
    : "Sign-in list: out of sync";
}

/** After creating someone: can they sign in now, or must the admin add them to Access? */
export function canSignInNote(outcome: AccessSyncOutcome | null): string | null {
  if (outcome === null) return null;
  return outcome.ok
    ? "They can sign in now: their email was added to the Access sign-in list."
    : `Add this email to your Access policy by hand: the automatic sync failed${outcome.error ? ` (${outcome.error})` : ""}.`;
}
