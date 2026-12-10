/**
 * The signed-in person (GET /api/me) and what their role lets them see. The root route loads
 * it before any page; a 403 with NO_ACCESS_CODE there means the email has no invite.
 */
import { NO_ACCESS_CODE, type Me, type UserRole } from "@shared/api.ts";
import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";
import { ApiRequestError, apiRequest } from "./api-client.ts";

export const meQuery = queryOptions({
  queryKey: ["me"] as const,
  queryFn: () => apiRequest<Me>("GET", "/api/me"),
  // who you are only changes when you edit your own profile (which updates the cache)
  staleTime: Infinity,
  retry: false,
});

/** Cloudflare Access signs the browser out here (clears the Access cookie). */
export const SIGN_OUT_URL = "/cdn-cgi/access/logout";

export const ROLE_LABELS: Record<UserRole, string> = { admin: "Admin", user: "User" };

/**
 * The refusal of an email without an enabled user: `{ email }` (the address Access signed
 * in, when the Worker sent it), or null for any other error.
 */
export function noAccess(error: unknown): { email: string | null } | null {
  if (!(error instanceof ApiRequestError)) return null;
  if (error.status !== 403 || error.body.code !== NO_ACCESS_CODE) return null;
  return { email: error.body.email ?? null };
}

export function isAdmin(me: Pick<Me, "role"> | null | undefined): boolean {
  return me?.role === "admin";
}

/** The current person (undefined only before the root route has loaded them). */
export function useMe(): Me | undefined {
  return useQuery(meQuery).data;
}

export function useIsAdmin(): boolean {
  return isAdmin(useMe());
}

/** For route loaders: whether the cached person is an admin (no request). */
export function cachedIsAdmin(qc: QueryClient): boolean {
  return isAdmin(qc.getQueryData(meQuery.queryKey));
}

/** What the UI calls the current person: nickname, else email, else "You". */
export function meLabel(me: Pick<Me, "nickname" | "email">): string {
  return me.nickname.trim() || me.email || "You";
}
