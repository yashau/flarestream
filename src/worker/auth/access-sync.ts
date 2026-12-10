/**
 * Cloudflare Access sync: keeps the admin application's reusable Allow policy in step with the
 * users table, so only the people added in FlareStream can sign in at all.
 *
 * Configured by CF_ACCESS_API_TOKEN (secret), CF_ACCOUNT_ID and ACCESS_POLICY_ID; off unless all
 * three are set. A sync reads the policy, and when its include list is not exactly one email
 * rule per enabled user with an email (plus BOOTSTRAP_ADMIN_EMAIL), writes it back with that
 * include list and every other setting unchanged. It is idempotent: an up-to-date policy is
 * not written. It never writes an empty include list (Access would then let nobody in, or the
 * admin would lose the app), and never touches a policy whose decision is not "allow".
 *
 * Runs inline after every user change that affects who may sign in (routes/admin-users.ts),
 * on POST /api/users/access-sync, and in the daily cron (fixes drift and earlier failures).
 * The outcome is kept in KV for the status route (per deploy, like every KV key).
 */
import type { AccessSyncResult, AccessSyncStatus } from "@shared/api.ts";
import type { Repo } from "../db/repo.ts";
import { BOOTSTRAP_USER_ID } from "../db/user-store.ts";
import { errorMessage, redact, type AppEnv } from "../lib/env.ts";
import { bootstrapEmail } from "./users.ts";

export const CF_API = "https://api.cloudflare.com/client/v4";
/** each Cloudflare API call gives up after this long */
export const ACCESS_SYNC_TIMEOUT_MS = 8_000;
const STATUS_KEY = "access-sync:status:v1";

export type AccessFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface AccessSyncOptions {
  fetch: AccessFetch;
  /** ms since epoch */
  now: number;
  timeoutMs?: number;
}

interface AccessSyncConfig {
  token: string;
  accountId: string;
  policyId: string;
}

const SETTINGS = ["CF_ACCESS_API_TOKEN", "CF_ACCOUNT_ID", "ACCESS_POLICY_ID"] as const;

/** The three settings, or the names of the missing ones. */
export function accessSyncConfig(
  env: AppEnv,
): { ok: true; config: AccessSyncConfig } | { ok: false; missing: string[] } {
  const missing = SETTINGS.filter((name) => !env[name]?.trim());
  if (missing.length > 0) return { ok: false, missing };
  return {
    ok: true,
    config: {
      token: env.CF_ACCESS_API_TOKEN?.trim() ?? "",
      accountId: env.CF_ACCOUNT_ID?.trim() ?? "",
      policyId: env.ACCESS_POLICY_ID?.trim() ?? "",
    },
  };
}

/**
 * The emails the policy must hold: every enabled user's, the root admin's (the bootstrap row,
 * always) and BOOTSTRAP_ADMIN_EMAIL; sorted.
 */
export async function expectedEmails(repo: Repo, env: AppEnv): Promise<string[]> {
  const out = new Set<string>();
  for (const u of await repo.listUsers()) {
    const kept = !u.disabled || u.id === BOOTSTRAP_USER_ID;
    if (kept && u.email) out.add(u.email.trim().toLowerCase());
  }
  const boot = bootstrapEmail(env);
  if (boot) out.add(boot);
  return [...out].sort();
}

type Rule = Record<string, unknown>;

interface Policy {
  name?: unknown;
  decision?: unknown;
  include?: unknown;
  [key: string]: unknown;
}

/**
 * Writable policy settings kept as they are on a write (everything but `include`); read-only
 * fields (id, timestamps, app count, reusable) are left out of the request.
 */
const KEPT_FIELDS = [
  "name",
  "decision",
  "exclude",
  "require",
  "session_duration",
  "approval_groups",
  "approval_required",
  "isolation_required",
  "purpose_justification_required",
  "purpose_justification_prompt",
  "mfa_config",
  "connection_rules",
] as const;

const emailRule = (email: string): Rule => ({ email: { email } });

/** The policy's include rules, or null when it is not a list. */
function includeRules(policy: Policy): Rule[] | null {
  return Array.isArray(policy.include) ? (policy.include as Rule[]) : null;
}

/** The emails of the include list's email rules (lowercase, sorted). */
export function policyEmails(policy: Policy): string[] {
  const out: string[] = [];
  for (const rule of includeRules(policy) ?? []) {
    const inner = rule["email"];
    if (inner && typeof inner === "object" && "email" in inner) {
      const email = (inner as { email: unknown }).email;
      if (typeof email === "string") out.push(email.trim().toLowerCase());
    }
  }
  return out.sort();
}

/** The include list is exactly one email rule per expected email, and nothing else. */
export function policyInSync(policy: Policy, expected: string[]): boolean {
  const rules = includeRules(policy);
  if (!rules) return false;
  const emails = policyEmails(policy);
  if (emails.length !== rules.length || emails.length !== expected.length) return false;
  return emails.every((e, i) => e === expected[i]);
}

class SyncError extends Error {}

/** the Cloudflare API's answer envelope */
interface Envelope {
  success?: unknown;
  errors?: unknown;
  result?: unknown;
}

