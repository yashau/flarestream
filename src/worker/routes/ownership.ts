/**
 * Who owns what, read once per admin-API request: owner refs on DTOs, which accounts a user
 * may use (own + granted, or every account for the root admin: the same rule as
 * Repo.getUsableAccount), and the per-user scoping of lookups by id (a row the caller may not
 * see is a 404, so ids are not probed).
 */
import type { OwnerRef, UsableAccount } from "@shared/api.ts";
import { canAccess } from "../auth/users.ts";
import type { AccountRecord, AddonRecord, Repo, TemplateRecord } from "../db/repo.ts";
import { BOOTSTRAP_USER_ID, type UserRecord } from "../db/user-store.ts";
import type { C } from "./context.ts";

export interface Ownership {
  users: Map<string, UserRecord>;
  accounts: (AccountRecord & { addonCount: number })[];
  /** account id -> user ids it is granted to */
  grantedTo: Map<string, string[]>;
}

export async function loadOwnership(repo: Repo): Promise<Ownership> {
  const [users, accounts, grants] = await Promise.all([
    repo.listUsers(),
    repo.listAccounts(),
    repo.listGrants(),
  ]);
  const grantedTo = new Map<string, string[]>();
  for (const g of grants)
    grantedTo.set(g.accountId, [...(grantedTo.get(g.accountId) ?? []), g.userId]);
  return { users: new Map(users.map((u) => [u.id, u])), accounts, grantedTo };
}

export function ownerRef(o: Ownership, userId: string): OwnerRef {
  const u = o.users.get(userId);
  return { id: userId, email: u?.email ?? null, nickname: u?.nickname ?? "" };
}

/** the accounts an addon of `userId` may be on: theirs and those granted to them */
export function usableAccounts(o: Ownership, userId: string): UsableAccount[] {
  const user = o.users.get(userId);
  if (!user || user.disabled) return [];
  const out: UsableAccount[] = [];
  // the root admin may use every account, without grants (owner decision)
  const root = userId === BOOTSTRAP_USER_ID;
  for (const a of o.accounts) {
    const own = a.ownerUserId === userId;
    if (!own && !root && !(o.grantedTo.get(a.id) ?? []).includes(userId)) continue;
    out.push({
      id: a.id,
      name: a.name,
      provider: a.provider,
      access: own ? "own" : "granted",
      full: a.addonCount >= a.maxAddons,
    });
  }
  return out;
}

export function accountUsable(o: Ownership, userId: string, accountId: string): boolean {
  return usableAccounts(o, userId).some((a) => a.id === accountId);
}

/** the addon when the caller may see it, else null (answer 404) */
export async function visibleAddon(c: C, repo: Repo, id: string): Promise<AddonRecord | null> {
  const a = await repo.getAddon(id);
  return a && canAccess(c, a.ownerUserId) ? a : null;
}

export async function visibleTemplate(
  c: C,
  repo: Repo,
  id: string,
): Promise<TemplateRecord | null> {
  const t = await repo.getTemplate(id);
  return t && canAccess(c, t.ownerUserId) ? t : null;
}

export async function visibleAccount(c: C, repo: Repo, id: string): Promise<AccountRecord | null> {
  const a = await repo.getAccount(id);
  return a && canAccess(c, a.ownerUserId) ? a : null;
}
