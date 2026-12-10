/**
 * Meta for "kitsu:<id>", "mal:<id>" and "anilist:<id>":
 * - ids: the anime id index (src/worker/anime, read-only here: a missing index is built in the
 *   background) and Kitsu's mappings for the Kitsu id of a mal:/anilist: entry;
 * - details: AniList (one GraphQL call: titles, synopsis, art, trailer, characters, airing),
 *   else Kitsu's own entry with its genres, and characters from MyAnimeList (Jikan);
 * - episodes: see videos.ts (Kitsu episode pages, at most KITSU_EPISODE_PAGES).
 * Every remote answer is kept in KV (stale-on-error). Movies point their stream at the IMDb id
 * when the index knows it, else at the Kitsu id.
 */
import { animeIdIndex } from "../../anime/index.ts";
import type { AnimeIds, LookupOptions } from "../../anime/ids.ts";
import type { BrowseCtx, MetaBuilder, MetaDetail, MetaQuery, MetaResult } from "../types.ts";
import { anilistKind, anilistMedia, anilistTitle, type AnilistMedia } from "./anilist.ts";
import { plainText, yearOf } from "./item.ts";
import {
  kitsuAnime,
  kitsuEpisodes,
  kitsuIdsFor,
  kitsuKind,
  kitsuTitle,
  type KitsuAnime,
  type KitsuEpisode,
} from "./kitsu.ts";
import { jikanCast, type AnimeCredit } from "./mal.ts";
import { staleCached } from "./store.ts";
import { buildVideos } from "./videos.ts";

const HOUR = 3600;
const DAY = 24 * HOUR;
/** remote answers are kept this long for stale-on-error */
const KEEP_S = 30 * DAY;
export const META_ID_RE = /^(kitsu|mal|anilist):(\d{1,10})$/;

type Site = "kitsu" | "mal" | "anilist";

/** The ids of a requested entry, from the index (Kitsu's mappings for kitsu: ids). */
async function indexIds(ctx: BrowseCtx, site: Site, id: number): Promise<AnimeIds | null> {
  const index = animeIdIndex(ctx.kv);
  const lookup = (opts: LookupOptions) =>
    site === "kitsu"
      ? index.byKitsu(id, opts)
      : site === "mal"
        ? index.byMal(id, opts)
        : index.byAnilist(id, opts);
  try {
    const found = await lookup({ readOnly: true });
    if (!found && site !== "kitsu") {
      // a missing (or stale) index is built after the response; stream requests build it too
      const background = (work: () => Promise<unknown>) => ctx.background(work);
      ctx.background(() => lookup({ background }).catch(() => null));
    }
    return found;
  } catch {
    return null;
  }
}

async function kitsuIdOf(ctx: BrowseCtx, site: "mal" | "anilist", id: number) {
  const k = await staleCached(
    ctx,
    JSON.stringify(["kid", site, id]),
    { freshS: KEEP_S, keepS: KEEP_S },
    async () => {
      const mappingSite = site === "mal" ? "myanimelist/anime" : "anilist/anime";
      const m = await kitsuIdsFor(ctx, mappingSite, [id]);
      // a failed lookup is not "Kitsu has no such entry": store nothing, ask again next time
      if (!m.complete) throw new Error("Kitsu id lookup failed");
      return m.ids.get(id) ?? 0;
    },
  ).catch(() => 0);
  return k || null;
}

const releasing = (m: AnilistMedia | null, k: KitsuAnime | null) =>
  m ? m.status === "RELEASING" : k?.attributes?.status === "current";

function ymd(d: { year?: number | null; month?: number | null; day?: number | null } | undefined) {
  if (!d?.year) return null;
  const p = (n: number | null | undefined) => String(n ?? 1).padStart(2, "0");
  return `${d.year}-${p(d.month)}-${p(d.day)}`;
}

function statusText(m: AnilistMedia | null, k: KitsuAnime | null): string | undefined {
  const s = m?.status ?? k?.attributes?.status ?? "";
  if (s === "RELEASING" || s === "current") return "Continuing";
  if (s === "FINISHED" || s === "finished") return "Ended";
  if (s === "NOT_YET_RELEASED" || s === "upcoming" || s === "unreleased") return "Upcoming";
  return undefined;
}

interface Parts {
  q: MetaQuery;
  site: Site;
  id: number;
  ids: AnimeIds | null;
  kitsuId: number | null;
  malId: number | null;
  anilistId: number | null;
  media: AnilistMedia | null;
  kitsu: KitsuAnime | null;
  episodes: KitsuEpisode[];
  /** characters from Jikan, when AniList (which has them) did not answer */
  cast: AnimeCredit[];
  now: number;
}

function links(p: Parts): MetaDetail["links"] {
  const out: NonNullable<MetaDetail["links"]> = [];
  if (p.anilistId)
    out.push({
      name: "AniList",
      category: "Anime",
      url: `https://anilist.co/anime/${p.anilistId}`,
    });
  if (p.malId)
    out.push({
      name: "MyAnimeList",
      category: "Anime",
      url: `https://myanimelist.net/anime/${p.malId}`,
    });
  if (p.kitsuId)
    out.push({ name: "Kitsu", category: "Anime", url: `https://kitsu.app/anime/${p.kitsuId}` });
  if (p.ids?.imdbId)
    out.push({
      name: "IMDb",
      category: "imdb",
      url: `https://www.imdb.com/title/${p.ids.imdbId}/`,
    });
  return out;
}

