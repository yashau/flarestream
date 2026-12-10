/**
 * Typed view of the Worker bindings (see cloudflare.config.ts) plus small helpers.
 * Secrets are optional here: an unset secret is `undefined` at runtime.
 */
import type { ProwlarrConfig } from "../core/types.ts";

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
  PROWLARR_URL?: string;
  PROWLARR_API_KEY?: string;
  PROWLARR_ACCESS_CLIENT_ID?: string;
  PROWLARR_ACCESS_CLIENT_SECRET?: string;
  /** optional token for source imports that read GitHub (higher rate limit); may be empty */
  GITHUB_TOKEN?: string;
}

/** Hono environment used by every router in the app. */
export interface HonoEnv {
  Bindings: AppEnv;
  Variables: {
    /** Cloudflare Access identity (email, or service-token common name) */
    userEmail: string;
  };
}

function nonEmpty(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t ? t : undefined;
}

export function prowlarrConfig(env: AppEnv): ProwlarrConfig | null {
  const url = nonEmpty(env.PROWLARR_URL);
  const apiKey = nonEmpty(env.PROWLARR_API_KEY);
  if (!url || !apiKey) return null;
  const cfg: ProwlarrConfig = { url, apiKey };
  const id = nonEmpty(env.PROWLARR_ACCESS_CLIENT_ID);
  const secret = nonEmpty(env.PROWLARR_ACCESS_CLIENT_SECRET);
  if (id && secret) {
    cfg.accessClientId = id;
    cfg.accessClientSecret = secret;
  }
  return cfg;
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
  "PROWLARR_API_KEY",
  "PROWLARR_ACCESS_CLIENT_SECRET",
  "GITHUB_TOKEN",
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
