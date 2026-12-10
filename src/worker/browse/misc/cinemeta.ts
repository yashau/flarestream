/**
 * "IMDb Top" without MDBList (imdb-top.ts): Cinemeta's keyless `top` catalog
 * (GET https://v3-cinemeta.strem.io/catalog/{type}/top[/genre=…&skip=…].json), 50 items a page,
 * already keyed by IMDb id. "All" asks without a genre. Cinemeta has no catalog ranked by IMDb
 * rating (its `imdbRating` catalog is "Featured", unordered), so this is its popularity order.
 * Every item is kept (tmdb: when it lacks an IMDb id) so the client's next skip stays aligned.
 */
import type { BrowseType } from "@shared/browse.ts";
import { fetchJson } from "../../lib/http.ts";
import type { BrowseCtx, MetaPreview } from "../types.ts";

export const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
/** the genre option that means "no genre filter" */
export const ALL_GENRES = "All";
export const CINEMETA_TTL_S = 6 * 3600;
export const CINEMETA_TIMEOUT_MS = 6000;

interface CinemetaItem {
  id?: string;
  imdb_id?: string;
  moviedb_id?: number;
  name?: string;
  poster?: string;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  year?: string | number;
  imdbRating?: string | number;
  genres?: string[];
  genre?: string[];
}

/** The catalog URL for a type, genre option and skip. */
export function cinemetaTopUrl(type: BrowseType, genre: string | null, skip: number): string {
  const extra = new URLSearchParams();
  if (genre && genre !== ALL_GENRES) extra.set("genre", genre);
  if (skip > 0) extra.set("skip", String(skip));
  const tail = extra.size > 0 ? `/${extra.toString().replace(/\+/g, "%20")}` : "";
  return `${CINEMETA_BASE}/catalog/${type}/top${tail}.json`;
}

function str(v: unknown): string | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

export function cinemetaPreview(item: CinemetaItem, type: BrowseType): MetaPreview | null {
  const tt = [item.imdb_id, item.id].find((v) => typeof v === "string" && /^tt\d+$/.test(v));
  const tmdb = Number.isInteger(item.moviedb_id) ? `tmdb:${item.moviedb_id}` : undefined;
  const id = tt ?? tmdb;
  if (!id) return null;
  const name = str(item.name) ?? id;
  const out: MetaPreview = { id, type, name };
  const fields = {
    poster: str(item.poster),
    background: str(item.background),
    logo: str(item.logo),
    description: str(item.description),
    releaseInfo: str(item.releaseInfo) ?? str(item.year),
    imdbRating: str(item.imdbRating),
  };
  for (const [k, v] of Object.entries(fields)) if (v) Object.assign(out, { [k]: v });
  const genres = item.genres ?? item.genre;
  if (Array.isArray(genres) && genres.length > 0)
    out.genres = genres.filter((g) => typeof g === "string");
  return out;
}

/** One page of IMDb Top. */
export async function imdbTop(
  type: BrowseType,
  genre: string | null,
  skip: number,
  ctx: BrowseCtx,
): Promise<MetaPreview[]> {
  const body = await fetchJson<{ metas?: CinemetaItem[] } | null>(
    cinemetaTopUrl(type, genre, skip),
    {
      label: "Cinemeta",
      timeoutMs: CINEMETA_TIMEOUT_MS,
      retries: 1,
      signal: ctx.signal,
      fetch: ctx.fetch,
    },
  );
  const out: MetaPreview[] = [];
  for (const item of body?.metas ?? []) {
    const p = cinemetaPreview(item, type);
    if (p) out.push(p);
  }
  return out;
}
