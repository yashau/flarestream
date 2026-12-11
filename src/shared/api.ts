/**
 * Admin API contract (/api/*, behind Cloudflare Access).
 * Request bodies are zod schemas (validated by the Worker, reused by UI forms);
 * responses are plain TS types. Extend additively.
 */
import { z } from "zod";
import { BROWSE_TYPES, browseSettingsSchema } from "./browse.ts";
import { filterProfileSchema, type FilterProfile } from "./filters.ts";

// torrent sources (/api/sources): kinds, per-kind config schemas, DTOs
export * from "./sources.ts";
// users, roles, ownership (/api/me, /api/users): see users.ts
export * from "./users.ts";
import type { OwnerRef } from "./users.ts";

// debrid services: ids, descriptors, capabilities (see debrid-providers.ts)
export * from "./debrid-providers.ts";
import { DEBRID_PROVIDERS, debridInfo, type DebridProviderId } from "./debrid-providers.ts";

export const EVENT_KINDS = ["manifest", "search", "play", "error", "queued"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export interface ApiError {
  error: string;
  /** zod issues for 400s */
  issues?: unknown;
  /** machine-readable reason, e.g. NO_ACCESS_CODE / ADMIN_ONLY_CODE (users.ts) */
  code?: string;
  /** NO_ACCESS_CODE only: the email Access signed in (so the UI can say who is refused) */
  email?: string;
}

/**
 * Optional on create bodies (addons, templates, accounts): the user the new row belongs to.
 * Admins only (403 for a user naming anyone but themselves); default: the caller.
 */
const ownerUserIdSchema = z.string().min(1).max(100).optional();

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
  /**
   * How many addons may use this account: the service's fixed number per key when its
   * descriptor has one (Real-Debrid: 1), else an owner-set number (default 1), editable via PATCH.
   */
  maxAddons: number;
  /** owning user's id (always sent by this Worker; optional only for older fixtures) */
  ownerUserId?: string;
  owner?: OwnerRef;
  /** admins: ids of the users this account is granted to; [] when the caller is a user */
  grantedTo?: string[];
  /**
   * Owned by the root admin (User.root). Only the root may edit, re-key, test, clean up or
   * delete it, or grant / revoke it for anyone (PATCH /api/users/:id grants included); anyone
   * else gets 409 ROOT_PROTECTED_CODE. Lock those controls unless the caller is the root.
   */
  rootOwned?: boolean;
}

export const MAX_ADDONS_LIMIT = 100;

const accountNameSchema = z.string().trim().min(1).max(60);
const apiKeySchema = z.string().trim().min(8).max(200);
const maxAddonsSchema = z.number().int().min(1).max(MAX_ADDONS_LIMIT);

export const createAccountSchema = z
  .object({
    name: accountNameSchema,
    provider: z.enum(DEBRID_PROVIDERS),
    apiKey: apiKeySchema,
    /** owner-set, default 1; a service with a fixed number per key (descriptor maxAddons) accepts only that (400 otherwise) */
    maxAddons: maxAddonsSchema.optional(),
    ownerUserId: ownerUserIdSchema,
  })
  .superRefine((v, ctx) => {
    // services whose keys serve a fixed number of addons accept only that number
    const fixed = debridInfo(v.provider).maxAddons;
    if (fixed && v.maxAddons !== undefined && v.maxAddons !== fixed.fixed) {
      ctx.addIssue({ code: "custom", path: ["maxAddons"], message: fixed.reason });
    }
  });
export type CreateAccountInput = z.infer<typeof createAccountSchema>;

/** PATCH /api/accounts/:id body. */
export const updateAccountSchema = z
  .object({
    name: accountNameSchema,
    /** replaces the stored (encrypted) key */
    apiKey: apiKeySchema,
    /** 409 when below the account's addonCount; 400 when the service fixes it per key (descriptor maxAddons) and this differs */
    maxAddons: maxAddonsSchema,
  })
  .partial();
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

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
  /** owning user's id; null for builtins (always sent by this Worker) */
  ownerUserId?: string | null;
  owner?: OwnerRef | null;
  /** the template new users start with (a copy); admins set it on an admin's template */
  isDefault?: boolean;
}

