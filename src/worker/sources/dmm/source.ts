/**
 * "dmm" source: searches the imported Debrid Media Manager hash lists (D1) by title key.
 * Names carry no IMDb id, so matching is by the engine's titleKey of the meta title and its
 * aliases, narrowed by year for movies; the engine then checks seasons / episodes / years.
 */
import type { HashlistLookup, MediaMeta, MediaRequest, SourceResult } from "../../core/types.ts";
import type { SqlDatabase } from "../../db/d1-repo.ts";
import { titleKey } from "../../engine/text.ts";
import { errorMessage } from "../../lib/env.ts";
import type { SourceFactory } from "../registry.ts";
import { DmmStore } from "./store.ts";

export const DMM_ORIGIN = "DMM";
/** rows read per search: movies match few names; series keys cover every season */
export const DMM_MOVIE_LIMIT = 300;
export const DMM_SERIES_LIMIT = 1000;
const YEAR_SLACK = 1;

const PAREN_SUFFIX = /\s*\([^)]*\)\s*$/;
const COUNTRY_SUFFIX = /\s+(?:us|uk|au|nz|ca)$/i;

/** Title keys to look up: title + aliases, also without "(…)" / country suffixes. */
export function searchKeys(meta: MediaMeta): string[] {
  const keys = new Set<string>();
  for (const t of [meta.title, ...meta.aliases]) {
    for (const v of [t, t.replace(PAREN_SUFFIX, ""), t.replace(COUNTRY_SUFFIX, "")]) {
      const k = titleKey(v);
      if (k) keys.add(k);
    }
  }
  return [...keys].slice(0, 30);
}

/** Search over the imported lists (the HashlistLookup behind ctx.hashlists). */
export async function searchHashlists(
  store: Pick<DmmStore, "searchKeys">,
  meta: MediaMeta,
  req: MediaRequest,
): Promise<SourceResult[]> {
  const movie = req.type === "movie";
  const rows = await store.searchKeys(searchKeys(meta), movie ? DMM_MOVIE_LIMIT : DMM_SERIES_LIMIT);
  return rows
    .filter(
      (r) =>
        !movie ||
        r.year === null ||
        meta.year === null ||
        Math.abs(r.year - meta.year) <= YEAR_SLACK,
    )
    .map((r) => ({
      infoHash: r.hash,
      title: r.title,
      sizeBytes: r.size,
      seeders: null,
      origin: DMM_ORIGIN,
      magnet: null,
      downloadUrl: null,
    }));
}

/** Builds ctx.hashlists from the D1 database (for whoever assembles the SourceContext). */
export function createHashlistLookup(db: SqlDatabase): HashlistLookup {
  const store = new DmmStore(db);
  return {
    async search(meta, req) {
      try {
        return await searchHashlists(store, meta, req);
      } catch (err) {
        // a failing D1 query must reach the Worker logs, not only a stream preview's warnings
        console.error(`dmm: search for ${req.rawId} failed: ${errorMessage(err)}`);
        throw err;
      }
    },
  };
}

/** "dmm" kind: no settings, no secret; reads ctx.hashlists. */
export const createDmmSource: SourceFactory<"dmm"> = (_config, _secret, ctx, spec) => ({
  id: spec.id,
  async search(meta, req) {
    if (!ctx.hashlists) throw new Error("DMM hash lists are not available (no database)");
    return ctx.hashlists.search(meta, req);
  },
});
