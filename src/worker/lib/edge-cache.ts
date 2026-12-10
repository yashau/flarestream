/**
 * Small JSON store over the Workers Cache API (`caches.default`), for short-lived,
 * per-datacenter markers: play-burst coalescing and event de-duplication.
 *
 * Why not KV: KV is eventually consistent (a write can take up to ~60 s to be visible, even
 * in the same location), has a 60 s minimum TTL and a daily write quota. The Cache API is
 * local to the datacenter, visible immediately after `put`, free, and supports any
 * max-age. Entries may be evicted early, which is fine for best-effort de-duplication.
 *
 * Keys live under `<origin>/u/_cache/...`: every /u/* request runs the Worker first, so a
 * client can never be served one of these entries directly.
 */
import { sha256Hex } from "./kv-cache.ts";

/** The subset of the Cache interface we use (lets tests inject an in-memory fake). */
export interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

/** `caches.default`, or null where the Cache API is unavailable. */
export function defaultEdgeCache(): EdgeCache | null {
  try {
    return typeof caches === "undefined" ? null : caches.default;
  } catch {
    return null;
  }
}

export interface EdgeJson {
  get<T>(key: string): Promise<T | null>;
  /** ttlSeconds >= 1 */
  put(key: string, value: unknown, ttlSeconds: number): Promise<void>;
}

/** JSON get/put keyed by a hashed name; failures are swallowed (best-effort). */
export function edgeJson(cache: EdgeCache | null, origin: string, ns: string): EdgeJson {
  const req = async (key: string) =>
    new Request(`${origin}/u/_cache/${ns}/${(await sha256Hex(key)).slice(0, 40)}`);
  return {
    async get<T>(key: string) {
      if (!cache) return null;
      try {
        const hit = await cache.match(await req(key));
        return hit ? ((await hit.json()) as T) : null;
      } catch {
        return null;
      }
    },
    async put(key, value, ttlSeconds) {
      if (!cache) return;
      try {
        const res = new Response(JSON.stringify(value), {
          headers: {
            "content-type": "application/json",
            "cache-control": `max-age=${Math.max(1, Math.round(ttlSeconds))}`,
          },
        });
        await cache.put(await req(key), res);
      } catch {
        // best-effort
      }
    },
  };
}
