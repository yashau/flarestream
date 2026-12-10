/**
 * Library clean-up API (admin): /api/accounts/:id/cleanup. Only torrents FlareStream itself
 * added to the account by playback are ever listed or removed.
 */
import { z } from "zod";

/**
 * - unwatched: added by FlareStream and not played for the account's `days`
 * - all-added: everything FlareStream added that is still in the account
 * - stale: FlareStream's downloads still unfinished after STALE_DOWNLOAD_HOURS (each holds a
 *   TorBox download slot)
 */
export const CLEANUP_MODES = ["unwatched", "all-added", "stale"] as const;
export type CleanupMode = (typeof CLEANUP_MODES)[number];

/** an unfinished download this old counts as stale */
export const STALE_DOWNLOAD_HOURS = 24;
export const CLEANUP_DAYS_DEFAULT = 14;
export const CLEANUP_DAYS_MAX = 365;

/** GET/PUT /api/accounts/:id/cleanup/settings */
export const cleanupSettingSchema = z.object({
  enabled: z.boolean(),
  days: z.number().int().min(1).max(CLEANUP_DAYS_MAX),
});
export type CleanupSetting = z.infer<typeof cleanupSettingSchema>;

export interface CleanupEntry {
  /** provider torrent id */
  itemId: string;
  hash: string;
  /** release name FlareStream played */
  title: string | null;
  /** name in the debrid account */
  name: string;
  addedAt: string;
  playedAt: string;
  finished: boolean;
}

/** GET /api/accounts/:id/cleanup?mode= — dry run: what would be removed now */
export interface CleanupPreview {
  mode: CleanupMode;
  entries: CleanupEntry[];
}

/** POST /api/accounts/:id/cleanup body: removes the previewed entries still eligible */
export const cleanupRunSchema = z.object({
  mode: z.enum(CLEANUP_MODES),
  itemIds: z.array(z.string().min(1).max(64)).min(1).max(1000),
});
export type CleanupRunInput = z.infer<typeof cleanupRunSchema>;

export interface CleanupRunResult {
  removed: CleanupEntry[];
  failed: { itemId: string; error: string }[];
}
