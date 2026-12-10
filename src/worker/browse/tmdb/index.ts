/**
 * TMDB browse module: home rows (trending, popular, top rated, now playing, upcoming, airing
 * today, on the air), Discover-only rows (by genre/year/language, streaming services), search
 * (titles, people), movie/series meta for tt/tmdb:/tvdb: ids, and the per-request finish of
 * that meta (region rating, cast count, Discover genre links).
 */
import { EMPTY_MODULE, type BrowseModule } from "../types.ts";
import { tmdbCatalogs } from "./catalogs.ts";
import { tmdbFinalizer } from "./links.ts";
import { tmdbMetaBuilder } from "./meta.ts";
import { tmdbPeopleSearch, tmdbSearch } from "./search.ts";

export const tmdbModule: BrowseModule = {
  ...EMPTY_MODULE,
  catalogs: [tmdbCatalogs, tmdbSearch, tmdbPeopleSearch],
  meta: [tmdbMetaBuilder],
  enrichers: [tmdbFinalizer],
};
