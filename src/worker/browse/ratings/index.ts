/**
 * Ratings module: the enricher for imdbRating (keyless, Cinemeta) and the multi-source ratings
 * line (MDBLIST_API_KEY).
 */
import type { BrowseModule } from "../types.ts";
import { ratingsEnricher } from "./enricher.ts";

export const ratingsModule: BrowseModule = { catalogs: [], meta: [], enrichers: [ratingsEnricher] };
