import type { DebridProviderId } from "@shared/api.ts";
import type { AccountRecord, AddonRecord, Repo } from "../db/repo.ts";
import { decryptSecret } from "../lib/crypto.ts";
import { errorMessage, type AppEnv } from "../lib/env.ts";

export interface OpenAccount {
  id: string;
  provider: DebridProviderId;
  apiKey: string;
}

type Opened = { ok: true; account: OpenAccount } | { ok: false; message: string };

/** Load a debrid account and decrypt its key. Error messages never contain the key. */
export async function openAccount(env: AppEnv, repo: Repo, accountId: string): Promise<Opened> {
  return decrypt(env, await repo.getAccount(accountId));
}

/** an addon's account is not one its owner may use (grant revoked, owner disabled) */
export const ACCOUNT_NOT_USABLE = "debrid account not available to this addon's owner";

/**
 * An addon's debrid account, opened, when the addon's owner may use it right now: they are
 * enabled and own it or hold a grant for it (checked on every request, so a revoked grant
 * stops the addon at once).
 */
export async function openAddonAccount(
  env: AppEnv,
  repo: Repo,
  addon: Pick<AddonRecord, "ownerUserId" | "debridAccountId">,
): Promise<Opened> {
  const acc = await repo.getUsableAccount(addon.ownerUserId, addon.debridAccountId);
  if (!acc && (await repo.getAccount(addon.debridAccountId))) {
    return { ok: false, message: ACCOUNT_NOT_USABLE };
  }
  return decrypt(env, acc);
}

async function decrypt(env: AppEnv, acc: AccountRecord | null): Promise<Opened> {
  if (!acc) return { ok: false, message: "debrid account not found" };
  try {
    const apiKey = await decryptSecret(acc.apiKeyEnc, env.ENCRYPTION_KEY);
    return { ok: true, account: { id: acc.id, provider: acc.provider, apiKey } };
  } catch (err) {
    return { ok: false, message: `could not decrypt debrid key: ${errorMessage(err)}` };
  }
}
