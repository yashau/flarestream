/**
 * src/worker/core/types.ts (shared with the SPA for the filter preview) names this Workers
 * binding in factory signatures the SPA never calls. Opaque here so the web project type-checks
 * without pulling in the Workers runtime types.
 */
declare type KVNamespace = never;
