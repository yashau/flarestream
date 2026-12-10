/** People (users) in the admin UI: labels, invites, grants and delete effects. Pure. */
import {
  ROOT_PROTECTED_CODE,
  userLabel,
  type DebridAccount,
  type OwnerRef,
  type UpdateUserInput,
  type User,
  type UserRole,
} from "@shared/api.ts";
import { ApiRequestError, errorMessage } from "./api-client.ts";
import { PROVIDER_LABELS } from "./providers.ts";

/** "Person" label of a row's owner; "" when the row has none (builtins, old fixtures). */
export function ownerLabel(owner: OwnerRef | null | undefined): string {
  return owner ? userLabel(owner) : "";
}

/**
 * The root admin (User.root): nobody else may delete, disable or demote it, and only it may
 * change its own nickname.
 */
export function isRoot(user: Pick<User, "root">): boolean {
  return user.root === true;
}

export const ROOT_ONLY_ACCOUNT = "Only the owner manages this account";
/** The root needs no grants: it may use every debrid account. */
export const ROOT_USES_EVERY_ACCOUNT = "The owner can use every debrid account";

/**
 * An account of the root admin's that only the root manages (`DebridAccount.rootOwned`):
 * read-only (no test, edit, clean-up or delete), and not grantable, for everyone else.
 */
export function rootOnlyAccount(account: DebridAccount, meIsRoot: boolean): boolean {
  return !meIsRoot && account.rootOwned === true;
}

/** What the edit dialog lets the signed-in admin change on this user. */
export function editableUserFields(
  user: User,
  meId: string | undefined,
): { nickname: boolean; role: boolean; disabled: boolean; delete: boolean } {
  const self = user.id === meId;
  if (isRoot(user)) return { nickname: self, role: false, disabled: false, delete: false };
  // the server refuses demoting, disabling or deleting yourself
  return { nickname: true, role: !self, disabled: !self, delete: !self };
}

/** Status column of the users table. */
export function userStatus(user: Pick<User, "disabled" | "email">): string {
  if (user.disabled) return "Disabled";
  return user.email === null ? "Not claimed yet" : "Active";
}

/** Options of the "filter by person" select: everyone first, then people by label. */
export function personOptions(users: readonly User[]): { value: string; label: string }[] {
  return [
    { value: "", label: "Everyone" },
    ...[...users]
      .map((u) => ({ value: u.id, label: userLabel(u) }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
}

/** What an admin sends a new person after creating them (copied from the invite panel). */
export function inviteText(origin: string, user: Pick<User, "email" | "nickname">): string {
  const hello = user.nickname.trim() ? `Hi ${user.nickname.trim()},` : "Hi,";
  return [
    hello,
    "",
    `you now have a FlareStream account. Open ${origin}/ and sign in with ${user.email ?? "your email"}.`,
    "There you can create your addons and install them in Stremio or Nuvio.",
  ].join("\n");
}

/** One line per kind of row deleting this user removes (counts from the users list). */
export function deleteUserEffects(user: Pick<User, "counts">): string[] {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const { addons, templates, accounts } = user.counts;
  return [
    `${n(addons, "addon", "addons")}, with their stats and devices. Their install links stop working.`,
    `${n(templates, "template", "templates")}.`,
    `${n(accounts, "debrid account", "debrid accounts")} they added, with the stored keys.`,
    "Access to any debrid accounts shared with them.",
  ];
}

/** Why the server refused to delete or change a user (409), as a sentence; else the error. */
export function userRefusal(error: unknown): string {
  const msg = errorMessage(error);
  if (!(error instanceof ApiRequestError) || error.status !== 409) return msg;
  if (error.body.code === ROOT_PROTECTED_CODE) {
    return "Only the owner of this FlareStream can do this: the owner can't be deleted, disabled or demoted, and manages their own debrid accounts.";
  }
  if (/yourself/.test(msg)) return "You can't do this to yourself. Ask another admin.";
  if (/last enabled admin/.test(msg)) {
    return "This is the last enabled admin. Make someone else an admin first.";
  }
  if (/other people's addons/.test(msg)) {
    return "Other people's addons use this person's debrid accounts. Move those addons to another account first.";
  }
  return msg.charAt(0).toUpperCase() + msg.slice(1);
}

/**
 * Debrid accounts an admin can share with this user: those owned by an admin other than the
 * user (the server refuses any other grant).
 */
export function grantableAccounts(
  accounts: readonly DebridAccount[],
  users: readonly User[],
  userId: string,
): DebridAccount[] {
  const admins = new Set(users.filter((u) => u.role === "admin").map((u) => u.id));
  return accounts.filter(
    (a) => a.ownerUserId !== undefined && a.ownerUserId !== userId && admins.has(a.ownerUserId),
  );
}

/** Row text for a grantable account: name, provider and whose it is. */
export function grantLabel(account: DebridAccount): string {
  const owner = ownerLabel(account.owner);
  return `${PROVIDER_LABELS[account.provider]}${owner ? ` · ${owner}'s` : ""}`;
}

export interface EditUserValues {
  nickname: string;
  role: UserRole;
  disabled: boolean;
  grants: string[];
}

export function editUserValues(user: User): EditUserValues {
  return {
    nickname: user.nickname,
    role: user.role,
    disabled: user.disabled,
    grants: [...user.grants],
  };
}

/** PATCH body with only what changed (grants compared as sets). */
export function toUpdateUserInput(user: User, v: EditUserValues): UpdateUserInput {
  const out: UpdateUserInput = {};
  const nickname = v.nickname.trim();
  if (nickname !== user.nickname) out.nickname = nickname;
  if (v.role !== user.role) out.role = v.role;
  if (v.disabled !== user.disabled) out.disabled = v.disabled;
  const before = new Set(user.grants);
  const after = new Set(v.grants);
  if (before.size !== after.size || [...after].some((id) => !before.has(id))) {
    out.grants = [...after];
  }
  return out;
}

/** Toggle one account in a grant list, keeping the order stable. */
export function toggleGrant(grants: readonly string[], id: string, on: boolean): string[] {
  const without = grants.filter((g) => g !== id);
  return on ? [...without, id] : without;
}