export const templateInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300),
  filters: filterProfileSchema,
  /**
   * Admins only (403 otherwise), on a template an admin owns (400 otherwise): true makes it
   * the template new users get a copy of (clears the mark elsewhere). Absent: unchanged.
   */
  isDefault: z.boolean().optional(),
  /** POST only (PUT ignores it): see ownerUserIdSchema */
  ownerUserId: ownerUserIdSchema,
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
  /** owning user's id (always sent by this Worker) */
  ownerUserId?: string;
  owner?: OwnerRef;
  /**
   * false when the owner may no longer use debridAccountId (grant revoked, owner disabled):
   * the addon then answers with a "no account" notice instead of streams until it is moved.
   */
  accountUsable?: boolean;
}

/** A dedicated debrid account created together with an addon (POST /api/addons). */
export const newAccountSchema = z.object({
  provider: z.enum(DEBRID_PROVIDERS),
  apiKey: apiKeySchema,
  /** default "<recipient> · TorBox" / "<recipient> · Real-Debrid" */
  name: accountNameSchema.optional(),
});
export type NewAccountInput = z.infer<typeof newAccountSchema>;

export const ADDON_ACCOUNT_CHOICE_MESSAGE =
  "Pick an existing debrid account (debridAccountId) or add a new key (newAccount), not both";

