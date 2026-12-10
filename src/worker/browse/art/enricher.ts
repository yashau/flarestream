/**
 * Artwork enricher. Per art kind the addon picks a source (`browse.art`):
 * - "fanart": fanart.tv's image in the addon's language (FANART_API_KEY; movies by TMDB or
 *   IMDb id, series by TVDB id, which Cinemeta supplies for IMDb ids);
 * - "tmdb": the built meta's own image (the TMDB builder already picks it by language).
 * Whatever is still missing — no key, no fanart.tv entry, or a builder without a logo — comes
 * from TMDB images when the TMDB id is known. fanart.tv clear art is cached with the rest but
 * not emitted: no client reads it.
 * Catalog previews get a logo only when this isolate already knows it.
 */
import type { BrowseType } from "@shared/browse.ts";
import { FANART_LINK, withLinks } from "../attribution.ts";
import { idsOf, notePreview, previewBits, withinBudget, type TitleIds } from "../enrich.ts";
import { cinemetaFacts, type CinemetaFacts } from "../ratings/cinemeta.ts";
import type { BrowseCtx, Enricher, MetaDetail, MetaQuery } from "../types.ts";
import { fanartArt, type FanartArt } from "./fanart.ts";
import { artLanguage, pickImage } from "./pick.ts";
import { tmdbArt } from "./tmdb.ts";

/** Cinemeta's ids for an IMDb id, once per call site (null when unknown or failed). */
function cinemetaOnce(type: BrowseType, ids: TitleIds, ctx: BrowseCtx) {
  let p: Promise<CinemetaFacts | null> | null = null;
  return () => {
    if (!ids.imdb) return Promise.resolve(null);
    const imdb = ids.imdb;
    p ??= cinemetaFacts(type, imdb, ctx).catch(() => null);
    return p;
  };
}

async function fanartFor(
  q: MetaQuery,
  ids: TitleIds,
  facts: () => Promise<CinemetaFacts | null>,
  ctx: BrowseCtx,
): Promise<FanartArt | null> {
  const key = ctx.keys.fanart;
  const a = ctx.settings.art;
  if (!key || (a.logo !== "fanart" && a.background !== "fanart" && a.poster !== "fanart")) {
    return null;
  }
  const id = q.type === "movie" ? (ids.tmdb ?? ids.imdb) : (ids.tvdb ?? (await facts())?.tvdb);
  if (!id) return null;
  try {
    return await fanartArt(q.type === "movie" ? "movies" : "tv", String(id), key, ctx);
  } catch {
    return null;
  }
}

export async function decorate(
  meta: MetaDetail,
  q: MetaQuery,
  ctx: BrowseCtx,
): Promise<MetaDetail> {
  const ids = idsOf(meta, q);
  const facts = cinemetaOnce(q.type, ids, ctx);
  const lang = artLanguage(ctx.settings);
  const a = ctx.settings.art;
  const fan = await fanartFor(q, ids, facts, ctx);
  let out: MetaDetail = { ...meta };
  if (fan) {
    const logo = a.logo === "fanart" ? pickImage(fan.logo, lang) : undefined;
    const background = a.background === "fanart" ? pickImage(fan.background, lang) : undefined;
    const poster = a.poster === "fanart" ? pickImage(fan.poster, lang) : undefined;
    if (logo) out.logo = logo;
    if (background) out.background = background;
    if (poster) out.poster = poster;
    // fanart.tv asks that people be told about it and the images used
    if (logo || background || poster) out = withLinks(out, [FANART_LINK]);
  }
  const tmdbKey = ctx.keys.tmdb;
  if ((!out.logo || !out.background) && tmdbKey) {
    const tmdbId = ids.tmdb ?? (await facts())?.tmdb;
    if (tmdbId) {
      const art = await tmdbArt(q.type, tmdbId, lang, tmdbKey, ctx).catch(() => null);
      const logo = out.logo ?? (art ? pickImage(art.logo, lang) : undefined);
      const background = out.background ?? (art ? pickImage(art.background, lang) : undefined);
      if (logo) out.logo = logo;
      if (background) out.background = background;
    }
  }
  if (out.logo) notePreview(q.type, ids, q.id, { logo: out.logo }, ctx.now);
  return out;
}

export const artEnricher: Enricher = {
  name: "art",
  enrich: (meta, q, ctx) => withinBudget(meta, ctx, decorate(meta, q, ctx)),
  enrichPreviews(metas, ctx) {
    return metas.map((m) => {
      if (m.logo) return m;
      const logo = previewBits(m.type, m.id, ctx.now)?.logo;
      return logo ? { ...m, logo } : m;
    });
  },
};