function people(m: AnilistMedia | null): AnimeCredit[] {
  const edges = m?.characters?.edges ?? [];
  const credits = edges.flatMap((e) => {
    const character = e.node?.name?.full?.trim();
    if (!character) return [];
    const actor = e.voiceActors?.[0]?.name?.full?.trim();
    const photo = e.node?.image?.large;
    return [{ name: actor || character, character, ...(photo ? { photo } : {}) }];
  });
  return credits;
}

export function assemble(p: Parts): MetaDetail {
  const { media: m, kitsu: k, q } = p;
  const ka = k?.attributes;
  const name = (m ? anilistTitle(m) : "") || (k ? kitsuTitle(k) : "") || p.q.id;
  const kind = m ? anilistKind(m.format) : kitsuKind(ka?.subtype);
  const poster =
    m?.coverImage?.extraLarge ?? m?.coverImage?.large ?? ka?.posterImage?.large ?? undefined;
  const background =
    m?.bannerImage ?? ka?.coverImage?.large ?? ka?.coverImage?.original ?? undefined;
  const description = plainText(m?.description) ?? plainText(ka?.synopsis);
  const start = ymd(m?.startDate) ?? ka?.startDate ?? null;
  const end = ymd(m?.endDate) ?? ka?.endDate ?? null;
  const y1 = yearOf(start);
  const y2 = yearOf(end);
  const isReleasing = releasing(m, k);
  const releaseInfo = y1
    ? isReleasing
      ? `${y1}–`
      : y2 && y2 !== y1
        ? `${y1}–${y2}`
        : `${y1}`
    : undefined;
  const minutes = m?.duration ?? ka?.episodeLength ?? null;
  const yt = m?.trailer?.site === "youtube" ? m.trailer.id : (ka?.youtubeVideoId ?? null);
  const fromAnilist = people(m);
  const cast = fromAnilist.length ? fromAnilist : p.cast;
  const genres = (m?.genres?.length ? m.genres : (k?.genres ?? [])).filter((g) => g !== "Hentai");
  const status = statusText(m, k);
  const meta: MetaDetail = {
    id: q.id,
    type: q.type,
    name,
    posterShape: "poster",
    ...(poster ? { poster } : {}),
    ...(background ? { background } : {}),
    ...(description ? { description } : {}),
    ...(releaseInfo ? { releaseInfo } : {}),
    ...(start ? { released: new Date(`${start.slice(0, 10)}T00:00:00Z`).toISOString() } : {}),
    ...(genres.length ? { genres } : {}),
    ...(minutes ? { runtime: `${minutes} min` } : {}),
    ...(status ? { status } : {}),
    ...(m?.countryOfOrigin ? { country: m.countryOfOrigin } : {}),
    ...(yt
      ? {
          trailers: [{ source: yt, type: "Trailer" as const }],
          trailerStreams: [{ ytId: yt, title: `${name} trailer` }],
        }
      : {}),
    ...(cast.length ? { cast: cast.map((c) => c.name), app_extras: { cast } } : {}),
    links: links(p),
  };
  const kitsuBase = p.kitsuId ? `kitsu:${p.kitsuId}` : null;
  if (q.type === "movie" || kind === "movie") {
    const video = (kind === "movie" && p.ids?.imdbId) || kitsuBase || q.id;
    return { ...meta, behaviorHints: { defaultVideoId: video } };
  }
  const aired = m?.nextAiringEpisode?.episode ? m.nextAiringEpisode.episode - 1 : null;
  const count = (isReleasing ? aired : null) ?? m?.episodes ?? ka?.episodeCount ?? 0;
  const next =
    m?.nextAiringEpisode?.episode && m.nextAiringEpisode.airingAt
      ? { episode: m.nextAiringEpisode.episode, airingAt: m.nextAiringEpisode.airingAt }
      : null;
  const ids = p.ids;
  const videos = buildVideos({
    baseId: kitsuBase ?? (p.malId ? `mal:${p.malId}` : `anilist:${p.anilistId ?? p.id}`),
    count,
    kitsu: p.episodes,
    streaming: m?.streamingEpisodes ?? [],
    startDate: start,
    endDate: isReleasing ? null : end,
    next,
    special: kind === "special" || ids?.tvdbSeason === 0,
    absoluteOffset: ids?.tvdbSeason === -1 && ids.episodeOffset > 0 ? ids.episodeOffset : null,
    now: p.now,
  });
  return {
    ...meta,
    videos,
    behaviorHints: { hasScheduledVideos: isReleasing || statusText(m, k) === "Upcoming" },
  };
}

