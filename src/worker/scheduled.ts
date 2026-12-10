/**
 * Scheduled work (cron triggers, see cloudflare.config.ts): daily retention, frequent source imports.
 */
import type { Repo } from "./db/repo.ts";
import type { SourceKind } from "@shared/sources.ts";
import type { AppEnv } from "./lib/env.ts";
import { runSourceImports, type SourceImporter } from "./sources/importers.ts";
import { pinSince } from "./pack-pin.ts";
import { LEARNED_RETENTION_DAYS } from "./sources/learned.ts";

/** usage events older than this are deleted */
export const EVENT_RETENTION_DAYS = 180;
const DAY_MS = 86_400_000;

/**
 * Deletes events older than EVENT_RETENTION_DAYS before `nowMs`, expired failed-hash marks,
 * learned hashes not seen for LEARNED_RETENTION_DAYS and pack pins older than PACK_PIN_TTL_DAYS.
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
  return deleted;
}

/** cron expressions (must match cloudflare.config.ts) */
export const DAILY_CRON = "17 3 * * *";
export const IMPORT_CRON = "*/15 * * * *";

/** Dispatches a cron event: the frequent one runs source imports, anything else the daily retention. */
export async function runScheduled(
  cron: string,
  env: AppEnv,
  repo: Repo,
  nowMs: number,
  importers?: Partial<Record<SourceKind, SourceImporter>>,
): Promise<void> {
  if (cron === IMPORT_CRON) {
    await runSourceImports({ env, repo, now: nowMs }, importers);
    return;
  }
  await runRetention(repo, nowMs);
}
