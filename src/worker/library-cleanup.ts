/**
 * Library clean-up: removes torrents FlareStream itself added to a debrid account by playback
 * (recorded by the play route in table library_added), never anything else.
 *
 * A recorded torrent is only removed while the account still holds that very torrent id with
 * the recorded hash; a recorded torrent the account no longer has is just forgotten. Modes
 * (src/shared/library-cleanup.ts): unwatched (not played for N days; the opt-in daily run),
 * all-added, stale (unfinished after STALE_DOWNLOAD_HOURS: frees TorBox download slots).
 * The admin preview is a dry run; a run removes only the previewed ids still eligible.
 */
import {
  STALE_DOWNLOAD_HOURS,
  type CleanupEntry,
  type CleanupMode,
  type CleanupRunResult,
} from "@shared/library-cleanup.ts";
import type { Repo } from "./db/repo.ts";
import type { LibraryAdmin } from "./debrid/library-admin.ts";
import { errorMessage } from "./lib/env.ts";

const DAY_MS = 86_400_000;

export interface CleanupPlan {
  entries: CleanupEntry[];
  /** recorded torrents the account no longer holds (forgotten by a run) */
  gone: string[];
}

export interface CleanupInput {
  repo: Repo;
  accountId: string;
  admin: LibraryAdmin;
  mode: CleanupMode;
  /** unwatched: days without a play */
  days: number;
  nowMs: number;
}

export async function planCleanup(input: CleanupInput): Promise<CleanupPlan> {
  const { repo, accountId, admin, mode, days, nowMs } = input;
  const recorded = await repo.listLibraryAdds(accountId);
  if (recorded.length === 0) return { entries: [], gone: [] };
  const held = new Map((await admin.list()).map((t) => [t.id, t]));
  const unplayedBefore = new Date(nowMs - days * DAY_MS).toISOString();
  const staleBefore = new Date(nowMs - STALE_DOWNLOAD_HOURS * 3_600_000).toISOString();
  const entries: CleanupEntry[] = [];
  const gone: string[] = [];
  for (const r of recorded) {
    const t = held.get(r.itemId);
    // the id now holds another torrent, or nothing: not ours to remove
    if (!t || t.hash !== r.hash) {
      gone.push(r.itemId);
      continue;
    }
    const eligible =
      mode === "all-added" ||
      (mode === "unwatched" && r.playedAt < unplayedBefore) ||
      (mode === "stale" && !t.finished && r.addedAt < staleBefore);
    if (!eligible) continue;
    entries.push({
      itemId: r.itemId,
      hash: r.hash,
      title: r.title,
      name: t.name,
      addedAt: r.addedAt,
      playedAt: r.playedAt,
      finished: t.finished,
    });
  }
  return { entries, gone };
}

/**
 * Plans again and removes the eligible entries (only those in `only`, when given: the ids
 * the admin confirmed). Each removed torrent's record is dropped; failures are reported.
 */
export async function runCleanup(
  input: CleanupInput,
  only?: ReadonlySet<string>,
): Promise<CleanupRunResult> {
  const plan = await planCleanup(input);
  await input.repo.forgetLibraryAdds(input.accountId, plan.gone);
  const removed: CleanupEntry[] = [];
  const failed: CleanupRunResult["failed"] = [];
  for (const e of plan.entries) {
    if (only && !only.has(e.itemId)) continue;
    try {
      await input.admin.remove(e.itemId);
      removed.push(e);
    } catch (err) {
      failed.push({ itemId: e.itemId, error: errorMessage(err) });
    }
  }
  await input.repo.forgetLibraryAdds(
    input.accountId,
    removed.map((e) => e.itemId),
  );
  return { removed, failed };
}

/** The daily run: "unwatched" for every account that switched the clean-up on. */
export async function runAutoCleanup(
  repo: Repo,
  nowMs: number,
  open: (accountId: string) => Promise<LibraryAdmin | null>,
): Promise<number> {
  let total = 0;
  for (const s of await repo.listCleanupAccounts()) {
    try {
      const admin = await open(s.accountId);
      if (!admin) continue;
      const out = await runCleanup({
        repo,
        accountId: s.accountId,
        admin,
        mode: "unwatched",
        days: s.days,
        nowMs,
      });
      total += out.removed.length;
      console.log(
        `library clean-up: account ${s.accountId}: removed ${out.removed.length}, failed ${out.failed.length}`,
      );
    } catch (err) {
      console.error(`library clean-up: account ${s.accountId} failed: ${errorMessage(err)}`);
    }
  }
  return total;
}
