/**
 * Keeping the Cloudflare Access allow list in step with the users table (GET / POST
 * /api/users/access-sync, `accessSync` on user create / edit / delete responses).
 */
import type { AccessSyncResult, AccessSyncStatus } from "@shared/api.ts";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiRequest, errorMessage } from "./api-client.ts";

const PATH = "/api/users/access-sync";

/** under ["users"]: every user change refreshes it */
export const accessSyncQuery = queryOptions({
  queryKey: ["users", "access-sync"] as const,
  queryFn: () => apiRequest<AccessSyncStatus>("GET", PATH),
});

export function useSyncAccessNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<AccessSyncStatus>("POST", PATH),
    onSuccess: (status) => {
      qc.setQueryData(accessSyncQuery.queryKey, status);
      if (status.lastError) toast.error(`Sign-in list sync failed: ${status.lastError}`);
      else toast.success("Sign-in list synced");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** The `accessSync` a user response carries (absent on an older Worker). */
export function accessSyncOutcome(body: unknown): AccessSyncResult | null {
  if (typeof body !== "object" || body === null || !("accessSync" in body)) return null;
  const v = (body as { accessSync: unknown }).accessSync;
  if (typeof v !== "object" || v === null || !("ok" in v)) return null;
  return v as AccessSyncResult;
}

/** One line for the status bar of the Users page. */
export function accessSyncLine(s: AccessSyncStatus): string {
  if (!s.enabled) return "Sign-in list: not synced automatically. Add people to Access by hand.";
  if (s.lastError) return `Sign-in list: sync failed (${s.lastError})`;
  if (s.inSync === null) return "Sign-in list: status unknown";
  const n = s.emailsInPolicy ?? s.expectedEmails;
  return s.inSync
    ? `Sign-in list: in sync (${n} ${n === 1 ? "email" : "emails"})`
    : "Sign-in list: out of sync";
}

/** After creating someone: can they sign in now, or must the admin add them to Access? */
export function canSignInNote(outcome: AccessSyncResult | null): string | null {
  if (outcome === null) return null;
  if (!outcome.ok) {
    return `Add this email to your Access policy by hand: the automatic sync failed${outcome.error ? ` (${outcome.error})` : ""}.`;
  }
  if (outcome.skipped) {
    return "Add this email to your Cloudflare Access policy by hand, or they can't sign in.";
  }
  return "They can sign in now: their email is on the Access sign-in list.";
}