/** How long a built meta is kept: airing 12 h, upcoming 1 day, finished 3 days. */
export function metaTtl(p: Pick<Parts, "media" | "kitsu">): number {
  if (releasing(p.media, p.kitsu)) return 12 * HOUR;
  if (statusText(p.media, p.kitsu) === "Upcoming") return DAY;
  return 3 * DAY;
}

/** AniList details by AniList id, else by MyAnimeList id (null: AniList has neither). */
function details(ctx: BrowseCtx, anilistId: number | null, malId: number | null) {
  if (!anilistId && !malId) return Promise.resolve(null);
  const key = JSON.stringify(["al", anilistId ?? `m${malId}`]);
  return staleCached(ctx, key, { freshS: 12 * HOUR, keepS: KEEP_S }, () =>
    anilistMedia(ctx, anilistId ? { anilistId } : { malId }),
  ).catch((err: unknown) => {
    // logged: without AniList, metas lose AniList-only fields (banner, trailer, airing time)
    console.warn(`anime meta: AniList: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  });
}

/** Kitsu's own entry, with genres (when AniList has no answer). */
function kitsuDetails(ctx: BrowseCtx, kitsuId: number | null): Promise<KitsuAnime | null> {
  if (!kitsuId) return Promise.resolve(null);
  const key = JSON.stringify(["ka", kitsuId]);
  return staleCached(ctx, key, { freshS: DAY, keepS: KEEP_S }, () =>
    kitsuAnime(ctx, kitsuId),
  ).catch(() => null);
}

/** MyAnimeList's characters through Jikan (when AniList has no answer); [] when unknown. */
function castOf(ctx: BrowseCtx, malId: number | null): Promise<AnimeCredit[]> {
  if (!malId) return Promise.resolve([]);
  const key = JSON.stringify(["jc", malId]);
  return staleCached(
    ctx,
    key,
    { freshS: KEEP_S, keepS: KEEP_S, keep: (c: AnimeCredit[]) => c.length > 0 },
    () => jikanCast(ctx, malId),
  ).catch(() => []);
}

/** Kitsu's episode details (refreshed after 12 h, kept while Kitsu fails). */
function episodesOf(ctx: BrowseCtx, kitsuId: number | null): Promise<KitsuEpisode[]> {
  if (!kitsuId) return Promise.resolve([]);
  const key = JSON.stringify(["ke", kitsuId]);
  const opts = { freshS: 12 * HOUR, keepS: KEEP_S, keep: (e: KitsuEpisode[]) => e.length > 0 };
  return staleCached(ctx, key, opts, () => kitsuEpisodes(ctx, kitsuId)).catch(() => []);
}

/**
 * Independent calls run side by side: a kitsu: id asks the index (Kitsu mappings), then
 * AniList, while its episodes load; a mal:/anilist: id asks AniList directly while Kitsu maps
 * it and its episodes load.
 */
async function gather(q: MetaQuery, ctx: BrowseCtx, site: Site, id: number): Promise<Parts | null> {
  const series = q.type === "series";
  const kitsuIdP = site === "kitsu" ? Promise.resolve(id) : kitsuIdOf(ctx, site, id);
  const episodesP = series ? kitsuIdP.then((k) => episodesOf(ctx, k)) : Promise.resolve([]);
  const idsP = indexIds(ctx, site, id);
  const mediaP =
    site === "kitsu"
      ? idsP.then((ids) => details(ctx, ids?.anilistId ?? null, ids?.malId ?? null))
      : details(ctx, site === "anilist" ? id : null, site === "mal" ? id : null);
  const [ids, media, kitsuId] = await Promise.all([idsP, mediaP, kitsuIdP]);
  const malId = (site === "mal" ? id : null) ?? ids?.malId ?? media?.idMal ?? null;
  // without AniList: Kitsu's entry (with genres) and MyAnimeList's characters, side by side
  const [kitsu, cast] = media
    ? [null, []]
    : await Promise.all([kitsuDetails(ctx, kitsuId), castOf(ctx, malId)]);
  if (!media && !kitsu) return null;
  const isSeries =
    series &&
    (media ? anilistKind(media.format) : kitsuKind(kitsu?.attributes?.subtype)) !== "movie";
  return {
    q,
    site,
    id,
    ids,
    kitsuId,
    malId,
    anilistId: (site === "anilist" ? id : null) ?? ids?.anilistId ?? media?.id ?? null,
    media,
    kitsu,
    episodes: isSeries ? await episodesP : [],
    cast,
    now: ctx.now,
  };
}

export async function buildAnimeMeta(q: MetaQuery, ctx: BrowseCtx): Promise<MetaResult | null> {
  const match = META_ID_RE.exec(q.id);
  if (!match) return null;
  const id = Number(match[2]);
  if (!(id > 0)) return null;
  const work = gather(q, ctx, match[1] as Site, id);
  // a cold meta can outlast the dispatcher's 3 s: its remote answers are stored regardless
  ctx.background(() => work.catch(() => null));
  const parts = await work;
  return parts ? { meta: assemble(parts), ttlSeconds: metaTtl(parts) } : null;
}

export const animeMeta: MetaBuilder = {
  prefixes: ["kitsu:", "mal:", "anilist:"],
  build: buildAnimeMeta,
};
