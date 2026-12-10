import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };

/** Name of the D1 database; `cf deploy` provisions it on first deploy. */
export const D1_NAME = "flarestream";
/**
 * Fixed id of the LOCAL D1 database used by `cf dev` (mode "development").
 * `cf d1 migrations apply --local` only accepts a database UUID, and a binding provisioned by
 * name has none locally, so dev pins this one (scripts/d1-migrate.mjs reads it from here).
 * Deploys never use it: remote migrations look the real database up by D1_NAME.
 */
export const LOCAL_D1_ID = "00000000-0000-4000-8000-0000f1a5e000";

/**
 * Custom hostname(s) for the deployed Worker, from the environment so a private domain never lands
 * in this public repository. Set it in a git-ignored `mise.local.toml`:
 *   [env]
 *   FLARESTREAM_DOMAIN = "stream.example.com"
 * Comma-separate several hostnames. Unset: the Worker is only on its *.workers.dev address.
 */
// The config runs in Node (cf CLI); the Worker never sees this.
const configEnv = (globalThis as { process?: { env: Record<string, string | undefined> } }).process
  ?.env;
const DOMAINS = (configEnv?.FLARESTREAM_DOMAIN ?? "")
  .split(",")
  .map((d) => d.trim())
  .filter((d) => d !== "");

/**
 * Optional: the only email that may claim the bootstrap admin (src/worker/auth/users.ts), from
 * the environment like FLARESTREAM_DOMAIN (e.g. in `mise.local.toml`):
 *   FLARESTREAM_BOOTSTRAP_ADMIN_EMAIL = "owner@example.com"
 * Not a secret (deployed as a plain-text variable). Unset: the first person to sign in after
 * migration 0016 claims it, so sign in once before letting everyone through Access.
 */
const BOOTSTRAP_ADMIN_EMAIL = configEnv?.FLARESTREAM_BOOTSTRAP_ADMIN_EMAIL?.trim() ?? "";

/**
 * Optional Access sync (src/worker/auth/access-sync.ts): FlareStream rewrites the admin
 * application's reusable Allow policy to hold exactly the enabled users' emails. Not secrets
 * (plain-text variables), from the environment like the above:
 *   FLARESTREAM_CF_ACCOUNT_ID = "<account id>"
 *   FLARESTREAM_ACCESS_POLICY_ID = "<reusable Access policy id>"
 * plus the secret CF_ACCESS_API_TOKEN (Access: Apps and Policies, Edit). Any of the three
 * unset or empty: the sync is off and Access is edited by hand.
 */
const CF_ACCOUNT_ID = configEnv?.FLARESTREAM_CF_ACCOUNT_ID?.trim() ?? "";
const ACCESS_POLICY_ID = configEnv?.FLARESTREAM_ACCESS_POLICY_ID?.trim() ?? "";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "flarestream",
    ...(DOMAINS.length > 0 ? { domains: DOMAINS } : {}),
    compatibilityDate: "2026-12-01",
    entrypoint,
    assets: {
      notFoundHandling: "single-page-application",
      // Addon (/u/*) and admin API (/api/*) are handled by the Worker; everything else is the SPA.
      runWorkerFirst: ["/api/*", "/u/*"],
    },
    observability: { enabled: true },
    // src/worker/scheduled.ts: daily at 03:17 UTC the Access policy reconcile and retention
    // (events, failed hashes, learned hashes); every 15 min the imports of source kinds that have an enabled source (none by default).
    triggers: [
      triggers.scheduled({ schedule: "17 3 * * *" }),
      triggers.scheduled({ schedule: "*/15 * * * *" }),
    ],
    env: {
      DB: bindings.d1(
        mode === "development" ? { name: D1_NAME, id: LOCAL_D1_ID } : { name: D1_NAME },
      ),
      CACHE: bindings.kv(),
      // The deployed version's id: browse catalog pages and built metas are cached per deploy.
      CF_VERSION_METADATA: bindings.versionMetadata(),
      // Cloudflare Access (admin gate). Team domain like "myteam.cloudflareaccess.com".
      ACCESS_TEAM_DOMAIN: bindings.secret(),
      ACCESS_AUD: bindings.secret(),
      ...(BOOTSTRAP_ADMIN_EMAIL
        ? { BOOTSTRAP_ADMIN_EMAIL: bindings.text(BOOTSTRAP_ADMIN_EMAIL) }
        : {}),
      // Optional Access sync (see above); set CF_ACCESS_API_TOKEN to an empty string when unused.
      CF_ACCESS_API_TOKEN: bindings.secret(),
      ...(CF_ACCOUNT_ID ? { CF_ACCOUNT_ID: bindings.text(CF_ACCOUNT_ID) } : {}),
      ...(ACCESS_POLICY_ID ? { ACCESS_POLICY_ID: bindings.text(ACCESS_POLICY_ID) } : {}),
      // 32 random bytes, base64. Encrypts debrid API keys at rest in D1.
      ENCRYPTION_KEY: bindings.secret(),
      // Instance-wide integrations: one key each.
      // IMDb needs no key (keyless IMDb suggestions + Cinemeta).
      TMDB_API_KEY: bindings.secret(),
      TVDB_API_KEY: bindings.secret(),
      // Set to an empty string when your TVDB key has no subscriber PIN.
      TVDB_PIN: bindings.secret(),
      // Optional GitHub token for source imports that read GitHub; set an empty string when unused.
      GITHUB_TOKEN: bindings.secret(),
      // Optional catalog/metadata keys; set an empty string for any you do not use.
      // MyAnimeList API client id (official MAL anime catalogs; a keyless fallback otherwise).
      MAL_CLIENT_ID: bindings.secret(),
      // fanart.tv personal key (logos, backgrounds; TMDB images otherwise).
      FANART_API_KEY: bindings.secret(),
      // MDBList key (list slots bound to MDBList lists, ratings line).
      MDBLIST_API_KEY: bindings.secret(),
    },
  },
}));
