/**
 * Artwork module: the enricher that picks logos, backgrounds and posters (fanart.tv when
 * FANART_API_KEY is set, TMDB images otherwise).
 */
import type { BrowseModule } from "../types.ts";
import { artEnricher } from "./enricher.ts";

export const artModule: BrowseModule = { catalogs: [], meta: [], enrichers: [artEnricher] };
