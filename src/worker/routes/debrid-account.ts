import type { DebridProviderId } from "@shared/api.ts";
import type { Repo } from "../db/repo.ts";
import { decryptSecret } from "../lib/crypto.ts";
import { errorMessage, type AppEnv } from "../lib/env.ts";

export interface OpenAccount {
  id: string;
  provider: DebridProviderId;
  apiKey: string;
}

/** Load a debrid account and decrypt its key. Error messages never contain the key. */
export async function openAccount(
  env: AppEnv,
  repo: Repo,
  accountId: string,
): Promise<{ ok: true; account: OpenAccount } | { ok: false; message: string }> {
  const acc = await repo.getAccount(accountId);
  if (!acc) return { ok: false, message: "debrid account not found" };
  try {
    const apiKey = await decryptSecret(acc.apiKeyEnc, env.ENCRYPTION_KEY);
    return { ok: true, account: { id: acc.id, provider: acc.provider, apiKey } };
  } catch (err) {
    return { ok: false, message: `could not decrypt debrid key: ${errorMessage(err)}` };
  }
}
