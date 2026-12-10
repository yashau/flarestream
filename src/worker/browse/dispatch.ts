/**
 * Catalog and meta routing for /u/:token/catalog/… and /u/:token/meta/….
 *
 * Catalogs never answer with an error (Stremio shows an error row; an empty list hides the
 * row in every client):
 *   library id → routes/library.ts; unknown id, missing/invalid required extra (Nuvio TV asks
 *   Discover-only rows for their home board without extras), switched off, needed key
 *   missing, no provider yet, provider error or timeout → `{metas: []}`.
 * Settings are checked before any cache or provider call.
 *
 * Meta: fslib: ids → routes/library.ts; others → the first builder whose prefix matches, cached
 * in KV, then enrichers. Null means 404, so clients fall through to the next meta addon
 * (Cinemeta): when the addon switches FlareStream meta off, when no builder claims the id or
 * finds nothing for it, on a build error, and when the build is not done in META_TIMEOUT_MS
 * (nothing is known about the title then; the build goes on in the background and fills the
 * cache for the next request).
 * Time: the enrichers start together and share one budget that ends ENRICH_MARGIN_MS before
 * the deadline, so a slow art or ratings service never turns a built meta into a 404. A meta
 * that goes out without some of its enrichment is cached by clients for PARTIAL_CACHE_S only.
 */
import {
  catalogEnabled,
  catalogGenres,
  findCatalog,
  LIBRARY_CATALOG_ID,
  resolveBrowse,
  slotBinding,
  type BrowseSecret,
  type BrowseType,
  type CatalogDef,
} from "@shared/browse.ts";
import type { AddonRecord, Repo } from "../db/repo.ts";
import { browseKeys, deployVersion, errorMessage, redact, type BrowseKeys } from "../lib/env.ts";
import { withAttribution } from "./attribution.ts";
import { FSLIB_PREFIX } from "../library/groups.ts";
import { defer, originOf, type C, type ServerCtx } from "../routes/context.ts";
import { catalogResponse, metaResponse, stripJson } from "../routes/library.ts";
import { addonUrls } from "../routes/urls.ts";
import {
  CATALOG_TTL_S,
  cachedCatalog,
  cachedMeta,
  catalogCacheKey,
  META_TTL_S,
  metaKvKey,
} from "./cache.ts";
import { ENRICH_BUDGET_MS, enrichPreviews } from "./enrich.ts";
import { parseCatalogExtra, rawCatalogExtra } from "./extra.ts";
import { metaBuilderFor, providerTables, type ProviderTables } from "./providers.ts";
import type {
  BrowseCtx,
  CatalogExtraValues,
  EnrichBudget,
  Enricher,
  MetaDetail,
  MetaQuery,
} from "./types.ts";

/** client cache of an empty answer decided from settings alone (re-enabling shows in minutes) */
export const GATED_CACHE_S = 300;
/** client cache after a provider failure */
export const FAILED_CACHE_S = 60;
export const STALE_REVALIDATE_S = 6 * 3600;
/** a provider page must arrive within this */
export const CATALOG_TIMEOUT_MS = 8000;
/** a meta must arrive within this (Nuvio gives each addon 5 s: 1 s is left for the network) */
export const META_TIMEOUT_MS = 4000;
/** the enrichers give up this long before META_TIMEOUT_MS, so a meta built late still goes out */
export const ENRICH_MARGIN_MS = 250;
/** client cache of a meta that went out without some of its art or ratings (cut for time) */
export const PARTIAL_CACHE_S = 60;

type Found = { addon: AddonRecord; repo: Repo };

const SECRET_KEY: Record<BrowseSecret, keyof BrowseKeys> = {
  TMDB_API_KEY: "tmdb",
  MAL_CLIENT_ID: "mal",
  MDBLIST_API_KEY: "mdblist",
};

const browseType = (t: string | undefined): BrowseType | null =>
  t === "movie" || t === "series" ? t : null;

