/**
 * Debrid accounts owned by the root admin (the bootstrap user) are managed by the root only.
 * Another admin can't edit, rename, re-key, test, clean up or delete them, can't create one
 * for the root, and can't grant or revoke them for anyone: 409 ROOT_PROTECTED_CODE. Other
 * admins may still use one when it is granted to them (like any granted account).
 */
import { ROOT_PROTECTED_CODE, type ApiError } from "@shared/api.ts";
import { BOOTSTRAP_USER_ID } from "../db/user-store.ts";
import type { C } from "./context.ts";

export const isRootOwned = (a: { ownerUserId: string }) => a.ownerUserId === BOOTSTRAP_USER_ID;

const callerIsRoot = (c: C) => c.get("user").id === BOOTSTRAP_USER_ID;

/** The 409 for someone other than the root managing a root-owned account. */
export function rootAccountProtected(c: C, what: string) {
  const body: ApiError = {
    error: `only the root admin can ${what} the root admin's debrid accounts`,
    code: ROOT_PROTECTED_CODE,
  };
  return c.json(body, 409);
}

/** The 409 when `account` is root-owned and the caller is not the root; null when allowed. */
export function guardRootAccount(
  c: C,
  account: { ownerUserId: string },
  what: string,
): Response | null {
  return isRootOwned(account) && !callerIsRoot(c) ? rootAccountProtected(c, what) : null;
}

/**
 * The 409 when a grants change (`before` -> `after`, account ids) adds or removes a root-owned
 * account and the caller is not the root; null when allowed.
 */
export function guardRootGrants(
  c: C,
  accounts: { id: string; ownerUserId: string }[],
  before: string[],
  after: string[],
): Response | null {
  if (callerIsRoot(c)) return null;
  const was = new Set(before);
  const now = new Set(after);
  const changed = [...before.filter((id) => !now.has(id)), ...after.filter((id) => !was.has(id))];
  const rootOwned = new Set(accounts.filter(isRootOwned).map((a) => a.id));
  return changed.some((id) => rootOwned.has(id))
    ? rootAccountProtected(c, "grant or revoke")
    : null;
}
