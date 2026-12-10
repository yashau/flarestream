/**
 * Repository contract over D1. Routes depend on this interface only, so they can be tested
 * against the in-memory implementation (memory-repo.ts). Timestamps are ISO-8601 UTC strings.
 */
import type {
  AddonSummaryStats,
  DailyStat,
  DebridProviderId,
  EventKind,
  PlayEvent,
} from "@shared/api.ts";
import type { DeviceStore } from "./device-store.ts";
import type { LearnedStore } from "./learned-store.ts";
import type { LibraryStore } from "./library-store.ts";
import type { PackPinStore } from "./pack-pin-store.ts";
import type { SourceStore } from "./source-store.ts";
import type { UserStore } from "./user-store.ts";
import { upgradeStoredBrowse } from "@shared/browse.ts";
import { DEFAULT_FILTERS, filterProfileSchema, type FilterProfile } from "@shared/filters.ts";

export interface AccountRecord {
  id: string;
  name: string;
  provider: DebridProviderId;
  /** AES-GCM ciphertext, see lib/crypto.ts */
  apiKeyEnc: string;
  keyHint: string;
  createdAt: string;
  /** how many addons may use this account (>= 1) */
  maxAddons: number;
  /** users.id; set on insert, never changed */
  ownerUserId: string;
}

export interface TemplateRecord {
  id: string;
  name: string;
  description: string;
  filters: FilterProfile;
  createdAt: string;
  updatedAt: string;
  /** users.id; set on insert, never changed */
  ownerUserId: string;
  /** the template new users get a copy of (written by setDefaultTemplate only) */
  isDefault: boolean;
}

export interface AddonRecord {
  id: string;
  token: string;
  name: string;
  recipient: string;
  note: string;
  enabled: boolean;
  debridAccountId: string;
  templateId: string | null;
  filters: FilterProfile;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string | null;
  /** users.id; set on insert, never changed */
  ownerUserId: string;
  /**
   * Read with the addon by getAddonByToken only (no extra query): changes whenever a
   * configured source is added, edited (config, secret, enabled, order) or removed, so the
   * stream-pool cache key (pool-cache.ts) moves on. Never written.
   */
  sourcesStamp?: string | null;
}

export interface EventInput {
  addonId: string;
  kind: EventKind;
  at: string;
  mediaType?: "movie" | "series" | null;
  imdbId?: string | null;
  title?: string | null;
  season?: number | null;
  episode?: number | null;
  detail?: string | null;
}

export interface Repo
  extends SourceStore, LearnedStore, PackPinStore, LibraryStore, DeviceStore, UserStore {
  listAccounts(): Promise<(AccountRecord & { addonCount: number })[]>;
  getAccount(id: string): Promise<AccountRecord | null>;
  /**
   * The account when an addon of `userId` may use it right now (one query, on every stream
   * request): the user is enabled and owns the account, holds a grant for it, or is the root
   * admin (BOOTSTRAP_USER_ID), who may use every account. Else null.
   */
  getUsableAccount(userId: string, accountId: string): Promise<AccountRecord | null>;
  insertAccount(rec: AccountRecord): Promise<void>;
  /**
   * Writes name, key and maxAddons in one statement that only applies while the account's
   * addon count is <= the new maxAddons. False when it does not exist or that check fails.
   */
  updateAccount(rec: AccountRecord): Promise<boolean>;
  /** false when it did not exist */
  deleteAccount(id: string): Promise<boolean>;
  countAddonsUsingAccount(id: string): Promise<number>;

  listTemplates(): Promise<TemplateRecord[]>;
  getTemplate(id: string): Promise<TemplateRecord | null>;
  insertTemplate(rec: TemplateRecord): Promise<void>;
  updateTemplate(rec: TemplateRecord): Promise<boolean>;
  deleteTemplate(id: string): Promise<boolean>;
  /** marks `id` as the default template and clears the mark everywhere else (null: none) */
  setDefaultTemplate(id: string | null): Promise<void>;

  listAddons(): Promise<AddonRecord[]>;
  getAddon(id: string): Promise<AddonRecord | null>;
  getAddonByToken(token: string): Promise<AddonRecord | null>;
  /**
   * Inserts only while the addon's account has room (addon count < maxAddons), checked in the
   * same statement. False when the account is full or does not exist.
   */
  insertAddon(rec: AddonRecord): Promise<boolean>;
  /**
   * Inserts a new account and its first addon in one transaction (both or neither).
   * Throws when either write fails.
   */
  insertAccountWithAddon(account: AccountRecord, addon: AddonRecord): Promise<void>;
  /**
   * Writes every mutable column of the record. Moving the addon to another account only
   * applies while that account has room (checked in the same statement). False when the
   * addon does not exist or the target account is full / missing.
   */
  updateAddon(rec: AddonRecord): Promise<boolean>;
  /** also removes its events, pack pins and devices */
  deleteAddon(id: string): Promise<boolean>;
  touchAddon(id: string, at: string): Promise<void>;

  insertEvent(ev: EventInput): Promise<void>;
  /** counts since `since`, per addon (all addons, or one when addonId is given) */
  summaryStats(since: string, addonId?: string): Promise<Map<string, AddonSummaryStats>>;
  /** events of one kind for one addon with `at` >= `since` */
  countEvents(addonId: string, kind: EventKind, since: string): Promise<number>;
  /** only days that have events, ascending */
  dailyStats(addonId: string, since: string): Promise<DailyStat[]>;
  recentPlays(addonId: string, limit: number): Promise<PlayEvent[]>;
  recentErrors(addonId: string, limit: number): Promise<{ at: string; detail: string }[]>;
  /** retention: deletes events with `at` before `before`; returns how many were deleted */
  deleteEventsBefore(before: string): Promise<number>;

  /**
   * Remembers a hash whose playback failed. A repeat keeps the later `until` (and the reason
   * that goes with it), so a short "failed" never shortens an earlier "blocked".
   */
  recordFailedHash(rec: FailedHashRecord): Promise<void>;
  /** the subset of `hashes` (lowercase hex) still marked failed at `now` */
  failedHashes(hashes: string[], now: string): Promise<Set<string>>;
  /** retention: deletes marks that expired before `now`; returns how many were deleted */
  deleteExpiredFailedHashes(now: string): Promise<number>;
}

export interface FailedHashRecord {
  /** 40-char lowercase hex info hash */
  hash: string;
  /** the ResolveErrorCode that caused it, e.g. "failed" or "blocked" */
  reason: string;
  /** hidden until this time (ISO-8601 UTC) */
  until: string;
  /** when it was recorded */
  at: string;
}

export const EMPTY_SUMMARY: AddonSummaryStats = { installs: 0, searches: 0, plays: 0, errors: 0 };

/**
 * Parse a stored FilterProfile. Missing keys (profiles saved before a field was added to the
 * contract) fall back to DEFAULT_FILTERS; retired values read as today's (upgradeStoredBrowse); an
 * unreadable profile becomes DEFAULT_FILTERS.
 */
export function parseFilters(json: string): FilterProfile {
  try {
    const raw: unknown = JSON.parse(json);
    if (typeof raw !== "object" || raw === null) return DEFAULT_FILTERS;
    const stored = raw as Record<string, unknown>;
    const browse = "browse" in stored ? { browse: upgradeStoredBrowse(stored.browse) } : {};
    const parsed = filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, ...stored, ...browse });
    return parsed.success ? parsed.data : DEFAULT_FILTERS;
  } catch {
    return DEFAULT_FILTERS;
  }
}
