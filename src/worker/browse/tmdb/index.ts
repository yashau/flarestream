/**
 * TMDB browse module: home rows (trending, popular, top rated, now playing, upcoming, airing
 * today, on the air), Discover-only rows (by genre/year/language, streaming services), search
 * (titles, people) and movie/series meta. Empty until those land; the dispatcher answers
 * unserved catalogs with an empty list and unserved meta with 404 (clients fall back).
 */
import { EMPTY_MODULE, type BrowseModule } from "../types.ts";
import { tmdbCatalogs } from "./catalogs.ts";
import { tmdbPeopleSearch, tmdbSearch } from "./search.ts";

export const tmdbModule: BrowseModule = {
  ...EMPTY_MODULE,
  catalogs: [tmdbCatalogs, tmdbSearch, tmdbPeopleSearch],
};
