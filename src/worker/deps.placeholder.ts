/**
 * PLACEHOLDER dependencies so the Worker builds and serves before the engine/integration
 * modules are merged. Every engine/integration call throws "not wired yet".
 * The lead replaces this import in src/worker/index.ts with the real modules.
 */
import type { EngineApi, IntegrationFactories } from "./core/types.ts";
import type { AppDeps } from "./deps.ts";

function notWired(name: string): never {
  throw new Error(`${name} is not wired yet (placeholder deps)`);
}

export const placeholderEngine: EngineApi = {
  parseRelease: () => notWired("engine.parseRelease"),
  matchesRequest: () => notWired("engine.matchesRequest"),
  selectFile: () => notWired("engine.selectFile"),
  applyFilters: () => notWired("engine.applyFilters"),
  formatStream: () => notWired("engine.formatStream"),
};

export const placeholderIntegrations: IntegrationFactories = {
  parseMediaRequest: () => notWired("integrations.parseMediaRequest"),
  createMetaProvider: () => notWired("integrations.createMetaProvider"),
  createProwlarrSource: () => notWired("integrations.createProwlarrSource"),
  resolveInfoHashes: () => notWired("integrations.resolveInfoHashes"),
  createDebridProvider: () => notWired("integrations.createDebridProvider"),
};

export const placeholderDeps: AppDeps = {
  engine: placeholderEngine,
  integrations: placeholderIntegrations,
  builtinTemplates: [],
};
