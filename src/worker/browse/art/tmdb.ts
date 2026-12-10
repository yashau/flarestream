/**
 * TMDB images, the fallback when fanart.tv has no logo/background (or no key) and the built
 * meta has none either: GET /3/{movie|tv}/{id}/images?include_image_language={lang},en,null.
 * Keyed by language and id, 7 days.
 */
import type { BrowseType } from "@shared/browse.ts";
import { LOOKUP_TIMEOUT_MS, cachedLookup } from "../enrich.ts";
import { createTmdbApi, tmdbImage } from "../tmdb/api.ts";
import type { BrowseCtx } from "../types.ts";
import type { ArtImage } from "./pick.ts";

export const TMDB_ART_TTL_S = 7 * 86_400;
export const TMDB_ART_CACHE_PREFIX = "browse:tmdbart:v1:";
export const TMDB_LOGO_SIZE = "w500";
export const TMDB_BACKDROP_SIZE = "w1280";

export interface TmdbArt {
  logo: ArtImage[];
  background: ArtImage[];
}

interface RawImage {
  file_path?: string | null;
  iso_639_1?: string | null;
  vote_average?: number | null;
}
interface RawImages {
  logos?: RawImage[];
  backdrops?: RawImage[];
}

function images(list: RawImage[] | undefined, size: string): ArtImage[] {
  return (list ?? []).flatMap((i): ArtImage[] => {
    const url = tmdbImage(i.file_path, size);
    return url ? [{ url, lang: i.iso_639_1 ?? "", rank: i.vote_average ?? 0 }] : [];
  });
}

export function tmdbArt(
  type: BrowseType,
  tmdbId: number,
  lang: string,
  key: string,
  ctx: BrowseCtx,
) {
  const path = `/${type === "series" ? "tv" : "movie"}/${tmdbId}/images`;
  return cachedLookup<TmdbArt>(ctx, {
    key: `${TMDB_ART_CACHE_PREFIX}${lang}:${type}:${tmdbId}`,
    ttlSeconds: () => TMDB_ART_TTL_S,
    async load() {
      const api = createTmdbApi(key, {
        fetch: ctx.fetch,
        timeoutMs: LOOKUP_TIMEOUT_MS,
        retries: 0,
      });
      const raw = await api.get<RawImages>(path, {
        include_image_language: lang === "en" ? "en,null" : `${lang},en,null`,
      });
      if (!raw) return null;
      const art = {
        logo: images(raw.logos, TMDB_LOGO_SIZE),
        background: images(raw.backdrops, TMDB_BACKDROP_SIZE),
      };
      return art.logo.length > 0 || art.background.length > 0 ? art : null;
    },
  });
}
