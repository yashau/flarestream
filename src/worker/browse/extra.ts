/**
 * Stremio catalog extras: the optional last path segment of
 * /catalog/:type/:id/:extra.json, e.g. "genre=Sci-Fi%20%26%20Fantasy&skip=20".
 *
 * Parse it from the RAW (still percent-encoded) path: decoding the segment first would split
 * values that contain "&" or "=" ("Sci-Fi & Fantasy", "Tom & Jerry").
 */
import type { CatalogExtraValues } from "./types.ts";

/** longest search text kept */
export const MAX_SEARCH_LENGTH = 100;
/** largest skip honoured */
export const MAX_SKIP = 100_000;

/** The raw extra segment of a catalog URL ("" when there is none). */
export function rawCatalogExtra(url: string): string {
  const parts = new URL(url).pathname.split("/");
  // /u/<token>/catalog/<type>/<id>/<extra>.json
  const at = parts.indexOf("catalog");
  if (at < 0 || parts.length < at + 4) return "";
  return (parts[at + 3] ?? "").replace(/\.json$/, "");
}

export function parseCatalogExtra(raw: string | undefined): CatalogExtraValues {
  const params = new URLSearchParams(raw ?? "");
  const skip = Number(params.get("skip") ?? 0);
  const search = params.get("search")?.trim();
  const genre = params.get("genre")?.trim();
  return {
    genre: genre ? genre : null,
    search: search ? search.slice(0, MAX_SEARCH_LENGTH) : null,
    skip: Number.isInteger(skip) && skip > 0 ? Math.min(skip, MAX_SKIP) : 0,
  };
}
