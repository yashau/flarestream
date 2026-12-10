/**
 * Optional, typed JSON cache over a KV namespace. Every method is a no-op when the
 * namespace is undefined, and KV failures are swallowed: the cache must never turn a
 * working request into a failing one.
 */

/** Cloudflare KV rejects expirationTtl below 60 seconds. */
export const KV_MIN_TTL_SECONDS = 60;

export interface KvCache {
  get<T>(key: string): Promise<T | null>;
  put<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
}

export function createKvCache(ns: KVNamespace | undefined, prefix = ""): KvCache {
  return {
    async get<T>(key: string): Promise<T | null> {
      if (!ns) return null;
      try {
        return await ns.get<T>(prefix + key, "json");
      } catch {
        return null;
      }
    },
    async put<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
      if (!ns) return;
      try {
        await ns.put(prefix + key, JSON.stringify(value), {
          expirationTtl: Math.max(KV_MIN_TTL_SECONDS, Math.round(ttlSeconds)),
        });
      } catch {
        // cache is best-effort
      }
    },
    async delete(key: string): Promise<void> {
      if (!ns) return;
      try {
        await ns.delete(prefix + key);
      } catch {
        // cache is best-effort
      }
    },
  };
}

/** Lowercase hex SHA-256 — used to key caches by secret material without storing it. */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return toHex(new Uint8Array(digest));
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}
