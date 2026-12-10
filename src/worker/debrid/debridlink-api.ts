/**
 * Debrid-Link API v2 (https://debrid-link.com/api/v2, Authorization: Bearer <key>), as
 * documented at debrid-link.com/api_doc/v2:
 * - every answer is {success: true, value, pagination?}; errors are {success: false, error,
 *   error_description?}, usually with an HTTP 4xx/5xx status. Request bodies are JSON.
 * - floodDetected ("too many requests, retry later (~1h)") locks the key out for about an
 *   hour, so nothing here is ever retried: one request, one answer.
 * - a seedbox torrent: {id, name, created (unix s), hashString, status (0 paused, 1 queued,
 *   2 verifying, 4 downloading, 8 seeding, 100 finished), downloadPercent, isZip, files:
 *   [{id: "<torrentId>-<n>", name, size, downloadUrl, downloadPercent}]}. A file is ready
 *   when its downloadPercent is 100; downloadUrl is the direct link (no unlock step). A
 *   torrent with many files may list one zip (isZip) instead: /seedbox/list?ids=<id> lists
 *   them all.
 */
import type { DebridFile } from "../core/types.ts";
import { fetchJson, type HttpOptions } from "../lib/http.ts";
import { DebridError, toDebridError, type ErrorReading } from "./common.ts";
import type { ResolveErrorCode } from "../core/types.ts";

export const DEBRIDLINK_BASE = "https://debrid-link.com/api/v2";
/** most torrent ids one /seedbox/list?ids= request takes (documented) */
export const DEBRIDLINK_IDS_MAX = 500;
/** /seedbox/list page size: the documented maximum */
export const DEBRIDLINK_PAGE = 500;

export interface DlFile {
  id?: unknown;
  name?: unknown;
  size?: unknown;
  downloadUrl?: unknown;
  downloadPercent?: unknown;
}

export interface DlTorrent {
  id?: unknown;
  name?: unknown;
  created?: unknown;
  hashString?: unknown;
  status?: unknown;
  totalSize?: unknown;
  downloadPercent?: unknown;
  isZip?: unknown;
  files?: unknown;
}

export interface DlAccount {
  username?: unknown;
  accountType?: unknown;
  premiumLeft?: unknown;
  serverDetected?: unknown;
}

interface Envelope<T> {
  success?: unknown;
  value?: T;
  error?: unknown;
  error_description?: unknown;
  pagination?: { next?: unknown } | null;
}

/** documented error codes (api_doc/errors) and what they mean for a resolve */
const DL_ERRORS: Record<string, { text: string; code: ResolveErrorCode }> = {
  badToken: { text: "the API key is invalid or expired", code: "auth" },
  floodDetected: {
    text: "too many requests: Debrid-Link blocks this key for about an hour (floodDetected)",
    code: "rate_limited",
  },
  unverifiedEmail: {
    text: "free account: verify the email address or upgrade to premium",
    code: "subscription",
  },
  freeServerOverload: {
    text: "free servers are overloaded (premium needed)",
    code: "subscription",
  },
  notFreeHost: { text: "not available to free accounts", code: "subscription" },
  // not in the documented list; named in case Debrid-Link refuses server addresses outright
  serverNotAllowed: {
    text: "Debrid-Link does not allow requests from this server",
    code: "account_limit",
  },
  badArguments: { text: "invalid request", code: "provider" },
  badId: { text: "unknown torrent id", code: "provider" },
  unknowR: { text: "unknown API endpoint", code: "provider" },
  internalError: { text: "internal error, retry later", code: "provider" },
  infringingFile: { text: "file unavailable for legal reasons", code: "blocked" },
  notAddTorrent: { text: "the torrent could not be added", code: "failed" },
  torrentTooBig: { text: "the torrent is too big or has too many files", code: "account_limit" },
  maxTorrent: { text: "maximum number of new torrents reached", code: "account_limit" },
  maxTransfer: { text: "simultaneous transfer limit reached", code: "no_slot" },
  badTorrentFile: { text: "invalid torrent", code: "failed" },
  notDebrid: { text: "no download link could be generated, retry later", code: "failed" },
  fileNotFound: { text: "file not found", code: "failed" },
  fileNotAvailable: { text: "file temporarily unavailable", code: "failed" },
  maxLink: { text: "daily link limit reached", code: "account_limit" },
  maxLinkHost: { text: "daily link limit reached for this host", code: "account_limit" },
  maxData: { text: "daily data limit reached", code: "account_limit" },
  maxDataHost: { text: "daily data limit reached for this host", code: "account_limit" },
  maintenanceHost: { text: "host under maintenance", code: "provider" },
  hostNotValid: { text: "host not supported", code: "provider" },
};

