/**
 * Dependencies the HTTP app needs from the other Worker modules.
 * Injected so routes/pipeline can be tested with fakes; wired in src/worker/index.ts.
 */
import type { DebridProviderId, Template } from "@shared/api.ts";
import type { LibraryAdmin } from "./debrid/library-admin.ts";
import type { EngineApi, IntegrationFactories } from "./core/types.ts";
import type { Repo } from "./db/repo.ts";
import type { AppEnv } from "./lib/env.ts";
import type { FetchLike } from "./auth/access.ts";
import type { EdgeCache } from "./lib/edge-cache.ts";

export interface AppDeps {
  engine: EngineApi;
  integrations: IntegrationFactories;
  /** read-only presets, ids "preset:<slug>"; listed before DB templates */
  builtinTemplates: Template[];
  /** lists / removes an account's torrents (library clean-up); default debrid/library-admin.ts */
  libraryAdmin?: (provider: DebridProviderId, apiKey: string) => LibraryAdmin;
}

/** Infrastructure overrides (tests). Production uses the defaults. */
export interface AppOptions {
  /** repository factory; default: D1 repository over env.DB */
  repo?: (env: AppEnv) => Repo;
  /** fetch used for the Access JWKS; default: global fetch */
  jwksFetch?: FetchLike;
  /** clock (ms since epoch); default Date.now */
  now?: () => number;
  /** fetch the provider checks (/api/diagnostics) use; default: global fetch */
  diagnosticsFetch?: typeof fetch;
  /** Cache API used for short-lived markers; default caches.default */
  edgeCache?: () => EdgeCache | null;
}
