/**
 * MDBList lists for list slots (needs MDBLIST_API_KEY; empty without it).
 *
 * GET https://api.mdblist.com/lists/{id | user/slug}/items?limit&offset&mediatype&sort&order
 * with `unified=true` (one array, list order) and `append_to_response=genres,poster`. The free tier
 * allows about 1000 requests a day, so the list is read in blocks of MDBLIST_PAGE_SIZE items,
 * each (list, type, sort, block) kept in the Cache API for MDBLIST_TTL_S and shared by every
 * addon of the instance. Pages are cut from the filtered blocks (paging.ts), so leaving adult
 * titles out never repeats items on the next page. The key goes in the `apikey` query
 * parameter, so the URL is treated as secret (fetchJson never prints it).
 */
import type { BrowseType } from "@shared/browse.ts";
import { parseSort } from "@shared/list-refs.ts";
import { edgeJson } from "../../lib/edge-cache.ts";
import { fetchJson } from "../../lib/http.ts";
import { filteredPage } from "./paging.ts";
import { TMDB_IMAGE_BASE } from "../tmdb/api.ts";
import type { BrowseCtx, MetaPreview } from "../types.ts";

export const MDBLIST_API = "https://api.mdblist.com";
/** items per page (one quota request each) */
export const MDBLIST_PAGE_SIZE = 100;
/** how long one list page is kept */
export const MDBLIST_TTL_S = 6 * 3600;
export const MDBLIST_TIMEOUT_MS = 6000;
/** Cache API namespace of list blocks (MdblistItem[]): bump when the stored shape changes */
export const MDBLIST_EDGE_NS = "browse-mdblist-v2";
/** most blocks read for one page */
export const MDBLIST_MAX_BLOCKS = 20;

/** The fields of an MDBList list item we read. */
export interface MdblistItem {
  id?: number | null;
  title?: string | null;
  imdb_id?: string | null;
  tvdb_id?: number | null;
  mediatype?: string | null;
  release_year?: number | string | null;
  poster?: string | null;
  adult?: number | boolean | null;
  /** with append_to_response=genres: lowercase genre names */
  genres?: string[] | null;
}

const mediatype = (type: BrowseType) => (type === "movie" ? "movie" : "show");

/** Keyless poster by IMDb id (the image service Cinemeta uses). */
export const metahubPoster = (imdb: string) =>
  `https://images.metahub.space/poster/small/${imdb}/img`;

function posterOf(item: MdblistItem, imdb: string | null): string | undefined {
  const p = item.poster?.trim();
  if (p?.startsWith("https://")) return p;
  if (p?.startsWith("/")) return `${TMDB_IMAGE_BASE}w342${p}`;
  return imdb ? metahubPoster(imdb) : undefined;
}

/** An item as a preview: IMDb id first, else tmdb:/tvdb: (served by this addon); null if none. */
export function mdblistPreview(item: MdblistItem, type: BrowseType): MetaPreview | null {
  if (item.mediatype && item.mediatype !== mediatype(type)) return null;
  const name = item.title?.trim();
  if (!name) return null;
  const imdb = item.imdb_id && /^tt\d+$/.test(item.imdb_id) ? item.imdb_id : null;
  const id = imdb
    ? imdb
    : item.id
      ? `tmdb:${item.id}`
      : item.tvdb_id && type === "series"
        ? `tvdb:${item.tvdb_id}`
        : null;
  if (!id) return null;
  const out: MetaPreview = { id, type, name };
  const poster = posterOf(item, imdb);
  if (poster) out.poster = poster;
  const year = String(item.release_year ?? "");
  if (/^\d{4}$/.test(year)) out.releaseInfo = year;
  return out;
}

/** The request URL for one page (contains the key: never log it). */
export function mdblistItemsUrl(
  list: string,
  type: BrowseType,
  offset: number,
  sort: string | undefined,
  apiKey: string,
): string {
  const path = list
    .split("/")
    .map((p) => encodeURIComponent(p))
    .join("/");
  const url = new URL(`${MDBLIST_API}/lists/${path}/items`);
  url.searchParams.set("limit", String(MDBLIST_PAGE_SIZE));
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("mediatype", mediatype(type));
  url.searchParams.set("unified", "true");
  url.searchParams.set("append_to_response", "genres,poster");
  const s = sort && sort !== "default" ? parseSort(sort) : null;
  if (s) {
    url.searchParams.set("sort", s.field);
    if (s.order) url.searchParams.set("order", s.order);
  }
  url.searchParams.set("apikey", apiKey);
  return url.toString();
}

type ItemsBody = MdblistItem[] | { movies?: MdblistItem[]; shows?: MdblistItem[] } | null;

function itemsOf(body: ItemsBody, type: BrowseType): MdblistItem[] {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== "object") return [];
  return (type === "movie" ? body.movies : body.shows) ?? [];
}

/** One page of an MDBList list (empty without a key). */
export async function mdblistPage(
  list: string,
  type: BrowseType,
  skip: number,
  sort: string | undefined,
  ctx: BrowseCtx,
  /** further filter (e.g. a genre), applied before pages are cut */
  filter: (item: MdblistItem) => boolean = () => true,
): Promise<MetaPreview[]> {
  const apiKey = ctx.keys.mdblist;
  if (!apiKey) return [];
  const store = edgeJson(ctx.edge, ctx.origin, MDBLIST_EDGE_NS);
  const block = async (index: number): Promise<MdblistItem[]> => {
    const offset = index * MDBLIST_PAGE_SIZE;
    const key = JSON.stringify([list.toLowerCase(), type, sort ?? null, offset]);
    const hit = await store.get<MdblistItem[]>(key);
    if (Array.isArray(hit)) return hit;
    const body = await fetchJson<ItemsBody>(mdblistItemsUrl(list, type, offset, sort, apiKey), {
      label: "MDBList",
      secrets: [apiKey],
      timeoutMs: MDBLIST_TIMEOUT_MS,
      retries: 1,
      signal: ctx.signal,
      fetch: ctx.fetch,
    });
    const items = itemsOf(body, type);
    if (items.length > 0) await store.put(key, items, MDBLIST_TTL_S);
    return items;
  };
  const adultOk = ctx.settings.includeAdult;
  const items = await filteredPage({
    skip,
    size: MDBLIST_PAGE_SIZE,
    blockSize: MDBLIST_PAGE_SIZE,
    maxBlocks: MDBLIST_MAX_BLOCKS,
    block,
    keep: (i) =>
      (adultOk || !(i.adult === 1 || i.adult === true)) && filter(i) && !!mdblistPreview(i, type),
  });
  return items.flatMap((i) => mdblistPreview(i, type) ?? []);
}
