/**
 * Scheduled maintenance (daily cron trigger, see cloudflare.config.ts).
 */
import type { Repo } from "./db/repo.ts";

/** usage events older than this are deleted */
export const EVENT_RETENTION_DAYS = 180;
const DAY_MS = 86_400_000;

/** Deletes events older than EVENT_RETENTION_DAYS before `nowMs`. Returns the number deleted. */
export async function runRetention(repo: Repo, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - EVENT_RETENTION_DAYS * DAY_MS).toISOString();
  const deleted = await repo.deleteEventsBefore(cutoff);
  console.log(`retention: deleted ${deleted} events before ${cutoff}`);
  return deleted;
}
