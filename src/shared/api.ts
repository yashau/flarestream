/**
 * Admin API contract (/api/*, behind Cloudflare Access).
 * Request bodies are zod schemas (validated by the Worker, reused by UI forms);
 * responses are plain TS types. Extend additively.
 */
import { z } from "zod";
import { filterProfileSchema, type FilterProfile } from "./filters.ts";

export const DEBRID_PROVIDERS = ["torbox", "realdebrid"] as const;
export type DebridProviderId = (typeof DEBRID_PROVIDERS)[number];

export const EVENT_KINDS = ["manifest", "search", "play", "error"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export interface ApiError {
  error: string;
  /** zod issues for 400s */
  issues?: unknown;
}

// ---------- Debrid accounts ----------

export interface DebridAccount {
  id: string;
  name: string;
  provider: DebridProviderId;
  /** last 4 chars of the API key, for recognition only */
  keyHint: string;
  createdAt: string;
  /** number of addons using this account */
  addonCount: number;
}

export const createAccountSchema = z.object({
  name: z.string().trim().min(1).max(60),
  provider: z.enum(DEBRID_PROVIDERS),
  apiKey: z.string().trim().min(8).max(200),
});
export type CreateAccountInput = z.infer<typeof createAccountSchema>;

export interface AccountTestResult {
  ok: boolean;
  /** e.g. "pro plan, expires 2027-01-01" or the error message */
  detail: string;
}

// ---------- Templates (filter presets) ----------

export interface Template {
  /** built-in presets use "preset:<slug>" ids and cannot be edited/deleted */
  id: string;
  name: string;
  description: string;
  filters: FilterProfile;
  builtin: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export const templateInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300),
  filters: filterProfileSchema,
});
export type TemplateInput = z.infer<typeof templateInputSchema>;

// ---------- Addons (one per person) ----------

export interface AddonSummaryStats {
  installs: number;
  searches: number;
  plays: number;
  errors: number;
}

export interface Addon {
  id: string;
  /** display name shown in Stremio/Nuvio, e.g. "FlareStream" */
  name: string;
  /** who this addon is for, e.g. "Alice" */
  recipient: string;
  note: string;
  enabled: boolean;
  debridAccountId: string;
  /** template the filters were created from (informational; filters are copied) */
  templateId: string | null;
  filters: FilterProfile;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string | null;
  /** https://host/u/<token>/manifest.json */
  manifestUrl: string;
  /** stremio://host/u/<token>/manifest.json */
  stremioUrl: string;
  /** https://host/u/<token> — public install page to send to the recipient */
  pageUrl: string;
  /** last 30 days */
  stats: AddonSummaryStats;
}

export const createAddonSchema = z.object({
  name: z.string().trim().min(1).max(40).default("FlareStream"),
  recipient: z.string().trim().min(1).max(60),
  note: z.string().trim().max(300).default(""),
  debridAccountId: z.string().min(1),
  /** copy filters from this template; ignored when `filters` is given */
  templateId: z.string().min(1).nullable().default(null),
  filters: filterProfileSchema.optional(),
});
export type CreateAddonInput = z.input<typeof createAddonSchema>;

export const updateAddonSchema = z
  .object({
    name: z.string().trim().min(1).max(40),
    recipient: z.string().trim().min(1).max(60),
    note: z.string().trim().max(300),
    enabled: z.boolean(),
    debridAccountId: z.string().min(1),
    templateId: z.string().min(1).nullable(),
    filters: filterProfileSchema,
  })
  .partial();
export type UpdateAddonInput = z.infer<typeof updateAddonSchema>;

// ---------- Stats ----------

export interface DailyStat {
  /** YYYY-MM-DD (UTC) */
  date: string;
  searches: number;
  plays: number;
  errors: number;
}

export interface PlayEvent {
  at: string;
  mediaType: "movie" | "series";
  /** e.g. "tt0903747" */
  imdbId: string | null;
  title: string | null;
  season: number | null;
  episode: number | null;
  /** release name that was played */
  release: string | null;
}

export interface AddonStats {
  addonId: string;
  days: number;
  totals: AddonSummaryStats;
  daily: DailyStat[];
  recentPlays: PlayEvent[];
  recentErrors: { at: string; detail: string }[];
}

// ---------- Instance ----------

export interface IntegrationStatus {
  configured: boolean;
  /** null = not tested */
  ok: boolean | null;
  detail: string;
}

export interface InstanceInfo {
  /** email of the Cloudflare Access user making the request */
  user: string;
  integrations: {
    tmdb: IntegrationStatus;
    imdb: IntegrationStatus;
    prowlarr: IntegrationStatus;
  };
}

// ---------- Preview (what a given addon would return) ----------

export interface PreviewStream {
  name: string;
  description: string;
  cached: boolean | null;
  release: string;
  sizeBytes: number | null;
}

export interface PreviewResult {
  /** e.g. "tt0903747:1:2" */
  id: string;
  title: string | null;
  tookMs: number;
  /** candidates before filtering */
  totalFound: number;
  streams: PreviewStream[];
}
