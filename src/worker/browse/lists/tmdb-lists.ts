/**
 * TMDB sources for list slots: a TMDB list, a collection, or a discover query.
 *
 * Lists mix movies and series 20 to a page, so one type's items cannot be paged by TMDB's own
 * pages (Stremio asks for skip = items it already has). The whole list (up to
 * MAX_LIST_PAGES pages) is read once, kept in the Cache API for LIST_TTL_S, and sliced.
 * Collections come whole in one call. Discover pages map straight onto TMDB pages.
 */
import type { BrowseType } from "@shared/browse.ts";
import { parseSort } from "@shared/list-refs.ts";
import { edgeJson } from "../../lib/edge-cache.ts";
import { MAX_OUTBOUND_CONNECTIONS, settledWithLimit } from "../../lib/http.ts";
import type { TmdbApi } from "../tmdb/api.ts";
import type { BrowseCtx, MetaPreview } from "../types.ts";
import { itemIsType, tmdbKind, tmdbPreviews, usableItem, type TmdbItem } from "./tmdb-items.ts";

/** items per catalog page (TMDB's own page size) */
export const TMDB_PAGE_SIZE = 20;
/** most pages of one TMDB list read (400 items) */
export const MAX_LIST_PAGES = 20;
/** TMDB serves no discover page past this */
export const MAX_DISCOVER_PAGE = 500;
/** how long a whole TMDB list or collection is kept */
export const LIST_TTL_S = 6 * 3600;
/** Cache API namespace of whole lists/collections (TmdbItem[]): bump when the stored shape changes */
export const TMDB_LISTS_EDGE_NS = "browse-tmdb-lists-v1";

interface Paged<T> {
  page?: number;
  total_pages?: number;
  results?: T[];
  items?: T[];
}

const today = (now: number) => new Date(now).toISOString().slice(0, 10);

function released(item: TmdbItem, type: BrowseType, now: number): boolean {
  const date = type === "movie" ? item.release_date : item.first_air_date;
  return !!date && date <= today(now);
}

/** Cached whole-source items; empty answers are not kept. */
async function cachedItems(
  ctx: BrowseCtx,
  key: string,
  load: () => Promise<TmdbItem[]>,
): Promise<TmdbItem[]> {
  const store = edgeJson(ctx.edge, ctx.origin, TMDB_LISTS_EDGE_NS);
  const hit = await store.get<TmdbItem[]>(key);
  if (Array.isArray(hit)) return hit;
  const items = await load();
  if (items.length > 0) await store.put(key, items, LIST_TTL_S);
  return items;
}

async function slicePage(
  api: TmdbApi,
  all: TmdbItem[],
  type: BrowseType,
  skip: number,
  ctx: BrowseCtx,
): Promise<MetaPreview[]> {
  let items = all.filter((i) => usableItem(i, ctx));
  if (ctx.settings.hideUnreleased) items = items.filter((i) => released(i, type, ctx.now));
  return tmdbPreviews(api, items.slice(skip, skip + TMDB_PAGE_SIZE), type, ctx);
}

/** One page of a TMDB list's items of `type`. */
export async function tmdbListPage(
  api: TmdbApi,
  listId: number,
  type: BrowseType,
  skip: number,
  ctx: BrowseCtx,
): Promise<MetaPreview[]> {
  const language = ctx.settings.language;
  const all = await cachedItems(ctx, `list:${listId}:${language}`, async () => {
    const first = await api.get<Paged<TmdbItem>>(`/list/${listId}`, { language, page: 1 });
    if (!first) return [];
    const pages = Math.min(first.total_pages ?? 1, MAX_LIST_PAGES);
    const rest = await settledWithLimit(
      Array.from({ length: Math.max(0, pages - 1) }, (_, i) => i + 2),
      MAX_OUTBOUND_CONNECTIONS,
      (page) => api.get<Paged<TmdbItem>>(`/list/${listId}`, { language, page }),
    );
    const items = [...(first.items ?? [])];
    for (const r of rest) {
      // a missing middle page would shift every later item: keep what came before it
      if (r.status !== "fulfilled" || !r.value) break;
      items.push(...(r.value.items ?? []));
    }
    return items;
  });
  return slicePage(
    api,
    all.filter((i) => itemIsType(i, type)),
    type,
    skip,
    ctx,
  );
}

/** One page of a TMDB collection (movies), ordered by release date (undated last). */
export async function tmdbCollectionPage(
  api: TmdbApi,
  collectionId: number,
  type: BrowseType,
  skip: number,
  sort: string | undefined,
  ctx: BrowseCtx,
): Promise<MetaPreview[]> {
  if (type !== "movie") return [];
  const language = ctx.settings.language;
  const parts = await cachedItems(ctx, `collection:${collectionId}:${language}`, async () => {
    const c = await api.get<{ parts?: TmdbItem[] }>(`/collection/${collectionId}`, { language });
    return c?.parts ?? [];
  });
  const desc = sort ? parseSort(sort)?.order === "desc" : false;
  const sorted = [...parts].sort((a, b) => {
    const l = a.release_date || (desc ? "" : "9999");
    const r = b.release_date || (desc ? "" : "9999");
    return desc ? r.localeCompare(l) : l.localeCompare(r);
  });
  return slicePage(api, sorted, type, skip, ctx);
}

/** The TMDB /discover query for a slot's whitelisted params and the addon's settings. */
export function discoverQuery(
  params: Record<string, string>,
  sort: string | undefined,
  page: number,
  ctx: BrowseCtx,
): Record<string, string | number | boolean> {
  const q: Record<string, string | number | boolean> = { ...params };
  const sortBy = sort?.trim();
  if (!q.sort_by) q.sort_by = sortBy && sortBy !== "default" ? sortBy : "popularity.desc";
  if (q.with_watch_providers) {
    q.watch_region ??= ctx.settings.region;
    q.with_watch_monetization_types ??= "flatrate|free|ads";
  }
  q.language = ctx.settings.language;
  q.include_adult = ctx.settings.includeAdult;
  q.page = page;
  return q;
}

/** One page of a TMDB discover query. */
export async function tmdbDiscoverPage(
  api: TmdbApi,
  params: Record<string, string>,
  type: BrowseType,
  skip: number,
  sort: string | undefined,
  ctx: BrowseCtx,
): Promise<MetaPreview[]> {
  const page = Math.floor(skip / TMDB_PAGE_SIZE) + 1;
  if (page > MAX_DISCOVER_PAGE) return [];
  const res = await api.get<Paged<TmdbItem>>(
    `/discover/${tmdbKind(type)}`,
    discoverQuery(params, sort, page, ctx),
  );
  // nothing is left out (TMDB applies include_adult), so pages stay aligned with skip
  const items = (res?.results ?? [])
    .filter((i) => Number.isInteger(i.id))
    .slice(skip % TMDB_PAGE_SIZE);
  return tmdbPreviews(api, items, type, ctx);
}
