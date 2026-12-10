/**
 * Anime browse module: the "Anime: …" rows and anime search (catalogs.ts) and meta for
 * kitsu:/mal:/anilist: ids (meta.ts), from AniList, Kitsu and MyAnimeList (official API with
 * MAL_CLIENT_ID, else Jikan).
 */
import type { BrowseModule } from "../types.ts";
import { animeCatalogs } from "./catalogs.ts";
import { animeMeta } from "./meta.ts";

export const animeModule: BrowseModule = {
  catalogs: [animeCatalogs],
  meta: [animeMeta],
  enrichers: [],
};