/** Why a catalog request gets an empty list without asking a provider (null: ask it). */
export function gateReason(
  def: CatalogDef,
  extra: CatalogExtraValues,
  keys: BrowseKeys,
  enabled: boolean,
  now: number,
): string | null {
  if (def.placement === "search" && !extra.search) return "search required";
  if (def.placement === "discover") {
    if (!extra.genre) return "genre required";
    if (!catalogGenres(def, now).includes(extra.genre)) return "unknown genre";
  }
  if (!enabled) return "disabled";
  if (def.requires && !keys[SECRET_KEY[def.requires]]) return "key missing";
  return null;
}

function browseCtx(c: C, sc: ServerCtx, addon: AddonRecord): BrowseCtx {
  return {
    keys: browseKeys(c.env),
    settings: resolveBrowse(addon.filters.browse),
    kv: c.env.CACHE,
    edge: sc.edgeCache(c.env),
    origin: originOf(c),
    manifestUrl: addonUrls(originOf(c), addon.token).manifestUrl,
    fetch: (input, init) => fetch(input, init),
    signal: c.req.raw.signal,
    now: sc.now(),
    background: (work) => defer(c, work),
    deployVersion: deployVersion(c.env),
  };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

function empty(c: C, maxAge: number): Response {
  c.header("Cache-Control", `private, max-age=${maxAge}`);
  return c.json({ metas: [], cacheMaxAge: maxAge });
}

export async function browseCatalog(
  c: C,
  sc: ServerCtx,
  found: Found,
  tables: ProviderTables = providerTables(),
): Promise<Response> {
  const id = stripJson(c.req.param("id"));
  if (id === LIBRARY_CATALOG_ID) return catalogResponse(c, sc, found);
  const type = browseType(c.req.param("type"));
  const def = type ? findCatalog(type, id) : undefined;
  if (!def || !type) return empty(c, GATED_CACHE_S);
  const ctx = browseCtx(c, sc, found.addon);
  const extra = parseCatalogExtra(rawCatalogExtra(c.req.url));
  const enabled = catalogEnabled(ctx.settings, def);
  if (gateReason(def, extra, ctx.keys, enabled, ctx.now)) return empty(c, GATED_CACHE_S);
  const provider = tables.catalogs.get(def.id);
  if (!provider) return empty(c, GATED_CACHE_S);
  const slot = def.slot !== undefined ? slotBinding(ctx.settings, type, def.slot) : undefined;
  const q = { def, extra, ...(slot ? { slot } : {}) };
  try {
    const page = await withTimeout(
      cachedCatalog(ctx.edge, ctx.origin, catalogCacheKey(q, ctx), async () => {
        const res = await provider.list(q, ctx);
        return { metas: res.metas, ttlSeconds: res.ttlSeconds ?? CATALOG_TTL_S };
      }),
      CATALOG_TIMEOUT_MS,
    );
    if (page.metas.length === 0) return empty(c, FAILED_CACHE_S);
    c.header(
      "Cache-Control",
      `private, max-age=${page.ttlSeconds}, stale-while-revalidate=${STALE_REVALIDATE_S}`,
    );
    const metas = enrichPreviews(page.metas, tables.enrichers, ctx);
    return c.json({ metas, cacheMaxAge: page.ttlSeconds });
  } catch (err) {
    console.warn(redact(`browse catalog ${type}/${def.id}: ${errorMessage(err)}`, c.env));
    return empty(c, FAILED_CACHE_S);
  }
}

interface MetaAnswer {
  meta: MetaDetail;
  ttlSeconds: number;
  /** some enrichment was cut for time */
  partial: boolean;
}

/** How far a meta request got: the meta as enriched so far (null: not built yet). */
interface Progress {
  meta: MetaDetail | null;
  ttlSeconds: number;
}

/** Runs the enrichers over a built meta, all of them done by `until`. */
async function enrichAll(
  built: MetaDetail,
  q: MetaQuery,
  ctx: BrowseCtx,
  enrichers: readonly Enricher[],
  until: number,
  progress: Progress,
): Promise<{ meta: MetaDetail; partial: boolean }> {
  const budget: EnrichBudget = { until, late: false };
  const ectx: BrowseCtx = { ...ctx, enrichBudget: budget };
  // every enricher starts at once on the built meta, so their remote lookups (cached and
  // coalesced per key, enrich.ts) run side by side instead of one budget after another; the
  // pass below applies them in order, each finding its lookups in flight or done
  for (const e of enrichers) {
    void Promise.resolve()
      .then(() => e.enrich(built, q, ectx))
      .catch(() => undefined);
  }
  let meta = built;
  for (const e of enrichers) {
    try {
      meta = await e.enrich(meta, q, ectx);
    } catch {
      // an enricher failure keeps the meta as it was
    }
    progress.meta = meta;
  }
  return { meta, partial: budget.late };
}

/** The built (and enriched) meta for a non-library id, or null (→ 404). */
async function buildMeta(
  q: MetaQuery,
  ctx: BrowseCtx,
  tables: ProviderTables,
  deadline: number,
  progress: Progress,
): Promise<MetaAnswer | null> {
  const builder = metaBuilderFor(tables.meta, q.id);
  if (!builder) return null;
  const key = metaKvKey(q, ctx.settings.language, ctx.deployVersion);
  const stored = cachedMeta(
    ctx.kv,
    key,
    async () => {
      const res = await builder.build(q, ctx);
      return res ? { meta: res.meta, ttlSeconds: res.ttlSeconds ?? META_TTL_S } : null;
    },
    (work) => ctx.background(work),
  );
  // a cold build that outlives META_TIMEOUT_MS (a 404 now) still finishes and fills the cache,
  // so the client's next request is warm; its failure is logged by the caller, not here
  ctx.background(() => stored.catch(() => null));
  const built = await stored;
  if (!built) return null;
  progress.ttlSeconds = built.ttlSeconds;
  const until = Math.min(Date.now() + ENRICH_BUDGET_MS, deadline - ENRICH_MARGIN_MS);
  const out = await enrichAll(built.meta, q, ctx, tables.enrichers, until, progress);
  return { ...out, ttlSeconds: built.ttlSeconds };
}

function metaAnswer(c: C, out: MetaAnswer): Response {
  const maxAge = out.partial ? PARTIAL_CACHE_S : Math.min(out.ttlSeconds, 86_400);
  c.header(
    "Cache-Control",
    out.partial
      ? `private, max-age=${maxAge}`
      : `private, max-age=${maxAge}, stale-while-revalidate=${STALE_REVALIDATE_S}`,
  );
  return c.json({ meta: withAttribution(out.meta), cacheMaxAge: maxAge });
}

/** The meta response, or null for a 404. */
export async function browseMeta(
  c: C,
  sc: ServerCtx,
  found: Found,
  tables: ProviderTables = providerTables(),
): Promise<Response | null> {
  const id = stripJson(c.req.param("id"));
  if (id.startsWith(FSLIB_PREFIX)) return metaResponse(c, sc, found);
  const type = browseType(c.req.param("type"));
  if (!type) return null;
  const ctx = browseCtx(c, sc, found.addon);
  if (!ctx.settings.meta) return null;
  const deadline = Date.now() + META_TIMEOUT_MS;
  const progress: Progress = { meta: null, ttlSeconds: 0 };
  try {
    const out = await withTimeout(
      buildMeta({ type, id }, ctx, tables, deadline, progress),
      META_TIMEOUT_MS,
    );
    return out ? metaAnswer(c, out) : null;
  } catch (err) {
    console.warn(redact(`browse meta ${type}/${id}: ${errorMessage(err)}`, c.env));
    // built, but its enrichment was still running at the deadline: what there is, briefly
    const { meta, ttlSeconds } = progress;
    return meta ? metaAnswer(c, { meta, ttlSeconds, partial: true }) : null;
  }
}
