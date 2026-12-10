/** Debrid account capacity helpers for the UI. Pure. */
import {
  fixedMaxAddons,
  isShareable,
  type CreateAccountInput,
  type CreateAddonInput,
  type DebridAccount,
  type DebridProviderId,
  type UpdateAccountInput,
  type UsableAccount,
} from "@shared/api.ts";
import { PROVIDER_LABELS } from "./providers.ts";

type Capacity = Pick<DebridAccount, "provider" | "addonCount" | "maxAddons">;

/** No room for another addon. */
export function isFull(account: Capacity): boolean {
  return account.addonCount >= account.maxAddons;
}

/**
 * "2 / 5 people" on a shareable service (TorBox); a service with a fixed number per key
 * (Real-Debrid: 1) shows that instead.
 */
export function usageLabel(account: Capacity): string {
  const fixed = fixedMaxAddons(account.provider);
  if (fixed !== null) {
    const per = `${fixed} ${fixed === 1 ? "person" : "people"} per key`;
    return account.addonCount > 0 ? `In use · ${per}` : `Free · ${per}`;
  }
  return `${account.addonCount} / ${account.maxAddons} ${account.maxAddons === 1 ? "person" : "people"}`;
}

/**
 * Whether an account can be picked for an addon. The addon's current account is always
 * selectable: it already counts towards that account's usage.
 */
export function canAssign(account: Capacity & { id: string }, currentAccountId?: string): boolean {
  return account.id === currentAccountId || !isFull(account);
}

export interface AccountChoice {
  title: string;
  /** Provider label, or null when the account's name already says it. */
  provider: string | null;
  usage: string;
  disabled: boolean;
}

/** What an account-picker row shows. */
export function accountChoice(
  account: Capacity & { id: string; name: string },
  currentAccountId?: string,
): AccountChoice {
  const label = PROVIDER_LABELS[account.provider];
  const disabled = !canAssign(account, currentAccountId);
  const usage = usageLabel(account);
  return {
    title: account.name,
    provider: account.name.toLowerCase().includes(label.toLowerCase()) ? null : label,
    usage: disabled && isShareable(account.provider) ? `Full · ${usage}` : usage,
    disabled,
  };
}

/** First account with room, or null when none (the form then defaults to "their own key"). */
export function firstAvailableAccount<T extends Capacity & { id: string }>(
  accounts: T[],
): T | null {
  return accounts.find((a) => !isFull(a)) ?? null;
}

/**
 * An account an addon's owner may put it on (GET /api/accounts/usable), with its usage when
 * the caller can see it (their own accounts; every account for admins). An account shared
 * with a user by an admin carries only whether it is full.
 */
export interface PickerAccount {
  id: string;
  name: string;
  provider: DebridProviderId;
  full: boolean;
  /** an admin's account the owner may use (a grant) */
  shared: boolean;
  capacity: Pick<DebridAccount, "addonCount" | "maxAddons"> | null;
}

/** Usable accounts in server order, with usage from the caller's accounts list. */
export function pickerAccounts(
  usable: readonly UsableAccount[],
  accounts: readonly DebridAccount[],
): PickerAccount[] {
  return usable.map((u) => {
    const known = accounts.find((a) => a.id === u.id);
    return {
      id: u.id,
      name: u.name,
      provider: u.provider,
      full: known ? isFull(known) : u.full,
      shared: u.access === "granted",
      capacity: known ? { addonCount: known.addonCount, maxAddons: known.maxAddons } : null,
    };
  });
}

export interface PickerChoice extends AccountChoice {
  shared: boolean;
}

/** What an account-picker row shows (see accountChoice; no counts for shared accounts). */
export function pickerChoice(account: PickerAccount, currentAccountId?: string): PickerChoice {
  if (account.capacity) {
    const choice = accountChoice({ ...account, ...account.capacity }, currentAccountId);
    return { ...choice, shared: account.shared };
  }
  const label = PROVIDER_LABELS[account.provider];
  const disabled = account.full && account.id !== currentAccountId;
  return {
    title: account.name,
    provider: account.name.toLowerCase().includes(label.toLowerCase()) ? null : label,
    usage: account.full ? "Full" : "Has room",
    disabled,
    shared: account.shared,
  };
}

export function firstAvailablePicker(accounts: readonly PickerAccount[]): PickerAccount | null {
  return accounts.find((a) => !a.full) ?? null;
}

export type AccountMode = "existing" | "new";

export interface NewAddonFormValues {
  recipient: string;
  name: string;
  templateId: string | null;
  accountMode: AccountMode;
  debridAccountId: string;
  newProvider: DebridProviderId;
  newApiKey: string;
  /** optional; the server defaults to "<recipient> · <provider>" */
  newAccountName: string;
}

/**
 * Map the new-addon form to the API body: exactly one of debridAccountId / newAccount.
 * `ownerUserId` (admins creating for someone else) is sent only when given.
 */
export function toCreateAddonInput(v: NewAddonFormValues, ownerUserId?: string): CreateAddonInput {
  const base = {
    recipient: v.recipient,
    name: v.name,
    templateId: v.templateId,
    ...(ownerUserId ? { ownerUserId } : {}),
  };
  if (v.accountMode === "existing") return { ...base, debridAccountId: v.debridAccountId };
  const name = v.newAccountName.trim();
  return {
    ...base,
    newAccount: {
      provider: v.newProvider,
      apiKey: v.newApiKey,
      ...(name ? { name } : {}),
    },
  };
}

/** Placeholder for the optional account name, mirroring the server's default. */
export function defaultAccountName(recipient: string, provider: DebridProviderId): string {
  const who = recipient.trim() || "Name";
  return `${who} · ${PROVIDER_LABELS[provider]}`;
}

export interface AccountFormValues {
  name: string;
  provider: DebridProviderId;
  apiKey: string;
  /** only sent for shareable services; others have a fixed number per key */
  maxAddons: number;
}

/** Add-account body: the limit is only sent for shareable services (TorBox). */
export function toCreateAccountInput(v: AccountFormValues): CreateAccountInput {
  const base = { name: v.name, provider: v.provider, apiKey: v.apiKey };
  return isShareable(v.provider) ? { ...base, maxAddons: v.maxAddons } : base;
}

/**
 * Edit-account body with only what changed. A blank key keeps the stored one; the limit is
 * only sent for shareable services.
 */
export function toUpdateAccountInput(
  account: Pick<DebridAccount, "name" | "provider" | "maxAddons">,
  v: Pick<AccountFormValues, "name" | "apiKey" | "maxAddons">,
): UpdateAccountInput {
  const out: UpdateAccountInput = {};
  const name = v.name.trim();
  if (name !== account.name) out.name = name;
  const key = v.apiKey.trim();
  if (key !== "") out.apiKey = key;
  if (isShareable(account.provider) && v.maxAddons !== account.maxAddons) {
    out.maxAddons = v.maxAddons;
  }
  return out;
}