async function cfCall(
  cfg: AccessSyncConfig,
  opts: AccessSyncOptions,
  method: "GET" | "PUT",
  body?: unknown,
): Promise<Policy> {
  const url = `${CF_API}/accounts/${encodeURIComponent(cfg.accountId)}/access/policies/${encodeURIComponent(cfg.policyId)}`;
  const headers: Record<string, string> = { Authorization: `Bearer ${cfg.token}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await opts.fetch(url, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? ACCESS_SYNC_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new SyncError(
      timedOut
        ? `Cloudflare API did not answer the policy ${method} in time`
        : `Cloudflare API unreachable (${errorMessage(err)})`,
    );
  }
  const payload = await res.json().then(
    (v: unknown) => (v && typeof v === "object" ? (v as Envelope) : null),
    () => null,
  );
  if (!res.ok || !payload || payload.success !== true) {
    throw new SyncError(`Cloudflare API ${method} policy: HTTP ${res.status}${apiErrors(payload)}`);
  }
  const result = payload.result;
  if (!result || typeof result !== "object") {
    throw new SyncError(`Cloudflare API ${method} policy: no policy in the answer`);
  }
  return result as Policy;
}

/** " (code: message; ...)" from a Cloudflare API error envelope, or "". */
function apiErrors(payload: { errors?: unknown } | null): string {
  if (!payload || !Array.isArray(payload.errors) || payload.errors.length === 0) return "";
  const parts = (payload.errors as { code?: unknown; message?: unknown }[]).map((e) =>
    [e.code, e.message].filter((x) => x !== undefined && x !== "").join(": "),
  );
  return ` (${parts.join("; ")})`;
}

interface StoredStatus {
  lastSyncAt: string | null;
  lastError: string | null;
}

async function readStored(env: AppEnv): Promise<StoredStatus> {
  const got = (await env.CACHE.get(STATUS_KEY, "json")) as StoredStatus | null;
  return { lastSyncAt: got?.lastSyncAt ?? null, lastError: got?.lastError ?? null };
}

async function record(env: AppEnv, result: AccessSyncResult, nowMs: number): Promise<void> {
  const prev = await readStored(env);
  const next: StoredStatus = result.ok
    ? { lastSyncAt: new Date(nowMs).toISOString(), lastError: null }
    : { lastSyncAt: prev.lastSyncAt, lastError: result.error ?? "sync failed" };
  await env.CACHE.put(STATUS_KEY, JSON.stringify(next));
}

/** A failure message without any secret (the token is never in it; redacted anyway). */
function safeError(err: unknown, env: AppEnv, cfg: AccessSyncConfig): string {
  return redact(errorMessage(err), env, [cfg.token]);
}

/**
 * Make the policy hold exactly the expected emails. Never throws: the result says what
 * happened, and it is recorded for the status route. Skipped (ok) when not configured.
 */
export async function syncAccessPolicy(
  env: AppEnv,
  repo: Repo,
  opts: AccessSyncOptions,
): Promise<AccessSyncResult> {
  const conf = accessSyncConfig(env);
  if (!conf.ok) return { ok: true, skipped: true };
  const cfg = conf.config;
  let result: AccessSyncResult;
  try {
    const expected = await expectedEmails(repo, env);
    if (expected.length === 0) {
      throw new SyncError(
        "refusing to write an Access policy with no emails: no enabled user has an email",
      );
    }
    const policy = await cfCall(cfg, opts, "GET");
    if (policy.decision !== "allow") {
      throw new SyncError(
        `the Access policy's action is "${String(policy.decision)}", not "allow": not changed`,
      );
    }
    if (policyInSync(policy, expected)) {
      result = { ok: true, changed: false };
    } else {
      const body: Record<string, unknown> = {};
      for (const field of KEPT_FIELDS) {
        if (policy[field] !== undefined && policy[field] !== null) body[field] = policy[field];
      }
      body["include"] = expected.map(emailRule);
      const written = await cfCall(cfg, opts, "PUT", body);
      if (!policyInSync(written, expected)) {
        throw new SyncError("the Access policy did not keep the emails written to it");
      }
      result = { ok: true, changed: true };
    }
  } catch (err) {
    const error = safeError(err, env, cfg);
    console.error("access sync failed:", error);
    result = { ok: false, error };
  }
  try {
    await record(env, result, opts.now);
  } catch (err) {
    console.error("access sync: status not saved:", safeError(err, env, cfg));
  }
  return result;
}

/** GET /api/users/access-sync: the settings, the last outcome, and a live look at the policy. */
export async function accessSyncStatus(
  env: AppEnv,
  repo: Repo,
  opts: AccessSyncOptions,
): Promise<AccessSyncStatus> {
  const conf = accessSyncConfig(env);
  const expected = await expectedEmails(repo, env);
  const stored = await readStored(env);
  const base: AccessSyncStatus = {
    enabled: conf.ok,
    missing: conf.ok ? [] : conf.missing,
    lastSyncAt: stored.lastSyncAt,
    lastError: stored.lastError,
    emailsInPolicy: null,
    expectedEmails: expected.length,
    inSync: null,
  };
  if (!conf.ok) return { ...base, lastSyncAt: null, lastError: null };
  try {
    const policy = await cfCall(conf.config, opts, "GET");
    return {
      ...base,
      emailsInPolicy: policyEmails(policy).length,
      inSync: policyInSync(policy, expected),
    };
  } catch (err) {
    return { ...base, lastError: safeError(err, env, conf.config) };
  }
}
