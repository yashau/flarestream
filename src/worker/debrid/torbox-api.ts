/**
 * TorBox wire shapes and pure helpers. Facts checked against TorBox's OpenAPI spec
 * (https://api.torbox.app/openapi.json, Dec 2026):
 * - envelope {success, error, detail, data}; `detail` is user-presentable.
 * - limits are per API token: 300 requests/min; createtorrent/asynccreatetorrent also
 *   share 60 UNCACHED adds per hour. A request with add_only_if_cached (and without
 *   as_queued) is not counted against the hourly budget.
 * - error codes: BAD_TOKEN/NO_AUTH 401, AUTH_ERROR/PLAN_RESTRICTED_FEATURE/... 403,
 *   ITEM_NOT_FOUND/DOWNLOAD_NOT_CACHED 404, DUPLICATE_ITEM 409, DIFF_ISSUE/BOZO_TORRENT/
 *   INVALID_HASH/DOWNLOAD_TOO_LARGE 400, RATE_LIMIT_EXCEEDED/ACTIVE_LIMIT/MONTHLY_LIMIT/
 *   COOLDOWN_LIMIT 429.
 * - an empty mylist / queued list, or an unknown id, answers error ITEM_NOT_FOUND with
 *   data null (documented as HTTP 404 with success true): "nothing there", not a failure.
 * - mylist: without `id` data is a list, with `id` one object. `files` is null until the
 *   download has finished; items also list `alternative_hashes`.
 * - checkcached: POST {hashes} takes "nearly unlimited" hashes (GET ~100); format=list
 *   returns only cached items [{name, size, hash, files:[{id, name, size,
 *   opensubtitles_hash, short_name, mimetype}]}] (mylist files carry opensubtitles_hash
 *   too; it can be null); file names
 *   include the torrent's root folder. We key files by position and map them to mylist's
 *   file ids by name/size.
 * - torrents/getqueued is deprecated: queued items come from /queued/getqueued?type=torrent.
 */
import type { DebridFile, ResolveErrorCode } from "../core/types.ts";
import { stripRootFolder, type ErrorReading } from "./common.ts";

export interface Envelope<T> {
  success?: boolean;
  error?: string | null;
  detail?: string;
  data?: T;
}

export interface CachedItem {
  name?: string;
  size?: number;
  hash?: string;
  files?: { name?: string; size?: number; opensubtitles_hash?: string | null }[];
}

export interface TorboxFile {
  id: number;
  name?: string;
  short_name?: string;
  size?: number;
  /** OpenSubtitles hash of the file; null when TorBox hasn't computed it */
  opensubtitles_hash?: string | null;
}

/**
 * TorBox's opensubtitles_hash as Stremio's videoHash: the 64-bit OpenSubtitles hash, 16
 * lower-case hex digits (left-padded, in case a leading zero was dropped). Anything else:
 * undefined, so no wrong hash ever reaches a subtitle addon.
 */
export function videoHashOf(v: unknown): string | undefined {
  if (typeof v !== "string" || !/^[0-9a-f]{1,16}$/i.test(v)) return undefined;
  if (/^0+$/.test(v)) return undefined;
  return v.toLowerCase().padStart(16, "0");
}

/** the file's videoHash as an optional field (absent when unknown) */
const withVideoHash = (v: unknown): Pick<DebridFile, "videoHash"> => {
  const videoHash = videoHashOf(v);
  return videoHash ? { videoHash } : {};
};

export interface TorboxTorrent {
  id: number;
  hash?: string;
  /** other info hashes TorBox knows this item under (e.g. v1/v2 of a hybrid torrent) */
  alternative_hashes?: string[] | null;
  download_state?: string;
  active?: boolean;
  download_finished?: boolean;
  download_present?: boolean;
  progress?: number;
  files?: TorboxFile[] | null;
}

/**
 * Concurrent download slots per plan (support.torbox.app "Account Restrictions"):
 * Free 1, Essential 3, Standard 5, Pro 10; extra purchased slots add on, max 10.
 * Cached items use no slot. plan ids from user/me: 0 Free, 1 Essential, 2 Pro, 3 Standard.
 */
export const TORBOX_SLOTS_BY_PLAN: Record<number, number> = { 0: 1, 1: 3, 2: 10, 3: 5 };
export const TORBOX_MAX_SLOTS = 10;

export function slotLimit(plan: number | undefined, additional: number | undefined): number {
  const base = TORBOX_SLOTS_BY_PLAN[plan ?? -1] ?? 1;
  return Math.min(TORBOX_MAX_SLOTS, base + Math.max(0, additional ?? 0));
}

