/**
 * Browse caches:
 * - catalog pages: the Cache API (per datacenter, free, no write quota). A page is the same for
 *   everyone with the same inputs, so the key is built from every input a provider sees.
 * - built meta: KV (shared by all datacenters), keyed by language, type and id. Enrichers run
 *   after it, so per-addon art/ratings settings never fork the cache.
 * Empty results are never cached (a failed or rate-limited remote service is asked again next time).
 *
 * Every cache is per deploy below this module (lib/deploy-cache.ts scopes the KV namespace and
 * the Cache API); these two keys also name the deployed version themselves, which predates it.
 */
import { edgeJson, type EdgeCache } from "../lib/edge-cache.ts";
import { catalogKey } from "@shared/browse.ts";
import { UNVERSIONED } from "../lib/env.ts";
import type { BrowseCtx, CatalogQuery, MetaDetail, MetaQuery, MetaPreview } from "./types.ts";

/** default lifetime of a catalog page */
export const CATALOG_TTL_S = 3600;
/** default lifetime of a built meta */
export const META_TTL_S = 3 * 86_400;
export const META_KV_PREFIX = "browse:meta:v2:";
/** Cache API namespace of catalog pages: bump its version when CachedPage changes (cache-shapes.test.ts) */
export const BROWSE_CATALOG_EDGE_NS = "browse-catalog-v2";

const versionOf = (ctx: Pick<BrowseCtx, "deployVersion">) => ctx.deployVersion || UNVERSIONED;

/** Every input that can change a catalog page (settings gating happens before this). */
export function catalogCacheKey(q: CatalogQuery, ctx: BrowseCtx): string {
  const s = ctx.settings;
  return JSON.stringify([
    versionOf(ctx),
    catalogKey(q.def.type, q.def.id),
    q.extra.genre,
    q.extra.search?.toLowerCase() ?? null,
    q.extra.skip,
    s.language,
    s.region,
    s.includeAdult,
    s.maxCertification,
    s.hideUnreleased,
    s.animeSearch,
    q.slot ? [q.slot.source, q.slot.ref, q.slot.sort ?? null] : null,
  ]);
}

export interface CachedPage {
  metas: MetaPreview[];
  ttlSeconds: number;
}

/** The cached page, or compute → store (non-empty only) → return. */
export async function cachedCatalog(
  edge: EdgeCache | null,
  origin: string,
  key: string,
  compute: () => Promise<CachedPage>,
): Promise<CachedPage> {
  const store = edgeJson(edge, origin, BROWSE_CATALOG_EDGE_NS);
  const hit = await store.get<CachedPage>(key);
  if (hit && Array.isArray(hit.metas)) return hit;
  const page = await compute();
  if (page.metas.length > 0) await store.put(key, page, page.ttlSeconds);
  return page;
}

/** KV key of a built meta: per deployed version, language, type and id. */
export const metaKvKey = (q: MetaQuery, language: string, deployVersion?: string) =>
  `${META_KV_PREFIX}${deployVersion || UNVERSIONED}:${language}:${q.type}:${q.id}`;

export interface CachedMeta {
  meta: MetaDetail;
  ttlSeconds: number;
}

/**
 * The cached built meta, or build → store → return (null: nothing built, nothing stored). With
 * `background`, the store does not hold up the answer (a large meta is a slow KV write).
 */
export async function cachedMeta(
  kv: KVNamespace,
  key: string,
  build: () => Promise<CachedMeta | null>,
  background?: BrowseCtx["background"],
): Promise<CachedMeta | null> {
  try {
    const hit = await kv.get<CachedMeta>(key, "json");
    if (hit?.meta) return hit;
  } catch {
    // KV unavailable: build
  }
  const built = await build();
  if (built) {
    const store = async () => {
      try {
        // KV's minimum TTL is 60 s
        await kv.put(key, JSON.stringify(built), {
          expirationTtl: Math.max(60, Math.round(built.ttlSeconds)),
        });
      } catch {
        // best-effort
      }
    };
    if (background) background(store);
    else await store();
  }
  return built;
}
