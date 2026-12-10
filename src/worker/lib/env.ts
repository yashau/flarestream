/**
 * Typed view of the Worker bindings (see cloudflare.config.ts) plus small helpers.
 * Secrets are optional here: an unset secret is `undefined` at runtime.
 */
import type { AccessIdentity } from "../auth/access.ts";
import type { CurrentUser } from "../auth/users.ts";

export interface AppEnv {
  DB: D1Database;
  CACHE: KVNamespace;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ENCRYPTION_KEY?: string;
  TMDB_API_KEY?: string;
  /** not yet in cloudflare.config.ts (lead adds it); optional */
  TVDB_API_KEY?: string;
  TVDB_PIN?: string;
  /** optional token for source imports that read GitHub (higher rate limit); may be empty */
  GITHUB_TOKEN?: string;
  /** optional MyAnimeList API client id (official MAL anime catalogs; keyless fallback otherwise) */
  MAL_CLIENT_ID?: string;
  /** optional fanart.tv personal key (logos/backgrounds; TMDB images otherwise) */
  FANART_API_KEY?: string;
  /** optional MDBList key (list slots, ratings line) */
  MDBLIST_API_KEY?: string;
  /**
   * Optional, not secret (set outside the repo, see cloudflare.config.ts): the only email that
   * may claim the bootstrap admin. Unset: the first person to sign in claims it.
   */
  BOOTSTRAP_ADMIN_EMAIL?: string;
  /**
   * Optional Access sync (auth/access-sync.ts): a Cloudflare API token that may edit Access
   * policies (secret; empty = unused), plus the account id and the admin application's
   * reusable Allow policy id (plain-text variables, see cloudflare.config.ts). The sync is off
   * unless all three are set.
   */
  CF_ACCESS_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  ACCESS_POLICY_ID?: string;
  /** the deployed Worker version (version_metadata binding); absent in tests */
  CF_VERSION_METADATA?: { id: string; tag?: string; timestamp?: string };
}

/** Stands in for the deployed version where there is no version_metadata binding. */
export const UNVERSIONED = "dev";

/**
 * The deployed Worker version's id: part of every cache key (lib/deploy-cache.ts), so every
 * deploy starts every cache fresh.
 */
export function deployVersion(env: AppEnv): string {
  return env.CF_VERSION_METADATA?.id?.trim() || UNVERSIONED;
}

/** Hono environment used by every router in the app. */
export interface HonoEnv {
  Bindings: AppEnv;
  Variables: {
    /** Cloudflare Access identity (email, or service-token common name) */
    userEmail: string;
    /** what Access proved (auth/access.ts) */
    identity: AccessIdentity;
    /** the users row the request acts as (auth/users.ts); set on every /api route */
    user: CurrentUser;
  };
}

function nonEmpty(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t ? t : undefined;
}

export function tmdbKey(env: AppEnv): string | undefined {
  return nonEmpty(env.TMDB_API_KEY);
}

export function tvdbKey(env: AppEnv): string | undefined {
  return nonEmpty(env.TVDB_API_KEY);
}

export function tvdbPin(env: AppEnv): string | undefined {
  return nonEmpty(env.TVDB_PIN);
}

export function malClientId(env: AppEnv): string | undefined {
  return nonEmpty(env.MAL_CLIENT_ID);
}

export function fanartKey(env: AppEnv): string | undefined {
  return nonEmpty(env.FANART_API_KEY);
}

export function mdblistKey(env: AppEnv): string | undefined {
  return nonEmpty(env.MDBLIST_API_KEY);
}

/** The keys browse providers use; a missing key is absent (never an empty string). */
export interface BrowseKeys {
  tmdb?: string;
  mal?: string;
  fanart?: string;
  mdblist?: string;
}

export function browseKeys(env: AppEnv): BrowseKeys {
  const out: BrowseKeys = {};
  const tmdb = tmdbKey(env);
  const mal = malClientId(env);
  const fanart = fanartKey(env);
  const mdblist = mdblistKey(env);
  if (tmdb) out.tmdb = tmdb;
  if (mal) out.mal = mal;
  if (fanart) out.fanart = fanart;
  if (mdblist) out.mdblist = mdblist;
  return out;
}

export interface MetaConfig {
  tmdbKey: string;
  /** undefined when the secret is unset or empty */
  tvdbKey?: string;
  tvdbPin?: string;
  cache: KVNamespace;
}

/** Meta provider config from the instance secrets (the only place that builds it). */
export function metaConfig(env: AppEnv): MetaConfig {
  const cfg: MetaConfig = { tmdbKey: tmdbKey(env) ?? "", cache: env.CACHE };
  const key = tvdbKey(env);
  const pin = tvdbPin(env);
  if (key) cfg.tvdbKey = key;
  if (key && pin) cfg.tvdbPin = pin;
  return cfg;
}
const SECRET_NAMES = [
  "ACCESS_AUD",
  "ENCRYPTION_KEY",
  "TMDB_API_KEY",
  "TVDB_API_KEY",
  "TVDB_PIN",
  "GITHUB_TOKEN",
  "MAL_CLIENT_ID",
  "FANART_API_KEY",
  "MDBLIST_API_KEY",
  "CF_ACCESS_API_TOKEN",
] as const;

/**
 * Remove secret values (instance secrets + any extra, e.g. a decrypted debrid key)
 * and api-key-looking query params from a message before it is logged or returned.
 */
export function redact(message: string, env: AppEnv | null, extra: string[] = []): string {
  let out = message;
  const secrets = [...extra];
  if (env) for (const name of SECRET_NAMES) secrets.push(env[name] ?? "");
  for (const s of secrets) {
    if (s.length >= 4) out = out.split(s).join("***");
  }
  out = out.replace(/([?&](?:api_?key|apikey|token|key)=)[^&\s]+/gi, "$1***");
  return out.length > 300 ? `${out.slice(0, 297)}...` : out;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return typeof err === "string" ? err : "unknown error";
}
