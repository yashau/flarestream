/**
 * Debrid account records and their addon capacity (maxAddons), shared by the account and
 * addon routes.
 */
import { REALDEBRID_MAX_ADDONS, type DebridProviderId } from "@shared/api.ts";
import type { AccountRecord, Repo } from "../db/repo.ts";
import { PROVIDER_NAMES } from "../debrid/common.ts";
import { encryptSecret, newId } from "../lib/crypto.ts";

/** maxAddons for a new account when none is given (TorBox; Real-Debrid is always 1). */
export const DEFAULT_MAX_ADDONS = 1;

export function initialMaxAddons(provider: DebridProviderId, requested?: number): number {
  if (provider === "realdebrid") return REALDEBRID_MAX_ADDONS;
  return requested ?? DEFAULT_MAX_ADDONS;
}

/** e.g. "Alice · TorBox" */
export function defaultAccountName(recipient: string, provider: DebridProviderId): string {
  return `${recipient} · ${PROVIDER_NAMES[provider]}`;
}

/** Builds a new account record with the key encrypted (throws EncryptionKeyError). */
export async function sealNewAccount(
  input: {
    name: string;
    provider: DebridProviderId;
    apiKey: string;
    maxAddons: number;
    ownerUserId: string;
  },
  encryptionKey: string | undefined,
  createdAt: string,
): Promise<AccountRecord> {
  return {
    id: newId(),
    name: input.name,
    provider: input.provider,
    apiKeyEnc: await encryptSecret(input.apiKey, encryptionKey),
    keyHint: input.apiKey.slice(-4),
    createdAt,
    maxAddons: input.maxAddons,
    ownerUserId: input.ownerUserId,
  };
}

export function accountFullMessage(name: string, used: number, max: number): string {
  return `${name} is full (${used}/${max} addons). Raise its limit or give this person their own key.`;
}

/**
 * Why an addon could not be put on `accountId` after the repo refused the write:
 * the account is gone (400) or it is full (409).
 */
export async function capacityRefusal(
  repo: Repo,
  accountId: string,
): Promise<{ status: 400 | 409; message: string }> {
  const acc = await repo.getAccount(accountId);
  if (!acc) return { status: 400, message: "unknown debrid account" };
  const used = await repo.countAddonsUsingAccount(accountId);
  return { status: 409, message: accountFullMessage(acc.name, used, acc.maxAddons) };
}
