/**
 * A KV namespace that remembers nothing: every read misses and every write is dropped. The
 * admin preview's ?cold=1 runs a search over it, so its stage times are those of a cold
 * request (meta, source answers, the library listing, cache-check answers all fetched again),
 * while the real cache is neither read nor overwritten by the diagnostic.
 *
 * What lives outside KV stays warm: D1 (configured sources, learned hashes, hash lists, which
 * have no cache in front of them anyway) and the few values an isolate keeps in memory.
 */
export function coldKv(): KVNamespace {
  const kv = {
    get: async () => null,
    getWithMetadata: async () => ({ value: null, metadata: null, cacheStatus: null }),
    put: async () => {},
    delete: async () => {},
    list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
  };
  return kv as unknown as KVNamespace;
}
