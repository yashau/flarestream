/**
 * Keyless extra sources: "Airing Tonight" (TVmaze schedule, series) and "IMDb Top"
 * (Cinemeta's top catalog, movie and series).
 */
import type {
  BrowseCtx,
  BrowseModule,
  CatalogProvider,
  CatalogQuery,
  CatalogResult,
} from "../types.ts";
import { CINEMETA_TTL_S, imdbTop } from "./cinemeta.ts";
import { SCHEDULE_TTL_S, schedule, scheduleCountry } from "./tvmaze.ts";

export const scheduleProvider: CatalogProvider = {
  ids: ["fs.tvmaze.schedule"],
  async list(q: CatalogQuery, ctx: BrowseCtx): Promise<CatalogResult> {
    // not paged: one row of tonight's shows
    if (q.def.type !== "series" || q.extra.skip > 0) return { metas: [] };
    const country = scheduleCountry(q.extra.genre, ctx.settings.region);
    return { metas: await schedule(country, ctx), ttlSeconds: SCHEDULE_TTL_S };
  },
};

export const imdbTopProvider: CatalogProvider = {
  ids: ["fs.imdb.top"],
  async list(q: CatalogQuery, ctx: BrowseCtx): Promise<CatalogResult> {
    const metas = await imdbTop(q.def.type, q.extra.genre, q.extra.skip, ctx);
    return { metas, ttlSeconds: CINEMETA_TTL_S };
  },
};

export const miscModule: BrowseModule = {
  catalogs: [scheduleProvider, imdbTopProvider],
  meta: [],
  enrichers: [],
};
