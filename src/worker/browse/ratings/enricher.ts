/**
 * Ratings enricher:
 * - `imdbRating` (Stremio and Nuvio show it) and the IMDb link's label: from the built meta,
 *   else MDBList (when MDBLIST_API_KEY is set), else Cinemeta (keyless);
 * - with MDBLIST_API_KEY: every source in `app_extras.ratings`, and the ratings line in front
 *   of the description for the sources the addon picked (`ratingsLine`, `ratingSources`).
 * Catalog previews get `imdbRating` only when this isolate already knows it.
 */
import { idsOf, notePreview, previewBits, withinBudget, type TitleIds } from "../enrich.ts";
import type { BrowseCtx, Enricher, MetaDetail, MetaLink, MetaQuery } from "../types.ts";
import { cinemetaFacts, ratingText } from "./cinemeta.ts";
import { ratingsLine, ratingsRecord, ratingValue, withLine } from "./line.ts";
import { mdblistRatings, type Scores } from "./mdblist.ts";

const imdbUrl = (imdb: string) => `https://imdb.com/title/${imdb}`;

/** Links with the IMDb entry labelled by the rating (Stremio's IMDb badge). */
export function withImdbLink(
  links: MetaLink[] | undefined,
  imdb: string | undefined,
  rating: string,
): MetaLink[] | undefined {
  const list = links ?? [];
  if (list.some((l) => l.category === "imdb")) {
    return list.map((l) => (l.category === "imdb" ? { ...l, name: rating } : l));
  }
  if (!imdb) return links;
  return [{ name: rating, category: "imdb", url: imdbUrl(imdb) }, ...list];
}

async function scoresFor(q: MetaQuery, ids: TitleIds, ctx: BrowseCtx): Promise<Scores> {
  const key = ctx.keys.mdblist;
  if (!key) return {};
  try {
    return (await mdblistRatings(q.type, ids, key, ctx))?.scores ?? {};
  } catch {
    return {}; // paused or failed: the meta goes out without them
  }
}

async function cinemetaRating(q: MetaQuery, ids: TitleIds, ctx: BrowseCtx) {
  if (!ids.imdb) return undefined;
  try {
    return (await cinemetaFacts(q.type, ids.imdb, ctx))?.imdbRating;
  } catch {
    return undefined;
  }
}

export async function rate(meta: MetaDetail, q: MetaQuery, ctx: BrowseCtx): Promise<MetaDetail> {
  const ids = idsOf(meta, q);
  let scores = await scoresFor(q, ids, ctx);
  const imdbRating =
    ratingText(meta.imdbRating) ??
    (scores.imdb !== undefined ? ratingValue("imdb", scores.imdb) : undefined) ??
    (await cinemetaRating(q, ids, ctx));
  if (imdbRating && scores.imdb === undefined && Object.keys(scores).length > 0) {
    scores = { imdb: Number(imdbRating), ...scores };
  }
  const out: MetaDetail = { ...meta };
  if (imdbRating) {
    out.imdbRating = imdbRating;
    const links = withImdbLink(meta.links, ids.imdb, imdbRating);
    if (links) out.links = links;
  }
  const record = ratingsRecord(scores);
  if (Object.keys(record).length > 0) {
    out.app_extras = { ...meta.app_extras, ratings: { ...meta.app_extras?.ratings, ...record } };
  }
  if (ctx.settings.ratingsLine) {
    const line = ratingsLine(scores, ctx.settings.ratingSources);
    if (line) out.description = withLine(meta.description, line);
  }
  if (imdbRating) notePreview(q.type, ids, q.id, { imdbRating }, ctx.now);
  return out;
}

export const ratingsEnricher: Enricher = {
  name: "ratings",
  enrich: (meta, q, ctx) => withinBudget(meta, ctx, rate(meta, q, ctx)),
  enrichPreviews(metas, ctx) {
    return metas.map((m) => {
      if (m.imdbRating) return m;
      const imdbRating = previewBits(m.type, m.id, ctx.now)?.imdbRating;
      return imdbRating ? { ...m, imdbRating } : m;
    });
  },
};
