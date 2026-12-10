/**
 * Whether a search is for anime. Sources whose site indexes anime only (SOURCE_KIND_INFO
 * animeOnly) run only then (run.ts): asking them about a live-action show finds nothing and
 * spends connections the other sources need. Knaben also shapes its queries by it.
 */
import { SOURCE_KIND_INFO, type SourceKind } from "@shared/sources.ts";
import type { MediaMeta, MediaRequest, SourceContext } from "../core/types.ts";
import { isAnime } from "../engine/release-languages.ts";
import { anilistIdFor } from "./seadex.ts";

/** the kind indexes anime only */
export function isAnimeOnlyKind(kind: SourceKind): boolean {
  return SOURCE_KIND_INFO[kind].animeOnly === true;
}

/**
 * Anime: anime ids on the meta or the request (kitsu:, mal:, anilist: requests), TMDB's
 * Animation genre with a Japanese original language (the engine's test), or the series'
 * TVDB season in the anime id index (read-only: no download), which also covers anime asked
 * for by IMDb or TMDB id.
 */
export async function isAnimeRequest(
  ctx: Pick<SourceContext, "fetch" | "cache">,
  meta: MediaMeta,
  req: MediaRequest,
): Promise<boolean> {
  if (isAnime(meta) || req.kitsuId != null || req.anime) return true;
  return (await anilistIdFor(ctx, meta, req)) != null;
}
