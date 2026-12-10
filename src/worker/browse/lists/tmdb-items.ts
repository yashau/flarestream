/**
 * TMDB list/collection/discover items → catalog previews with ids other stream addons
 * understand: the IMDb id ("tt…") from TMDB's external_ids, else "tmdb:<id>" (which this addon
 * serves). TMDB items carry no IMDb id, so each needs one lookup; the answer is kept in the
 * Cache API for a month (free, no write quota) and lookups run at most
 * MAX_OUTBOUND_CONNECTIONS at a time.
 */
import type { BrowseType } from "@shared/browse.ts";
import { edgeJson } from "../../lib/edge-cache.ts";
import { MAX_OUTBOUND_CONNECTIONS, settledWithLimit } from "../../lib/http.ts";
import { tmdbImage, type TmdbApi } from "../tmdb/api.ts";
import type { BrowseCtx, MetaPreview } from "../types.ts";

/** how long a TMDB → IMDb id answer is kept (ids do not change) */
export const IMDB_ID_TTL_S = 30 * 86_400;
/** Cache API namespace of TMDB → IMDb answers ({imdb}): bump when the stored shape changes */
export const IMDB_ID_EDGE_NS = "browse-tmdb-imdb-v1";

/** The fields of a TMDB list/collection/discover result we read. */
export interface TmdbItem {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  adult?: boolean;
}

export const tmdbKind = (type: BrowseType) => (type === "movie" ? "movie" : "tv");

/** Whether a mixed-list item has the requested type (lists hold both; no media_type = movie). */
export function itemIsType(item: TmdbItem, type: BrowseType): boolean {
  return (item.media_type ?? "movie") === tmdbKind(type);
}

/** The IMDb id of a TMDB title (cached), or null when TMDB has none or the call fails. */
async function imdbIdOf(
  api: TmdbApi,
  type: BrowseType,
  tmdbId: number,
  ctx: BrowseCtx,
): Promise<string | null> {
  const store = edgeJson(ctx.edge, ctx.origin, IMDB_ID_EDGE_NS);
  const key = `${tmdbKind(type)}:${tmdbId}`;
  const hit = await store.get<{ imdb: string | null }>(key);
  if (hit) return hit.imdb;
  const ext = await api.get<{ imdb_id?: string | null }>(
    `/${tmdbKind(type)}/${tmdbId}/external_ids`,
  );
  const imdb = ext?.imdb_id && /^tt\d+$/.test(ext.imdb_id) ? ext.imdb_id : null;
  // remember "none" too, but not a failed call (that throws past this)
  await store.put(key, { imdb }, IMDB_ID_TTL_S);
  return imdb;
}

/** Whether a whole-list item may be shown (filter BEFORE cutting pages, see paging.ts). */
export function usableItem(item: TmdbItem, ctx: BrowseCtx): boolean {
  return Number.isInteger(item.id) && (ctx.settings.includeAdult || !item.adult);
}

function preview(item: TmdbItem, type: BrowseType, id: string): MetaPreview {
  const name =
    item.title || item.name || item.original_title || item.original_name || `TMDB ${item.id}`;
  const date = type === "movie" ? item.release_date : item.first_air_date;
  const year = date?.slice(0, 4);
  const out: MetaPreview = { id, type, name };
  const poster = tmdbImage(item.poster_path, "w342");
  const background = tmdbImage(item.backdrop_path, "w780");
  if (poster) out.poster = poster;
  if (background) out.background = background;
  if (item.overview) out.description = item.overview;
  if (year && /^\d{4}$/.test(year)) out.releaseInfo = year;
  return out;
}

/**
 * Previews for `items` (already filtered and cut to one page), one per item and in order: a
 * page never shrinks here, so the client's next skip stays aligned with the source.
 */
export async function tmdbPreviews(
  api: TmdbApi,
  items: readonly TmdbItem[],
  type: BrowseType,
  ctx: BrowseCtx,
): Promise<MetaPreview[]> {
  const ids = await settledWithLimit(items, MAX_OUTBOUND_CONNECTIONS, (i) =>
    imdbIdOf(api, type, i.id, ctx),
  );
  return items.map((item, n) => {
    const r = ids[n];
    const imdb = r?.status === "fulfilled" ? r.value : null;
    return preview(item, type, imdb ?? `tmdb:${item.id}`);
  });
}
