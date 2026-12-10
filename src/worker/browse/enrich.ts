/**
 * Shared plumbing for the art and ratings enrichers:
 * - the ids a built meta carries (IMDb, TMDB, TVDB), read from the meta itself;
 * - id-keyed lookups cached in KV (shared by every language and addon, so remote quotas are
 *   spent once per title), with an isolate memory in front and concurrent callers coalesced;
 * - a time budget per enricher: a slow remote service never holds up (or fails) a meta, its
 *   answer is still cached in the background for the next request;
 * - a small isolate memory of what the enrichers learned per title, which catalog pages read
 *   for free (no remote call and no KV read per catalog item).
 */
import type { BrowseCtx, Enricher, MetaDetail, MetaPreview, MetaQuery } from "./types.ts";

/** the most an enricher may add to a meta's response time */
export const ENRICH_BUDGET_MS = 1200;
/** per-call timeout for enricher lookups */
export const LOOKUP_TIMEOUT_MS = 2000;
/** isolate memory in front of KV */
const MEMORY_TTL_MS = 10 * 60_000;
const MEMORY_MAX = 2000;
/** what catalog previews may reuse */
const PREVIEW_TTL_MS = 6 * 3600_000;
const PREVIEW_MAX = 5000;

export interface TitleIds {
  imdb?: string;
  tmdb?: number;
  tvdb?: number;
}

const IMDB_RE = /^tt\d{1,10}$/;
const LEADING_IMDB_RE = /^(tt\d{1,10})(?::|$)/;
const IMDB_URL_RE = /imdb\.com\/title\/(tt\d{1,10})/;

function numericAfter(id: string, prefix: string): number | undefined {
  if (!id.startsWith(prefix)) return undefined;
  const n = Number(id.slice(prefix.length).split(":")[0]);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** A positive integer id from a remote field (number or numeric string), else undefined. */
export function positiveId(v: unknown): number | undefined {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : undefined;
}

/** The ids a meta carries: its own id, the default video, episode ids and the IMDb link. */
export function idsOf(meta: MetaDetail, q: MetaQuery): TitleIds {
  const ids: TitleIds = {};
  const imdb =
    [q.id, meta.id, meta.behaviorHints?.defaultVideoId, meta.videos?.[0]?.id]
      .map((v) => (v ? LEADING_IMDB_RE.exec(v)?.[1] : undefined))
      .find(Boolean) ??
    meta.links?.map((l) => IMDB_URL_RE.exec(l.url)?.[1]).find(Boolean) ??
    undefined;
  if (imdb && IMDB_RE.test(imdb)) ids.imdb = imdb;
  const tmdb = numericAfter(q.id, "tmdb:");
  const tvdb = numericAfter(q.id, "tvdb:");
  if (tmdb) ids.tmdb = tmdb;
  if (tvdb) ids.tvdb = tvdb;
  return ids;
}

// ----- isolate memory -----

class Lru<V> {
  private readonly map = new Map<string, { v: V; until: number }>();
  private readonly max: number;
  private readonly ttlMs: number;
  constructor(max: number, ttlMs: number) {
    this.max = max;
    this.ttlMs = ttlMs;
  }
  get(key: string, now: number): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.until <= now) {
      this.map.delete(key);
      return undefined;
    }
    return hit.v;
  }
  set(key: string, v: V, now: number, ttlMs = this.ttlMs): void {
    this.map.delete(key);
    this.map.set(key, { v, until: now + Math.min(ttlMs, this.ttlMs) });
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }
  clear(): void {
    this.map.clear();
  }
}

const memory = new Lru<{ v: unknown }>(MEMORY_MAX, MEMORY_TTL_MS);
const inflight = new Map<string, Promise<unknown>>();

/** What catalog previews may reuse for a title (filled by meta requests). */
export interface PreviewBits {
  logo?: string;
  imdbRating?: string;
}
const previews = new Lru<PreviewBits>(PREVIEW_MAX, PREVIEW_TTL_MS);

/** Forget everything held in this isolate (tests). */
export function resetEnrichMemory(): void {
  memory.clear();
  previews.clear();
  inflight.clear();
}

