/**
 * Anime browse module: the "Anime: …" rows and anime search (catalogs.ts) and meta for
 * kitsu:/mal:/anilist: ids (meta.ts), from Kitsu and MyAnimeList (its official API, with
 * MAL_CLIENT_ID), plus TMDB for the aired count of long runners.
 */
import type { BrowseModule } from "../types.ts";
import { animeCatalogs } from "./catalogs.ts";
import { animeMeta } from "./meta.ts";

export const animeModule: BrowseModule = {
  catalogs: [animeCatalogs],
  meta: [animeMeta],
  enrichers: [],
};
