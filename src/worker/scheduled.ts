/**
 * Scheduled work (cron triggers, see cloudflare.config.ts): daily retention, frequent source imports.
 */
import type { Repo } from "./db/repo.ts";
import type { SourceKind } from "@shared/sources.ts";
import { deployScoped } from "./lib/deploy-cache.ts";
import type { AppEnv } from "./lib/env.ts";
import { runSourceImports, type SourceImporter } from "./sources/importers.ts";
import { createLibraryAdmin, type LibraryAdmin } from "./debrid/library-admin.ts";
import { debridCapabilities } from "./debrid/registry.ts";
import { runAutoCleanup } from "./library-cleanup.ts";
import { openAccount } from "./routes/debrid-account.ts";
import { DEVICE_RETENTION_DAYS } from "./routes/devices.ts";
import { pinSince } from "./pack-pin.ts";
import { LEARNED_RETENTION_DAYS } from "./sources/learned.ts";
import type { Warmup } from "./warmup.ts";
import { syncAccessPolicy, type AccessFetch } from "./auth/access-sync.ts";

/** usage events older than this are deleted */
export const EVENT_RETENTION_DAYS = 180;
const DAY_MS = 86_400_000;

/**
 * Deletes events older than EVENT_RETENTION_DAYS before `nowMs`, expired failed-hash marks,
 * learned hashes not seen for LEARNED_RETENTION_DAYS, pack pins older than PACK_PIN_TTL_DAYS and
 * addon devices not seen for DEVICE_RETENTION_DAYS.
 * Returns the number of events deleted.
 */
export async function runRetention(repo: Repo, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - EVENT_RETENTION_DAYS * DAY_MS).toISOString();
  const deleted = await repo.deleteEventsBefore(cutoff);
  console.log(`retention: deleted ${deleted} events before ${cutoff}`);
  const now = new Date(nowMs).toISOString();
  const expired = await repo.deleteExpiredFailedHashes(now);
  console.log(`retention: deleted ${expired} expired failed-hash marks`);
  const learnedCutoff = new Date(nowMs - LEARNED_RETENTION_DAYS * DAY_MS).toISOString();
  const forgotten = await repo.deleteLearnedBefore(learnedCutoff);
  console.log(`retention: deleted ${forgotten} learned hashes not seen since ${learnedCutoff}`);
  const pinCutoff = pinSince(nowMs);
  const unpinned = await repo.deletePackPinsBefore(pinCutoff);
  console.log(`retention: deleted ${unpinned} pack pins last played before ${pinCutoff}`);
  const deviceCutoff = new Date(nowMs - DEVICE_RETENTION_DAYS * DAY_MS).toISOString();
  const pruned = await repo.deleteDevicesBefore(deviceCutoff);
  console.log(`retention: deleted ${pruned} addon devices not seen since ${deviceCutoff}`);
  return deleted;
}

/** cron expressions (must match cloudflare.config.ts) */
export const DAILY_CRON = "17 3 * * *";
export const IMPORT_CRON = "*/15 * * * *";

/**
 * Dispatches a cron event: every one first warms the deploy's caches (`warmup`, warmup.ts);
 * then the frequent one runs source imports, anything else the daily retention and the opt-in
 * library clean-up (library-cleanup.ts), after reconciling the Access policy with the users
 * (auth/access-sync.ts: fixes drift and failed syncs). The env is scoped to the deployed
 * version first, like a request's (lib/deploy-cache.ts).
 */
export async function runScheduled(
  cron: string,
  workerEnv: AppEnv,
  repo: Repo,
  nowMs: number,
  importers?: Partial<Record<SourceKind, SourceImporter>>,
  openLibrary: (accountId: string) => Promise<LibraryAdmin | null> = (id) =>
    openLibraryAdmin(deployScoped(workerEnv), repo, id),
  warmup?: Warmup,
  accessFetch: AccessFetch = (input, init) => fetch(input, init),
): Promise<void> {
  const env = deployScoped(workerEnv);
  // fallback for a deploy nobody warmed (warmup.ts): one KV read when it is warm
  if (warmup) await warmup(env);
  if (cron === IMPORT_CRON) {
    await runSourceImports({ env, repo, now: nowMs }, importers);
    return;
  }
  // never throws (a failure is logged and shown in the users page)
  await syncAccessPolicy(env, repo, { fetch: accessFetch, now: nowMs });
  await runRetention(repo, nowMs);
  await runAutoCleanup(repo, nowMs, openLibrary);
}

/** the account's library, or null when it is gone, its key can't be decrypted or its service has no clean-up */
export async function openLibraryAdmin(
  env: AppEnv,
  repo: Repo,
  accountId: string,
): Promise<LibraryAdmin | null> {
  const opened = await openAccount(env, repo, accountId);
  if (!opened.ok || !debridCapabilities(opened.account.provider).libraryCleanup) return null;
  return createLibraryAdmin(opened.account.provider, opened.account.apiKey);
}