/** States in which a torrent occupies a download slot (downloading or seeding). */
const SLOT_STATES = /^(downloading|metadl|stalled|checkingresumedata|paused|uploading)/i;

/** Torrents currently holding a slot: TorBox's `active` flag when present, else the state. */
export function activeSlots(list: TorboxTorrent[]): number {
  return list.filter((t) =>
    typeof t.active === "boolean" ? t.active : SLOT_STATES.test(t.download_state ?? ""),
  ).length;
}

export interface QueuedItem {
  id: number;
  hash?: string;
}

export interface CreateResult {
  torrent_id?: number | null;
  queued_id?: number | null;
  hash?: string;
}

const CODES: Record<string, ResolveErrorCode> = {
  BAD_TOKEN: "auth",
  NO_AUTH: "auth",
  AUTH_ERROR: "auth",
  PLAN_RESTRICTED_FEATURE: "subscription",
  UPGRADE_REQUIRED: "subscription",
  ITEM_NOT_ALLOWED: "blocked",
  DOWNLOAD_NOT_CACHED: "not_cached",
  RATE_LIMIT_EXCEEDED: "rate_limited",
  ACTIVE_LIMIT: "no_slot",
  MONTHLY_LIMIT: "account_limit",
  COOLDOWN_LIMIT: "account_limit",
  DAILY_BANDWIDTH_LIMIT_EXCEEDED: "account_limit",
  DOWNLOAD_TOO_LARGE: "account_limit",
  BOZO_TORRENT: "failed",
  INVALID_HASH: "failed",
};

/** Reads a TorBox error envelope (also used for HTTP error bodies). */
export function readTorboxError(body: unknown): ErrorReading {
  if (!body || typeof body !== "object") {
    return { text: typeof body === "string" ? body : null, providerCode: null };
  }
  const b = body as Envelope<unknown>;
  const code = typeof b.error === "string" && b.error !== "" ? b.error : null;
  const parts = [code, b.detail].filter((x): x is string => typeof x === "string" && x !== "");
  return {
    text: parts.length ? parts.join(" - ") : null,
    providerCode: code,
    ...(code && CODES[code] ? { code: CODES[code] } : {}),
  };
}

/** Normalised file name for matching across checkcached and mylist. */
export function fileKey(name: string): string {
  return stripRootFolder(name).toLowerCase();
}

/**
 * checkcached data (list or object format) → availability files per lowercase hash.
 * checkcached files have no ids; we use their position, and resolve() maps that back to
 * TorBox's real file ids by name/size (TorBox ids are its own, not torrent indices).
 */
export function parseCheckcached(data: unknown): Map<string, DebridFile[]> {
  const items: CachedItem[] = Array.isArray(data)
    ? (data as CachedItem[])
    : Object.entries((data ?? {}) as Record<string, CachedItem>).map(([hash, item]) => ({
        ...item,
        hash: item?.hash ?? hash,
      }));
  const out = new Map<string, DebridFile[]>();
  for (const item of items) {
    if (!item?.hash) continue;
    out.set(
      item.hash.toLowerCase(),
      (item.files ?? []).map((f, i) => ({
        id: String(i),
        name: stripRootFolder(f.name ?? ""),
        sizeBytes: f.size ?? 0,
        ...withVideoHash(f.opensubtitles_hash),
      })),
    );
  }
  return out;
}

export function torrentFiles(t: TorboxTorrent): DebridFile[] {
  return (t.files ?? []).map((f) => ({
    id: String(f.id),
    name: stripRootFolder(f.name ?? f.short_name ?? ""),
    sizeBytes: f.size ?? 0,
    ...withVideoHash(f.opensubtitles_hash),
  }));
}

/**
 * Finds the torrent file matching a hinted availability file: same in-torrent path, else
 * same base name and size, else (unique) same size.
 */
export function matchHintedFile(files: DebridFile[], hint: DebridFile): DebridFile | null {
  const key = fileKey(hint.name);
  const byPath = files.find((f) => fileKey(f.name) === key);
  if (byPath) return byPath;
  const base = key.split("/").pop();
  const byBase = files.find(
    (f) => fileKey(f.name).split("/").pop() === base && f.sizeBytes === hint.sizeBytes,
  );
  if (byBase) return byBase;
  const bySize = files.filter((f) => hint.sizeBytes > 0 && f.sizeBytes === hint.sizeBytes);
  return bySize.length === 1 ? (bySize[0] as DebridFile) : null;
}
