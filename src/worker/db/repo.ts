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
import { DEFAULT_FILTERS, filterProfileSchema, type FilterProfile } from "@shared/filters.ts";

export interface AccountRecord {
  id: string;
  name: string;
  provider: DebridProviderId;
  /** AES-GCM ciphertext, see lib/crypto.ts */
  apiKeyEnc: string;
  keyHint: string;
  createdAt: string;
}

export interface TemplateRecord {
  id: string;
  name: string;
  description: string;
  filters: FilterProfile;
  createdAt: string;
  updatedAt: string;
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

export interface Repo {
  listAccounts(): Promise<(AccountRecord & { addonCount: number })[]>;
  getAccount(id: string): Promise<AccountRecord | null>;
  insertAccount(rec: AccountRecord): Promise<void>;
  /** false when it did not exist */
  deleteAccount(id: string): Promise<boolean>;
  countAddonsUsingAccount(id: string): Promise<number>;

  listTemplates(): Promise<TemplateRecord[]>;
  getTemplate(id: string): Promise<TemplateRecord | null>;
  insertTemplate(rec: TemplateRecord): Promise<void>;
  updateTemplate(rec: TemplateRecord): Promise<boolean>;
  deleteTemplate(id: string): Promise<boolean>;

  listAddons(): Promise<AddonRecord[]>;
  getAddon(id: string): Promise<AddonRecord | null>;
  getAddonByToken(token: string): Promise<AddonRecord | null>;
  insertAddon(rec: AddonRecord): Promise<void>;
  /** writes every mutable column of the record */
  updateAddon(rec: AddonRecord): Promise<boolean>;
  /** also removes its events */
  deleteAddon(id: string): Promise<boolean>;
  touchAddon(id: string, at: string): Promise<void>;

  insertEvent(ev: EventInput): Promise<void>;
  /** counts since `since`, per addon (all addons, or one when addonId is given) */
  summaryStats(since: string, addonId?: string): Promise<Map<string, AddonSummaryStats>>;
  /** only days that have events, ascending */
  dailyStats(addonId: string, since: string): Promise<DailyStat[]>;
  recentPlays(addonId: string, limit: number): Promise<PlayEvent[]>;
  recentErrors(addonId: string, limit: number): Promise<{ at: string; detail: string }[]>;
  /** retention: deletes events with `at` before `before`; returns how many were deleted */
  deleteEventsBefore(before: string): Promise<number>;
}

export const EMPTY_SUMMARY: AddonSummaryStats = { installs: 0, searches: 0, plays: 0, errors: 0 };

/**
 * Parse a stored FilterProfile. Missing keys (profiles saved before a field was added to the
 * contract) fall back to DEFAULT_FILTERS; an unreadable profile becomes DEFAULT_FILTERS.
 */
export function parseFilters(json: string): FilterProfile {
  try {
    const raw: unknown = JSON.parse(json);
    if (typeof raw !== "object" || raw === null) return DEFAULT_FILTERS;
    const parsed = filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, ...raw });
    return parsed.success ? parsed.data : DEFAULT_FILTERS;
  } catch {
    return DEFAULT_FILTERS;
  }
}
