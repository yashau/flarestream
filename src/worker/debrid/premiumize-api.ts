/**
 * Premiumize API facts (https://www.premiumize.me/api, Authorization: Bearer <key>):
 * - Every answer is an envelope {status: "success", ...} or {status: "error", message, code}.
 *   Business errors come with HTTP 200; only catastrophic failures use HTTP 500 (still JSON).
 * - POST /cache/check items[]=<magnet> (repeatable) → parallel arrays in request order:
 *   response[] (cached?), filename[], filesize[]. No file lists, no documented batch limit.
 * - POST /transfer/directdl src=<magnet> → content[] {path, size, link} for every file of a
 *   cached item; nothing is added to the account. No file ids.
 * - POST /transfer/create src=<magnet> → {id, name}; GET /transfer/list → transfers[] {id,
 *   name, status (queued|running|finished|seeding|error), progress 0..1, message, folder_id,
 *   file_id, created_at}. Transfers carry no info hash.
 * - GET /account/info → {customer_id, premium_until (unix seconds, null when free),
 *   limit_used (0..1 fair use), booster_points}.
 */
import type { DebridFile, ResolveErrorCode } from "../core/types.ts";
import type { ErrorReading } from "./common.ts";

export const PREMIUMIZE_BASE = "https://www.premiumize.me/api";
export const PREMIUMIZE_ACCOUNT_URL = `${PREMIUMIZE_BASE}/account/info`;

/** the documented error codes, as FlareStream classifies them */
const PM_ERRORS: Record<string, { text: string; code: ResolveErrorCode }> = {
  authentication_failed: { text: "API key rejected", code: "auth" },
  permission_denied: { text: "permission denied (premium required?)", code: "subscription" },
  rate_limit_reached: { text: "too many requests", code: "rate_limited" },
  account_limit_reached: {
    text: "account limit reached (fair use or active jobs)",
    code: "account_limit",
  },
  service_limit_reached: { text: "service limit reached", code: "account_limit" },
  not_found: { text: "not found", code: "failed" },
  invalid_request: { text: "invalid request", code: "failed" },
  service_unsupported: { text: "not supported by Premiumize", code: "blocked" },
  service_down: { text: "service down", code: "network" },
  transient_error: { text: "temporary error", code: "network" },
  link_generation_failed: { text: "link generation failed", code: "network" },
};

export interface PmEnvelope {
  status?: string;
  message?: string;
  code?: string;
}

export interface PmCacheCheck extends PmEnvelope {
  response?: unknown[];
}

export interface PmDirectDl extends PmEnvelope {
  content?: { path?: string; size?: number | string; link?: string }[];
}

export interface PmTransfer {
  id?: string;
  name?: string;
  status?: string;
  progress?: number | null;
  message?: string | null;
}

export interface PmAccount extends PmEnvelope {
  customer_id?: number | string;
  premium_until?: number | null | false;
}

/** Reads a Premiumize error envelope ({status: "error", message, code}). */
export function readPremiumizeError(body: unknown): ErrorReading {
  if (!body || typeof body !== "object") {
    return { text: typeof body === "string" ? body : null, providerCode: null };
  }
  const b = body as PmEnvelope;
  const code = typeof b.code === "string" ? b.code : null;
  const known = code ? PM_ERRORS[code] : undefined;
  return {
    text: typeof b.message === "string" && b.message ? b.message : (known?.text ?? null),
    providerCode: code,
    ...(known ? { code: known.code } : {}),
  };
}

export function isSuccess(body: unknown): boolean {
  return !!body && typeof body === "object" && (body as PmEnvelope).status === "success";
}

/** directdl content as files; the path doubles as the file id (Premiumize has no file ids) */
export function directFiles(dl: PmDirectDl): { file: DebridFile; link: string }[] {
  const out: { file: DebridFile; link: string }[] = [];
  for (const c of dl.content ?? []) {
    if (typeof c.path !== "string" || !c.path || typeof c.link !== "string" || !c.link) continue;
    const name = c.path.replace(/^\/+/, "");
    out.push({ file: { id: name, name, sizeBytes: Number(c.size) || 0 }, link: c.link });
  }
  return out;
}

/** the account's premium expiry as a Date, null when it is not premium (or unknown) */
export function premiumUntil(account: PmAccount, nowMs: number): Date | null {
  const until = account.premium_until;
  if (typeof until !== "number" || until * 1000 <= nowMs) return null;
  return new Date(until * 1000);
}

export function isAccount(body: unknown): body is PmAccount {
  if (!isSuccess(body)) return false;
  const id = (body as PmAccount).customer_id;
  return (typeof id === "number" || typeof id === "string") && id !== "";
}