/** Every id form a catalog item for this title may carry. */
function previewKeys(type: string, ids: TitleIds, requested: string): string[] {
  const keys = new Set([`${type}:${requested}`]);
  if (ids.imdb) keys.add(`${type}:${ids.imdb}`);
  if (ids.tmdb) keys.add(`${type}:tmdb:${ids.tmdb}`);
  if (ids.tvdb) keys.add(`${type}:tvdb:${ids.tvdb}`);
  return [...keys];
}

/** Remember bits of a title for catalog previews (merged with what is already known). */
export function notePreview(
  type: string,
  ids: TitleIds,
  requested: string,
  bits: PreviewBits,
  now: number,
): void {
  if (!bits.logo && !bits.imdbRating) return;
  for (const key of previewKeys(type, ids, requested)) {
    previews.set(key, { ...previews.get(key, now), ...bits }, now);
  }
}

export function previewBits(type: string, id: string, now: number): PreviewBits | undefined {
  return previews.get(`${type}:${id}`, now);
}

// ----- cached lookups -----

/** What a lookup stores in KV: the answer, null when the remote service had none. */
export interface StoredLookup<T> {
  v: T | null;
}

export interface CachedLookup<T> {
  /** KV key ("browse:<area>:v1:…"); never contains a secret */
  key: string;
  /** seconds to keep a value (null = nothing found) */
  ttlSeconds(value: T | null): number;
  /** the remote call; throwing means "don't know" (nothing cached, next request asks again) */
  load(): Promise<T | null>;
}

/** memory → (coalesced) KV → remote, storing what the remote said (found or not). */
export async function cachedLookup<T>(ctx: BrowseCtx, l: CachedLookup<T>): Promise<T | null> {
  const mem = memory.get(l.key, ctx.now);
  if (mem) return mem.v as T | null;
  const running = inflight.get(l.key);
  if (running) return (await running) as T | null;
  const work = (async () => {
    try {
      const hit = await ctx.kv.get<StoredLookup<T>>(l.key, "json");
      if (hit && "v" in hit) {
        memory.set(l.key, hit, ctx.now);
        return hit.v;
      }
    } catch {
      // KV unavailable: ask the remote service
    }
    const v = await l.load();
    const ttl = Math.max(60, Math.round(l.ttlSeconds(v)));
    memory.set(l.key, { v }, ctx.now, ttl * 1000);
    ctx.background(async () => {
      try {
        const stored: StoredLookup<T> = { v };
        await ctx.kv.put(l.key, JSON.stringify(stored), { expirationTtl: ttl });
      } catch {
        // best-effort
      }
    });
    return v;
  })();
  inflight.set(l.key, work);
  try {
    return await work;
  } finally {
    inflight.delete(l.key);
  }
}

/**
 * The enriched meta if it is ready within the budget (and before the request's shared
 * `ctx.enrichBudget.until`), else the meta unchanged, flagging the shared budget late (the work
 * goes on in the background and fills the caches). Errors also give the meta unchanged.
 */
export async function withinBudget(
  meta: MetaDetail,
  ctx: BrowseCtx,
  work: Promise<MetaDetail>,
  budgetMs = ENRICH_BUDGET_MS,
): Promise<MetaDetail> {
  const settled = work.catch(() => meta);
  ctx.background(() => settled);
  const shared = ctx.enrichBudget;
  const waitMs = Math.max(0, Math.min(budgetMs, shared ? shared.until - Date.now() : budgetMs));
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), waitMs);
  });
  try {
    const out = await Promise.race([settled, late]);
    if (out) return out;
    if (shared) shared.late = true;
    return meta;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Runs every enricher's preview hook (memory only, never remote); a failing hook is skipped. */
export function enrichPreviews(
  metas: MetaPreview[],
  enrichers: readonly Enricher[],
  ctx: BrowseCtx,
): MetaPreview[] {
  let out = metas;
  for (const e of enrichers) {
    if (!e.enrichPreviews) continue;
    try {
      out = e.enrichPreviews(out, ctx);
    } catch {
      // keep the page as it was
    }
  }
  return out;
}