export const createAddonSchema = z
  .object({
    name: z.string().trim().min(1).max(40).default("FlareStream"),
    recipient: z.string().trim().min(1).max(60),
    note: z.string().trim().max(300).default(""),
    /** exactly one of debridAccountId / newAccount */
    debridAccountId: z.string().min(1).optional(),
    /**
     * Creates a dedicated account (maxAddons 1; raise it later via PATCH for TorBox) and the
     * addon in one transaction: if the addon cannot be written, no account is left behind.
     */
    newAccount: newAccountSchema.optional(),
    /** copy filters from this template; ignored when `filters` is given */
    templateId: z.string().min(1).nullable().default(null),
    filters: filterProfileSchema.optional(),
    /**
     * see ownerUserIdSchema. debridAccountId must be that user's own account or one granted
     * to them; templateId must be a builtin or theirs (admins may use any template).
     */
    ownerUserId: ownerUserIdSchema,
  })
  .refine((v) => (v.debridAccountId === undefined) !== (v.newAccount === undefined), {
    path: ["debridAccountId"],
    message: ADDON_ACCOUNT_CHOICE_MESSAGE,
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
  /** uncached downloads this addon queued on TorBox within the window */
  queued: number;
  daily: DailyStat[];
  recentPlays: PlayEvent[];
  recentErrors: { at: string; detail: string }[];
}

// ---------- Devices ----------

/** devices not seen for this many days are forgotten (daily retention) */
export const DEVICE_RETENTION_DAYS = 90;

/** A device (client IP) that used an addon's URLs (GET /api/addons/:id/devices). */
export interface AddonDevice {
  /** as Cloudflare saw it (CF-Connecting-IP); IPv6 as-is */
  ip: string;
  firstSeen: string;
  lastSeen: string;
  /** requests to the addon's URLs: approximate, a lower bound (writes are coalesced per device) */
  requests: number;
  /** plays resolved for this device */
  plays: number;
  /** last User-Agent seen (truncated) */
  userAgent: string | null;
  /** ISO 3166-1 alpha-2 country code, from Cloudflare */
  country: string | null;
  city: string | null;
  asn: number | null;
  /** network operator name, from Cloudflare */
  asOrg: string | null;
}

/** GET /api/addons/:id/devices: newest first (lastSeen descending) */
export interface AddonDevices {
  addonId: string;
  devices: AddonDevice[];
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
    /** keyless (Cinemeta): always configured */
    imdb: IntegrationStatus;
    /** configured when the TVDB_API_KEY secret is set */
    tvdb: IntegrationStatus;
    /** MAL_CLIENT_ID (optional; anime rows fall back to a keyless source) */
    mal?: IntegrationStatus;
    /** FANART_API_KEY (optional; TMDB artwork otherwise) */
    fanart?: IntegrationStatus;
    /** MDBLIST_API_KEY (optional; list slots and ratings line; tested only when not paused) */
    mdblist?: IntegrationStatus;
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
  /** non-fatal problems while searching, e.g. "torznab:Jackett search failed: timeout" */
  warnings?: string[];
  /** with ?explain=1 (admins only): what became of every candidate */
  explain?: PreviewExplain;
  /** with ?timings=1 or ?explain=1 (admins only): how long each stage of the search took */
  timings?: PreviewTiming[];
  /**
   * with ?deadline=1 (admins only): the search ran under the stream route's deadline and this
   * is what a player got; true when it was cut short (the rest finishes in the background)
   */
  partial?: boolean;
}

/** One stage of a preview search, in the order it started. */
export interface PreviewTiming {
  /** "meta", "sources:list", "source:torznab:Jackett", "early/check:1", "full/rank", ... */
  stage: string;
  /** when it started, ms after the search began */
  atMs: number;
  /** how long it took (null: still running when the answer went out) */
  ms: number | null;
  /** counts and sizes, e.g. "500 hashes, 212 cached, 3412 files, ~1.2 MB" */
  detail: string | null;
}

/**
 * What became of one candidate in a preview search, in pipeline order:
 * - no-match: not the requested title / episode
 * - dropped: a filter rule (detail names it)
 * - prefilter-cap: not sent to the debrid cache check: better releases already fill the
 *   places the addon's own caps leave it, or the budget (detail: its place and which)
 * - no-hash: its info hash could not be resolved
 * - not-cached: the debrid service doesn't have it and the addon serves cached streams only
 * - twin: the same file / release as another stream (detail names it); a hidden backup
 * - pool-cap: not among the ranked pool's best by rank (detail says)
 * - failed: recently failed to play
 * - capped: passed everything, cut by the addon's maxResults / maxPerResolution
 * - shown: served
 */
export const PREVIEW_FATES = [
  "shown",
  "capped",
  "twin",
  "failed",
  "pool-cap",
  "not-cached",
  "dropped",
  "no-hash",
  "prefilter-cap",
  "no-match",
] as const;
export type PreviewFate = (typeof PREVIEW_FATES)[number];

export interface PreviewExplainRow {
  release: string;
  /** null: never resolved */
  infoHash: string | null;
  /** the sources that returned it */
  origins: string[];
  /** the whole torrent's size */
  sizeBytes: number | null;
  /** the file picked for the request, when the debrid check listed files */
  fileName: string | null;
  fileSizeBytes: number | null;
  /** parsed resolution ("2160p", "unknown"); null when never parsed (no match stage) */
  resolution: string | null;
  cached: boolean | null;
  inLibrary: boolean;
  fate: PreviewFate;
  /** why: the filter rule, the stream it is a twin of, the limit that cut it */
  detail: string | null;
  /** 1-based place in the ranked pool (twins not counted), when it was ranked */
  rank: number | null;
}

export interface PreviewExplain {
  /** at most PREVIEW_EXPLAIN_MAX_ROWS, in PREVIEW_FATES order then rank */
  rows: PreviewExplainRow[];
  /** candidates seen (one per info hash, or per unresolved result) */
  total: number;
  truncated: boolean;
}

/** bound on PreviewExplain.rows */
export const PREVIEW_EXPLAIN_MAX_ROWS = 400;

// ---------- Browse preview (the first items of one catalog for an addon) ----------

export const browsePreviewInputSchema = z.object({
  type: z.enum(BROWSE_TYPES),
  /** registry catalog id, e.g. "fs.tmdb.trending" or "fs.list.1" */
  catalog: z.string().min(1).max(80),
  /** Discover-only catalogs: the option (default: the first) */
  genre: z.string().max(100).optional(),
  /** search catalogs: the query */
  search: z.string().trim().max(200).optional(),
  /** unsaved settings to preview with (default: the addon's saved ones) */
  browse: browseSettingsSchema.optional(),
});
export type BrowsePreviewInput = z.infer<typeof browsePreviewInputSchema>;

export interface BrowsePreviewItem {
  id: string;
  name: string;
  poster: string | null;
  releaseInfo: string | null;
}

export interface BrowsePreviewResult {
  type: "movie" | "series";
  catalog: string;
  /** the row name in Stremio */
  name: string;
  /** null: the provider ran; else why the row is empty without asking it */
  skipped: string | null;
  tookMs: number;
  /** the first items (at most BROWSE_PREVIEW_LIMIT) */
  items: BrowsePreviewItem[];
  /** how many items the first page had */
  total: number;
  /** a provider failure, redacted */
  error?: string;
}

export const BROWSE_PREVIEW_LIMIT = 12;

/**
 * REST endpoints (all JSON; errors are non-2xx with ApiError body). Every route answers an
 * email without an enabled user with 403 { error: NO_ACCESS_ERROR, code: NO_ACCESS_CODE }
 * (users.ts). [admin] = admins only (403 code ADMIN_ONLY_CODE for users); the rest are per
 * user: a user's lists hold only their own rows (another user's row is a 404), an admin's hold
 * everyone's (`?owner=<userId>` filters; a user naming another owner gets 403).
 *   GET    /api/me                            -> Me
 *   PATCH  /api/me              UpdateMeInput -> Me
 *   GET    /api/users                         -> User[]            [admin]
 *   POST   /api/users          CreateUserInput -> User             [admin] (409 email taken)
 *   PATCH  /api/users/:id      UpdateUserInput -> User             [admin]
 *   DELETE /api/users/:id                     -> { ok: true }     [admin] (cascade)
 *            (POST / PATCH / DELETE /api/users also carry `accessSync`, WithAccessSync)
 *   GET    /api/users/access-sync             -> AccessSyncStatus [admin]
 *   POST   /api/users/access-sync             -> AccessSyncStatus [admin] (syncs first)
 *   GET    /api/accounts/usable[?userId=]     -> UsableAccount[]  (userId: admins only)
 *   GET    /api/health                        -> { ok: true }
 *   GET    /api/instance                      -> InstanceInfo     [admin; also /test, sources,
 *            diagnostics, warmup, /api/accounts/:id/cleanup*, /api/addons/:id/library-mapping,
 *            /api/addons/:id/anime-meta]
 *   POST   /api/instance/test                 -> InstanceInfo (integrations probed)
 *   GET    /api/accounts                      -> DebridAccount[]
 *   POST   /api/accounts         CreateAccountInput -> DebridAccount
 *   PATCH  /api/accounts/:id     UpdateAccountInput -> DebridAccount
 *            (400 maxAddons other than 1 on Real-Debrid; 409 maxAddons below addonCount)
 *   DELETE /api/accounts/:id                  -> { ok: true }   (409 if used by an addon)
 *   POST   /api/accounts/:id/test             -> AccountTestResult
 *   GET    /api/templates                     -> Template[]  (builtins first)
 *   POST   /api/templates        TemplateInput -> Template
 *   PUT    /api/templates/:id    TemplateInput -> Template   (403 for builtins)
 *   DELETE /api/templates/:id                 -> { ok: true } (403 for builtins)
 *   GET    /api/addons                        -> Addon[]
 *   POST   /api/addons           CreateAddonInput -> Addon
 *            (409 when the account is full, i.e. addonCount = maxAddons)
 *   GET    /api/addons/:id                    -> Addon
 *   PATCH  /api/addons/:id       UpdateAddonInput -> Addon  (409 when moving to a full account)
 *   DELETE /api/addons/:id                    -> { ok: true }
 *   POST   /api/addons/:id/rotate-token       -> Addon  (old install links stop working)
 *   GET    /api/addons/:id/stats?days=30      -> AddonStats
 *   GET    /api/addons/:id/preview?type=series&id=tt0903747:1:2[&explain=1][&timings=1][&deadline=1][&cold=1]
 *          -> PreviewResult  (all but the type and id: admins only; cold: every KV cache bypassed)
 *   POST   /api/addons/:id/browse-preview BrowsePreviewInput -> BrowsePreviewResult
 *   GET    /api/sources                       -> Source[]  (implicit env/builtin ones included, readOnly)
 *   POST   /api/sources         SourceInput   -> Source
 *   PATCH  /api/sources/:id     SourcePatch   -> Source    (403 for readOnly sources)
 *   DELETE /api/sources/:id                   -> { ok: true } (403 for readOnly sources)
 *   POST   /api/sources/:id/test              -> SourceTestResult
 *
 * Public (Access bypass, token is the secret):
 *   GET    /u/:token                          -> HTML install page for the recipient
 *   GET    /u/:token/manifest.json            -> Stremio manifest
 *   GET    /u/:token/stream/:type/:id.json    -> { streams: StremioStream[] }
 *   GET    /u/:token/play/:hash/:name?s=&e=&f= -> 302 to debrid link
 */
