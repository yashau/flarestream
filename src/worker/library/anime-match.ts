/**
 * Anime titles TMDB can't place: Kitsu text search (romaji / English titles), then the anime
 * id mapping (src/worker/anime) from the Kitsu id to an IMDb id. Read-only on the mapping
 * index: a catalog page never downloads the id dataset (stream requests build it).
 * Kitsu: GET /anime?filter[text]=<title>&page[limit]=5 (JSON:API).
 */
import { KITSU_API, type AnimeIdResolver } from "../anime/ids.ts";
import type { MediaType } from "../core/types.ts";
import { parseYear } from "../meta/fragment.ts";
import type { TitleMatch } from "../meta/tmdb-search.ts";
import { fetchJson } from "../lib/http.ts";
import { normalizeTitle } from "../sources/merge.ts";

interface KitsuAnime {
  id?: string;
  attributes?: {
    canonicalTitle?: string;
    titles?: Record<string, string | null | undefined>;
    startDate?: string | null;
    subtype?: string;
    posterImage?: { small?: string; medium?: string } | null;
  };
}

/** a fansub-style name ("[Group] Title - 05") or absolute episode numbering without seasons */
export function looksLikeAnime(name: string, seasons: number[], episodes: number[]): boolean {
  return /^\s*\[[^\]]+\]/.test(name) || (seasons.length === 0 && episodes.length > 0);
}

function titlesOf(a: KitsuAnime): string[] {
  const t = a.attributes;
  return [t?.canonicalTitle, ...Object.values(t?.titles ?? {})].filter(
    (s): s is string => typeof s === "string" && s.trim() !== "",
  );
}

export async function findAnime(
  type: MediaType,
  title: string,
  year: number | null,
  deps: { ids: AnimeIdResolver; fetch?: typeof fetch; kitsuApi?: string },
): Promise<TitleMatch | null> {
  const want = normalizeTitle(title);
  if (!want) return null;
  const url = new URL(`${deps.kitsuApi ?? KITSU_API}/anime`);
  url.searchParams.set("filter[text]", title);
  url.searchParams.set("page[limit]", "5");
  const body = await fetchJson<{ data?: KitsuAnime[] }>(url.toString(), {
    timeoutMs: 5000,
    retries: 1,
    label: "Kitsu",
    headers: { accept: "application/vnd.api+json" },
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
  });
  const list = Array.isArray(body?.data) ? body.data : [];
  const wantMovie = type === "movie";
  const hit = list.find(
    (a) =>
      (a.attributes?.subtype === "movie") === wantMovie &&
      titlesOf(a).some((t) => normalizeTitle(t) === want) &&
      (year === null || parseYear(a.attributes?.startDate) === year),
  );
  const kitsuId = Number(hit?.id);
  if (!hit || !Number.isInteger(kitsuId) || kitsuId <= 0) return null;
  const ids = await deps.ids.byKitsu(kitsuId, { readOnly: true });
  const a = hit.attributes;
  const tmdbId = wantMovie ? ids?.tmdbMovieId : ids?.tmdbShowId;
  return {
    tmdbId: tmdbId ?? null,
    imdbId: ids?.imdbId ?? null,
    name: a?.titles?.en?.trim() || a?.canonicalTitle?.trim() || title,
    year: parseYear(a?.startDate),
    poster: a?.posterImage?.small ?? a?.posterImage?.medium ?? null,
  };
}
