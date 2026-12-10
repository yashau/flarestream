/**
 * Lists module: the "My List 1–3" slots (movie and series), each bound in settings to an
 * MDBList list, a TMDB list, a TMDB collection or a TMDB discover query. Unbound slots never
 * reach here (the dispatcher answers them from settings); a binding whose source needs a
 * missing key, or that no longer parses, answers an empty list.
 */
import { LIST_SLOTS, type ListSlot } from "@shared/browse.ts";
import { parseListRef } from "@shared/list-refs.ts";
import { createTmdbApi } from "../tmdb/api.ts";
import type {
  BrowseCtx,
  BrowseModule,
  CatalogProvider,
  CatalogQuery,
  CatalogResult,
} from "../types.ts";
import { MDBLIST_TTL_S, mdblistPage } from "./mdblist.ts";
import { LIST_TTL_S, tmdbCollectionPage, tmdbDiscoverPage, tmdbListPage } from "./tmdb-lists.ts";

/** cache lifetime of a TMDB discover page */
export const DISCOVER_TTL_S = 3 * 3600;

export const LIST_CATALOG_IDS = Array.from({ length: LIST_SLOTS }, (_, i) => `fs.list.${i + 1}`);

async function page(slot: ListSlot, skip: number, ctx: BrowseCtx): Promise<CatalogResult> {
  const parsed = parseListRef(slot.source, slot.ref, slot.type);
  if (!parsed.ok) return { metas: [] };
  const ref = parsed.ref;
  if (ref.source === "mdblist") {
    const metas = await mdblistPage(ref.list, slot.type, skip, slot.sort, ctx);
    return { metas, ttlSeconds: MDBLIST_TTL_S };
  }
  if (!ctx.keys.tmdb) return { metas: [] };
  const api = createTmdbApi(ctx.keys.tmdb, { fetch: ctx.fetch, signal: ctx.signal, retries: 1 });
  switch (ref.source) {
    case "tmdb-list":
      return {
        metas: await tmdbListPage(api, ref.id, slot.type, skip, ctx),
        ttlSeconds: LIST_TTL_S,
      };
    case "tmdb-collection":
      return {
        metas: await tmdbCollectionPage(api, ref.id, slot.type, skip, slot.sort, ctx),
        ttlSeconds: LIST_TTL_S,
      };
    case "tmdb-discover":
      return {
        metas: await tmdbDiscoverPage(api, ref.params, slot.type, skip, slot.sort, ctx),
        ttlSeconds: DISCOVER_TTL_S,
      };
  }
}

export const listSlotsProvider: CatalogProvider = {
  ids: LIST_CATALOG_IDS,
  async list(q: CatalogQuery, ctx: BrowseCtx): Promise<CatalogResult> {
    if (!q.slot || q.slot.type !== q.def.type) return { metas: [] };
    return page(q.slot, q.extra.skip, ctx);
  },
};

export const listsModule: BrowseModule = { catalogs: [listSlotsProvider], meta: [], enrichers: [] };
