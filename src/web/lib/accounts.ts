/** Debrid account capacity helpers for the UI. Pure. */
import type {
  CreateAccountInput,
  CreateAddonInput,
  DebridAccount,
  DebridProviderId,
  UpdateAccountInput,
} from "@shared/api.ts";
import { PROVIDER_LABELS } from "./providers.ts";

type Capacity = Pick<DebridAccount, "provider" | "addonCount" | "maxAddons">;

/** No room for another addon. */
export function isFull(account: Capacity): boolean {
  return account.addonCount >= account.maxAddons;
}

/** "2 / 5 people" for TorBox; Real-Debrid keys always serve exactly one person. */
export function usageLabel(account: Capacity): string {
  if (account.provider === "realdebrid") {
    return account.addonCount > 0 ? "In use · 1 person per key" : "Free · 1 person per key";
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
    usage: disabled && account.provider === "torbox" ? `Full · ${usage}` : usage,
    disabled,
  };
}

/** First account with room, or null when none (the form then defaults to "their own key"). */
export function firstAvailableAccount<T extends Capacity & { id: string }>(
  accounts: T[],
): T | null {
  return accounts.find((a) => !isFull(a)) ?? null;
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

/** Map the new-addon form to the API body: exactly one of debridAccountId / newAccount. */
export function toCreateAddonInput(v: NewAddonFormValues): CreateAddonInput {
  const base = { recipient: v.recipient, name: v.name, templateId: v.templateId };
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
  const who = recipient.trim() || "Recipient";
  return `${who} · ${PROVIDER_LABELS[provider]}`;
}

export interface AccountFormValues {
  name: string;
  provider: DebridProviderId;
  apiKey: string;
  /** only sent for TorBox; Real-Debrid is always 1 */
  maxAddons: number;
}

/** Add-account body: the limit is TorBox-only, so it is left out for Real-Debrid. */
export function toCreateAccountInput(v: AccountFormValues): CreateAccountInput {
  const base = { name: v.name, provider: v.provider, apiKey: v.apiKey };
  return v.provider === "torbox" ? { ...base, maxAddons: v.maxAddons } : base;
}

/**
 * Edit-account body with only what changed. A blank key keeps the stored one; the limit is
 * only sent for TorBox.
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
  if (account.provider === "torbox" && v.maxAddons !== account.maxAddons) {
    out.maxAddons = v.maxAddons;
  }
  return out;
}
