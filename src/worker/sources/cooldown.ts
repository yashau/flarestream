/**
 * Pausing a public source that refuses us. Popular sites answer HTTP 429 (or 403) to whole
 * address ranges, Cloudflare Worker egress included. Retrying only digs deeper, so the
 * first refusal stores a short "cooling down" marker in the shared cache (for Retry-After
 * when given, within bounds) and every search until it expires fails at once, readably,
 * without a request.
 */
import type { SourceContext } from "../core/types.ts";
import { isHttpError } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const COOLDOWN_CACHE_PREFIX = "cooldown:v1:";
// a marker is state kept across deploys (lib/deploy-cache.ts): the site still refuses us

/** shortest and longest pause (KV keeps nothing for less than 60 s) */
export const COOLDOWN_MIN_S = 60;
export const COOLDOWN_MAX_S = 15 * 60;
/** statuses that pause the source */
const REFUSALS = new Set([403, 429]);
/** sent to public sites so their operators can tell what is asking */
export const PUBLIC_SOURCE_USER_AGENT = "FlareStream/1.0 (private Stremio addon; search API)";

export interface Marker {
  status: number;
  until: number;
}

export interface SourceCooldown {
  /** Runs one request unless the source is paused; a refusal pauses it and throws. */
  run<T>(request: () => Promise<T>): Promise<T>;
}

/** `name`: the source's display name; `host`: the site, for messages and the cache key. */
export function sourceCooldown(ctx: SourceContext, name: string, host: string): SourceCooldown {
  const key = async () => `${COOLDOWN_CACHE_PREFIX}${(await sha256Hex(host)).slice(0, 32)}`;
  const refused = (status: number, seconds: number) =>
    new Error(`${name}: ${host} refused the request (HTTP ${status}); paused for ${seconds} s`);

  return {
    async run(request) {
      const marker = await ctx.cache.get<Marker>(await key());
      const left = marker ? Math.ceil((marker.until - ctx.now()) / 1000) : 0;
      if (marker && left > 0) throw refused(marker.status, left);
      try {
        return await request();
      } catch (err) {
        if (!isHttpError(err) || err.status === null || !REFUSALS.has(err.status)) throw err;
        const seconds = Math.min(
          COOLDOWN_MAX_S,
          Math.max(COOLDOWN_MIN_S, Math.ceil((err.retryAfterMs ?? 0) / 1000)),
        );
        const next: Marker = { status: err.status, until: ctx.now() + seconds * 1000 };
        await ctx.cache.put(await key(), next, seconds);
        throw refused(err.status, seconds);
      }
    },
  };
}