/** Reads a Debrid-Link error body ({success: false, error, error_description}). */
export function readDebridLinkError(body: unknown): ErrorReading {
  if (!body || typeof body !== "object") {
    return { text: typeof body === "string" ? body : null, providerCode: null };
  }
  const b = body as { error?: unknown; error_description?: unknown };
  const pc = typeof b.error === "string" && b.error !== "" ? b.error : null;
  const known = pc && Object.hasOwn(DL_ERRORS, pc) ? DL_ERRORS[pc] : undefined;
  const described = typeof b.error_description === "string" ? b.error_description : null;
  return {
    text: known?.text ?? described ?? pc,
    providerCode: pc,
    ...(known ? { code: known.code } : {}),
  };
}

export interface DlCallOptions extends Pick<HttpOptions, "fetch" | "signal" | "timeoutMs"> {
  method?: string;
  query?: Record<string, string>;
  json?: unknown;
}

/**
 * One Debrid-Link request (never retried: floodDetected punishes repeats), unwrapped to
 * its `value`. Failures throw a DebridError that never shows the key.
 */
export async function debridLinkCall<T>(
  key: string,
  path: string,
  opts: DlCallOptions = {},
): Promise<{ value: T | undefined; next: number | null }> {
  const url = new URL(DEBRIDLINK_BASE + path);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { authorization: `Bearer ${key}` };
  if (opts.json !== undefined) headers["content-type"] = "application/json";
  let env: Envelope<T> | null;
  try {
    env = await fetchJson<Envelope<T>>(url.toString(), {
      method: opts.method ?? "GET",
      headers,
      body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
      label: "Debrid-Link",
      secrets: [key],
      retries: 0,
      timeoutMs: opts.timeoutMs ?? 10_000,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
  } catch (err) {
    throw toDebridError("debridlink", err, key, readDebridLinkError);
  }
  if (!env || env.success !== true) {
    const r = readDebridLinkError(env);
    throw new DebridError(
      `Debrid-Link error: ${r.text ?? "request failed"}`,
      r.code ?? "provider",
      r.providerCode,
    );
  }
  const next = env.pagination?.next;
  return { value: env.value, next: typeof next === "number" && next >= 0 ? next : null };
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** the torrent's file list as DebridFiles (ids are Debrid-Link's "<torrentId>-<n>") */
export function dlFiles(t: DlTorrent): DebridFile[] {
  if (!Array.isArray(t.files)) return [];
  return (t.files as DlFile[])
    .filter((f) => str(f.id) !== "" && str(f.name) !== "")
    .map((f) => ({
      id: str(f.id),
      name: str(f.name).replace(/^\/+/, ""),
      sizeBytes: typeof f.size === "number" && f.size > 0 ? f.size : 0,
    }));
}

/** the listed file behind a DebridFile */
export function dlFile(t: DlTorrent, id: string): DlFile | null {
  if (!Array.isArray(t.files)) return null;
  return (t.files as DlFile[]).find((f) => str(f.id) === id) ?? null;
}

/** a file's direct link once it is fully downloaded, else null */
export function readyLink(f: DlFile | null): string | null {
  if (!f || pct(f.downloadPercent) !== 100) return null;
  const url = str(f.downloadUrl);
  return url.startsWith("https://") ? url : null;
}

/** progress 0-100 of a file (or the torrent when the file says nothing) */
export function progressOf(t: DlTorrent, f: DlFile | null): number | null {
  return pct(f?.downloadPercent) ?? pct(t.downloadPercent);
}

/** the listing shows one zip instead of the files, or no files yet (incomplete metadata) */
export function needsFullList(t: DlTorrent): boolean {
  return t.isZip === true || dlFiles(t).length === 0;
}

/** finished downloading (100) or seeding (8) with every file at 100% */
export function isFinished(t: DlTorrent): boolean {
  return (t.status === 100 || t.status === 8) && pct(t.downloadPercent) === 100;
}

export function torrentId(t: DlTorrent | null | undefined): string | null {
  const id = str(t?.id);
  return /^[\w-]{1,64}$/.test(id) ? id : null;
}
