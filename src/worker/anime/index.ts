import type { IntegrationFactories } from "../core/types.ts";
import { createKvCache } from "../lib/kv-cache.ts";
import { SOURCE_CACHE_PREFIX } from "../sources/pool.ts";
import { createAnimeIdResolver, type AnimeIdResolver } from "./ids.ts";
import { resolveKitsuRequest } from "./request.ts";

/** one resolver per KV namespace and isolate, so its bucket memo is shared by requests */
const resolvers = new WeakMap<object, AnimeIdResolver>();
const NO_CACHE = {};

export const resolveKitsu: NonNullable<IntegrationFactories["resolveKitsu"]> = (req, deps) => {
  const key = deps.cache ?? NO_CACHE;
  let ids = resolvers.get(key);
  if (!ids) {
    // under the sources' cache prefix, so sources (ctx.cache) read the same index
    ids = createAnimeIdResolver({ store: createKvCache(deps.cache, SOURCE_CACHE_PREFIX) });
    resolvers.set(key, ids);
  }
  return resolveKitsuRequest(req, { ids, meta: deps.meta, background: deps.background });
};
