/**
 * TanStack Query layer for people: /api/me, /api/users, GET /api/accounts/usable and the
 * `?owner=` lists. Keys: ["me"], ["users"], ["accounts", "usable", userId|""],
 * ["accounts", "owner", id], ["templates", "owner", id], ["addons-owner", id]. The owner keys
 * of accounts and templates sit under their list keys, so every existing invalidation of
 * ["accounts"] / ["templates"] refreshes them; addons use their own root (see api.ts).
 */
import {
  userLabel,
  type Addon,
  type CreateUserInput,
  type DebridAccount,
  type Me,
  type Template,
  type UpdateMeInput,
  type UpdateUserInput,
  type UsableAccount,
  type User,
} from "@shared/api.ts";
import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { queryKeys } from "./api.ts";
import { apiRequest, errorMessage } from "./api-client.ts";
import { meQuery } from "./me.ts";

const enc = encodeURIComponent;

export const usersKey = ["users"] as const;

export const usersQuery = queryOptions({
  queryKey: usersKey,
  queryFn: () => apiRequest<User[]>("GET", "/api/users"),
});

/** Accounts an addon of `userId` (default: you) can be put on. Admins only for others. */
export const usableAccountsQuery = (userId?: string) =>
  queryOptions({
    queryKey: [...queryKeys.accounts, "usable", userId ?? ""] as const,
    queryFn: () =>
      apiRequest<UsableAccount[]>(
        "GET",
        userId ? `/api/accounts/usable?userId=${enc(userId)}` : "/api/accounts/usable",
      ),
  });

/**
 * A list, filtered to one person when `owner` is set (admins). With no owner it is the plain
 * list (same key, so it shares that cache).
 */
function ownedList<T>(base: readonly string[], ownerKey: readonly string[], path: string) {
  return (owner: string) =>
    queryOptions({
      queryKey: (owner === "" ? base : [...ownerKey, owner]) as readonly string[],
      queryFn: () => apiRequest<T[]>("GET", owner === "" ? path : `${path}?owner=${enc(owner)}`),
    });
}

export const ownedAddonsQuery = ownedList<Addon>(
  queryKeys.addons,
  queryKeys.addonsByOwner,
  "/api/addons",
);
export const ownedAccountsQuery = ownedList<DebridAccount>(
  queryKeys.accounts,
  [...queryKeys.accounts, "owner"],
  "/api/accounts",
);
/** One person's templates plus the builtins (the server always lists builtins). */
export const ownedTemplatesQuery = ownedList<Template>(
  queryKeys.templates,
  [...queryKeys.templates, "owner"],
  "/api/templates",
);

/** Rows show owners' labels: refresh every list after a person changes. */
function refreshPeople(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: usersKey });
  void qc.invalidateQueries({ queryKey: queryKeys.addons });
  void qc.invalidateQueries({ queryKey: queryKeys.addonsByOwner });
  void qc.invalidateQueries({ queryKey: queryKeys.accounts });
  void qc.invalidateQueries({ queryKey: queryKeys.templates });
}

export function useUpdateMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateMeInput) => apiRequest<Me>("PATCH", "/api/me", input),
    onSuccess: (me) => {
      qc.setQueryData(meQuery.queryKey, me);
      refreshPeople(qc);
      toast.success("Profile saved");
    },
  });
}

/** Errors (409 email taken, 400) are shown inline in the dialog. */
export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateUserInput) => apiRequest<User>("POST", "/api/users", input),
    onSuccess: (user) => {
      void qc.invalidateQueries({ queryKey: usersKey });
      // the new person's starting template
      void qc.invalidateQueries({ queryKey: queryKeys.templates });
      toast.success(`Added ${userLabel(user)}`);
    },
  });
}

/** Errors (409 last admin / yourself, 400 bad grant) are shown inline in the dialog. */
export function useUpdateUser(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateUserInput) =>
      apiRequest<User>("PATCH", `/api/users/${enc(id)}`, input),
    onSuccess: (user) => {
      refreshPeople(qc);
      toast.success(`Saved ${userLabel(user)}`);
    },
  });
}

/** Admins: make an admin's template the one new users get a copy of (clears it elsewhere). */
export function useMakeDefaultTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (t: Template) =>
      apiRequest<Template>("PUT", `/api/templates/${enc(t.id)}`, {
        name: t.name,
        description: t.description,
        filters: t.filters,
        isDefault: true,
      }),
    onSuccess: (t) => {
      void qc.invalidateQueries({ queryKey: queryKeys.templates });
      toast.success(`New users now start with "${t.name}"`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** Errors (409 reasons) are shown inline in the confirm dialog. */
export function useDeleteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (user: User) => apiRequest<{ ok: true }>("DELETE", `/api/users/${enc(user.id)}`),
    onSuccess: (_, user) => {
      // their addons are gone: drop any cached detail pages
      qc.removeQueries({ queryKey: queryKeys.addons });
      refreshPeople(qc);
      toast.success(`Removed ${userLabel(user)}`);
    },
  });
}
