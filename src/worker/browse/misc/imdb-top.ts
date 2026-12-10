/**
 * "IMDb Top", ranked by IMDb rating: MDBList's public mirrors of IMDb's Top 250 movies and
 * Top 250 TV (list order = IMDb rank) when MDBLIST_API_KEY is set. Genre options filter those
 * lists by the genres MDBList attaches to each item. Without a key (or when MDBList fails or
 * has nothing for the first page) the row falls back to Cinemeta's keyless `top` catalog,
 * which is popularity order: Cinemeta has no catalog ranked by rating.
 */
import type { BrowseType } from "@shared/browse.ts";
import { MDBLIST_TTL_S, mdblistPage, type MdblistItem } from "../lists/mdblist.ts";
import type { BrowseCtx, CatalogResult } from "../types.ts";
import { ALL_GENRES, CINEMETA_TTL_S, imdbTop as cinemetaTop } from "./cinemeta.ts";

/** MDBList lists mirroring IMDb's Top 250 (mdblist.com/lists/snoak/imdb-top-250-movies|shows) */
export const IMDB_TOP_LISTS: Record<BrowseType, string> = { movie: "101881", series: "101882" };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

/** IMDb genre option → the normalised names MDBList may use for it */
const GENRE_ALIASES: Record<string, readonly string[]> = {
  "Sci-Fi": ["scifi", "sciencefiction", "scififantasy"],
  Sport: ["sport", "sports"],
  Fantasy: ["fantasy", "scififantasy"],
  Action: ["action", "actionadventure"],
  Adventure: ["adventure", "actionadventure"],
  War: ["war", "warpolitics"],
};

/** Whether an MDBList item has the genre option (always true for "All" / none). */
export function hasGenre(item: MdblistItem, genre: string | null): boolean {
  if (!genre || genre === ALL_GENRES) return true;
  const wanted = new Set(GENRE_ALIASES[genre] ?? [norm(genre)]);
  const genres: unknown[] = Array.isArray(item.genres) ? item.genres : [];
  return genres.some((g) => {
    const name =
      typeof g === "string"
        ? g
        : g && typeof g === "object" && "title" in g && typeof g.title === "string"
          ? g.title
          : "";
    return wanted.has(norm(name));
  });
}

/** One page of IMDb Top. */
export async function imdbTopPage(
  type: BrowseType,
  genre: string | null,
  skip: number,
  ctx: BrowseCtx,
): Promise<CatalogResult> {
  if (ctx.keys.mdblist) {
    try {
      const metas = await mdblistPage(IMDB_TOP_LISTS[type], type, skip, undefined, ctx, (i) =>
        hasGenre(i, genre),
      );
      // past the first page an empty answer is the end of the list, not a failure
      if (metas.length > 0 || skip > 0) return { metas, ttlSeconds: MDBLIST_TTL_S };
    } catch (err) {
      // a later page must not switch sources mid-list
      if (skip > 0) throw err;
    }
  }
  return { metas: await cinemetaTop(type, genre, skip, ctx), ttlSeconds: CINEMETA_TTL_S };
}
