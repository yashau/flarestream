/**
 * Connection pool shared by every source of one search. Workers allow 6 simultaneous
 * connections per invocation; all sources together stay at or below the pool's limit
 * (MAX_OUTBOUND_CONNECTIONS). A slot is held until the response body has been read, so
 * an unread body never pins a connection the pool thinks is free.
 */
import type { SourceCache } from "../core/types.ts";
import { createKvCache } from "../lib/kv-cache.ts";

export interface ConnectionPool {
  /** run `fn` once a slot is free (FIFO) */
  run<T>(fn: () => Promise<T>): Promise<T>;
  /** global fetch through the pool; the body is buffered before the slot is released */
  fetch: typeof fetch;
  /** requests running right now (tests) */
  active(): number;
}

const NULL_BODY = new Set([101, 103, 204, 205, 304]);

export function createConnectionPool(limit: number, base: typeof fetch = fetch): ConnectionPool {
  const max = Math.max(1, limit);
  let running = 0;
  const waiting: (() => void)[] = [];

  const acquire = async () => {
    if (running < max) {
      running++;
      return;
    }
    // the releasing call hands its slot straight to us (running stays the same)
    await new Promise<void>((resolve) => waiting.push(resolve));
  };
  const release = () => {
    const next = waiting.shift();
    if (next) next();
    else running--;
  };

  async function run<T>(fn: () => Promise<T>): Promise<T> {
    await acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  const pooledFetch: typeof fetch = (input, init) =>
    run(async () => {
      const res = await base(input, init);
      if (NULL_BODY.has(res.status) || res.body === null) return res;
      const body = await res.arrayBuffer();
      return new Response(body, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      });
    });

  return { run, fetch: pooledFetch, active: () => running };
}

/** key prefix of every source cache entry in KV */
export const SOURCE_CACHE_PREFIX = "src:";

/**
 * What pooledCache stores: the value and when it was stored (ms), so a search can refuse
 * search answers older than its freshness bound. Anything else under the prefix (written
 * before entries carried a time) reads as a miss.
 */
export interface SourceCacheEntry<T = unknown> {
  storedAt: number;
  value: T;
}

function isEntry(v: unknown): v is SourceCacheEntry {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as SourceCacheEntry).storedAt === "number" &&
    "value" in v
  );
}

export interface PooledCacheOptions {
  /** clock, ms (default Date.now) */
  now?: () => number;
  /** `results` entries older than this are misses (default: none, the TTL decides) */
  resultsMaxAgeS?: number;
}

/** A KV-backed SourceCache whose calls also go through the pool (KV calls are connections too). */
export function pooledCache(
  ns: KVNamespace | undefined,
  pool: ConnectionPool,
  prefix = SOURCE_CACHE_PREFIX,
  opts: PooledCacheOptions = {},
): SourceCache {
  const kv = createKvCache(ns, prefix);
  const now = opts.now ?? Date.now;
  return {
    async get<T>(key: string, get?: { results?: boolean }): Promise<T | null> {
      if (!ns) return null;
      const entry = await pool.run(() => kv.get<unknown>(key));
      if (!isEntry(entry)) return null;
      const maxAgeS = get?.results ? opts.resultsMaxAgeS : undefined;
      if (maxAgeS !== undefined && now() - entry.storedAt >= maxAgeS * 1000) return null;
      return entry.value as T;
    },
    put: (key, value, ttl) =>
      ns
        ? pool.run(() => kv.put<SourceCacheEntry>(key, { storedAt: now(), value }, ttl))
        : Promise.resolve(),
  };
}
