import type { IntegrationFactories } from "../core/types.ts";
import { createKvCache } from "../lib/kv-cache.ts";
import { SOURCE_CACHE_PREFIX } from "../sources/pool.ts";
import { createAnimeIdResolver, type AnimeIdIndex } from "./ids.ts";
import { resolveKitsuRequest } from "./request.ts";

/** one resolver per KV namespace and isolate, so its bucket memo is shared by requests */
const resolvers = new WeakMap<object, AnimeIdIndex>();
const NO_CACHE = {};

/**
 * The shared anime id index over a KV namespace (stream requests and browse meta). It lives
 * under the sources' cache prefix, so sources (ctx.cache) read the same index.
 */
export function animeIdIndex(cache: KVNamespace | undefined): AnimeIdIndex {
  const key = cache ?? NO_CACHE;
  let ids = resolvers.get(key);
  if (!ids) {
    ids = createAnimeIdResolver({ store: createKvCache(cache, SOURCE_CACHE_PREFIX) });
    resolvers.set(key, ids);
  }
  return ids;
}

export const resolveKitsu: NonNullable<IntegrationFactories["resolveKitsu"]> = (req, deps) =>
  resolveKitsuRequest(req, {
    ids: animeIdIndex(deps.cache),
    meta: deps.meta,
    background: deps.background,
  });
