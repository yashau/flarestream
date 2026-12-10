/**
 * Meta for "kitsu:<id>", "mal:<id>" and "anilist:<id>" (AniList ids through the id index and
 * Kitsu's mappings only: AniList itself refuses Cloudflare's addresses):
 * - ids: the anime id index (src/worker/anime, read-only here: a missing index is built in the
 *   background) and Kitsu's mappings for the Kitsu id of a mal:/anilist: entry;
 * - details: Kitsu's entry with its genres and MyAnimeList id (one request); with
 *   MAL_CLIENT_ID, MyAnimeList's entry (English title, genres, rating, episode count) over it;
 *   characters from Kitsu's castings;
 * - episodes: see videos.ts (Kitsu episode pages, at most KITSU_EPISODE_PAGES). A finished
 *   show lists its count (MyAnimeList's, else Kitsu's); an airing one only what has aired: for
 *   a long runner TMDB's count (aired.ts), else Kitsu's dated episodes (Kitsu lists
 *   placeholders far ahead).
 * Every remote answer is kept in KV (stale-on-error). Everything is asked side by side; what is
 * not in after META_SOFT_MS (all but Kitsu's entry) is left out of this build, which is then
 * kept PARTIAL_META_S only, and lands in KV in the background for the next one.
 * Movies point their stream at the IMDb id when the index knows it, else at the Kitsu id.
 */
import { animeIdIndex } from "../../anime/index.ts";
import type { AnimeIds, LookupOptions } from "../../anime/ids.ts";
import type { BrowseCtx, MetaBuilder, MetaDetail, MetaQuery, MetaResult } from "../types.ts";
import { plainText, withoutYear, yearOf } from "./item.ts";
import { tmdbAiredCount } from "./aired.ts";
import {
  kitsuAnime,
  kitsuCast,
  kitsuEpisodes,
  kitsuIdsFor,
  kitsuKind,
  kitsuTitle,
  type AnimeCredit,
  type KitsuAnime,
  type KitsuEpisode,
} from "./kitsu.ts";
import { cachedMalDetails, malCertification, type MalDetails } from "./mal.ts";
import { codeVersion, staleCached } from "./store.ts";
import { buildVideos } from "./videos.ts";

const HOUR = 3600;
const DAY = 24 * HOUR;
const WEEK_MS = 7 * DAY * 1000;
/** remote answers are kept this long for stale-on-error */
const KEEP_S = 30 * DAY;
/** time after the request when a cold build stops waiting for all but Kitsu's entry */
export const META_SOFT_MS = 1800;
/**
 * time after the request until which a cold build waits for Kitsu's episodes (a mal: id needs
 * Kitsu's id first, then a page, then the rest; without them every title is "Episode N") and
 * for TMDB's aired count (two calls when the index knows only the TVDB id)
 */
export const META_EPISODES_MS = 2300;
/** how long a meta built without some of its parts is kept */
export const PARTIAL_META_S = 5 * 60;
export const META_ID_RE = /^(kitsu|mal|anilist):(\d{1,10})$/;

type Site = "kitsu" | "mal" | "anilist";

/**
 * The ids of a requested entry, from the index (Kitsu's mappings for kitsu: ids). Once the
 * index is built this is a KV read. Without it (a fresh deploy: every cache starts empty) the
 * index is built now, and waited for until `until` (ms since the epoch); a build still running
 * then finishes in the background, for the next request.
 */
async function indexIds(
  ctx: BrowseCtx,
  site: Site,
  id: number,
  until: number,
  trace?: Trace,
): Promise<AnimeIds | null> {
  const index = animeIdIndex(ctx.kv);
  const lookup = (opts: LookupOptions) =>
    site === "kitsu"
      ? index.byKitsu(id, opts)
      : site === "mal"
        ? index.byMal(id, opts)
        : index.byAnilist(id, opts);
  let found: AnimeIds | null = null;
  try {
    found = await lookup({ readOnly: true });
    trace?.(`index ${site}:${id} (read)`, found ?? "no entry");
  } catch (err) {
    // Kitsu's mappings failed (kitsu: ids): the full lookup below asks again
    trace?.(`index ${site}:${id} (read)`, { error: errorText(err) });
  }
  // Kitsu's mappings answer a kitsu: id without the index: no TVDB season means no entry
  if (found && found.tvdbSeason !== null) return found;
  const background = (work: () => Promise<unknown>) => ctx.background(work);
  const full = lookup({ background }).catch((err: unknown) => {
    trace?.(`index ${site}:${id} (build)`, { error: errorText(err) });
    return null;
  });
  ctx.background(() => full);
  const built = await by(full, until);
  trace?.(`index ${site}:${id} (build)`, built ? (built.v ?? "no entry") : "not in time");
  return built?.v ?? found;
}

/** An index entry: one with a TVDB season (Kitsu's mappings alone carry none). */
const indexed = (ids: AnimeIds | null): boolean => ids !== null && ids.tvdbSeason !== null;

/**
 * A kitsu: id's ids: the index by Kitsu id (Kitsu's mappings of it, then the index by AniDB /
 * MyAnimeList / AniList id) and, side by side, the index by the MyAnimeList id Kitsu's own
 * entry carries (the meta fetches that entry anyway; it is what a mal: id would find). The
 * first with an index entry wins, the lookup by Kitsu id first.
 */
async function kitsuIndexIds(
  ctx: BrowseCtx,
  kitsuId: number,
  kitsuP: Promise<KitsuAnime | null>,
  until: number,
  trace?: Trace,
): Promise<AnimeIds | null> {
  const byKitsuP = indexIds(ctx, "kitsu", kitsuId, until, trace);
  const byMalP = kitsuP.then((k) =>
    k?.malId ? indexIds(ctx, "mal", k.malId, until, trace) : null,
  );
  const [byKitsu, byMal] = await Promise.all([by(byKitsuP, until), by(byMalP, until)]);
  const k = byKitsu?.v ?? null;
  const m = byMal?.v ? { ...byMal.v, kitsuId } : null;
  if (indexed(k)) return k;
  if (indexed(m)) trace?.("ids", `by the MyAnimeList id of Kitsu's entry (${m?.malId})`);
  return indexed(m) ? m : (k ?? m);
}

/** Steps of a diagnosed build (see diagnoseAnimeMeta). */
type Trace = (step: string, detail: unknown) => void;
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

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

type State = "airing" | "finished" | "upcoming" | null;

/** Airing, finished or upcoming: MyAnimeList's status when known, else Kitsu's. */
function stateOf(k: KitsuAnime, m: MalDetails | null): State {
  switch (m?.status) {
    case "currently_airing":
      return "airing";
    case "finished_airing":
      return "finished";
    case "not_yet_aired":
      return "upcoming";
  }
  const s = k.attributes?.status ?? "";
  if (s === "current") return "airing";
  if (s === "finished") return "finished";
  if (s === "upcoming" || s === "unreleased" || s === "tba") return "upcoming";
  return null;
}

const STATUS_TEXT = { airing: "Continuing", finished: "Ended", upcoming: "Upcoming" } as const;

/** Kitsu's age rating as a US-style certification (G, PG, PG-13, R, NC-17). */
export function ageRatingOf(k: KitsuAnime): string | undefined {
  const rating = (k.attributes?.ageRating ?? "").toUpperCase();
  const guide = k.attributes?.ageRatingGuide ?? "";
  if (rating === "R18") return "NC-17";
  if (rating === "R") return "R";
  if (rating === "PG") return /13/.test(guide) ? "PG-13" : "PG";
  if (rating === "G") return "G";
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
  kitsu: KitsuAnime;
  /** MyAnimeList's entry (MAL_CLIENT_ID) */
  mal: MalDetails | null;
  episodes: KitsuEpisode[];
  cast: AnimeCredit[];
  /** episodes aired so far (airing long runners, from TMDB; null: unknown) */
  aired: number | null;
  /** some part was not in by META_SOFT_MS */
  partial: boolean;
  now: number;
}

function links(p: Parts): MetaDetail["links"] {
  const out: NonNullable<MetaDetail["links"]> = [];
  if (p.malId)
    out.push({
      name: "MyAnimeList",
      category: "Anime",
      url: `https://myanimelist.net/anime/${p.malId}`,
    });
  if (p.anilistId)
    out.push({
      name: "AniList",
      category: "Anime",
      url: `https://anilist.co/anime/${p.anilistId}`,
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

const dayMs = (d: string | null | undefined) =>
  d ? Date.parse(`${d.slice(0, 10)}T00:00:00Z`) : NaN;

/**
 * Episodes of an airing show aired by now without TMDB's count: the newest Kitsu episode dated
 * by now (Kitsu's undated episodes are placeholders). Only a show with a planned total (a
 * season, not a long runner) is estimated beyond it, a week per episode after the newest dated
 * one (else after the start), never past that total.
 */
export function estimateAired(k: KitsuAnime, episodes: KitsuEpisode[], now: number): number {
  let n = 0;
  let at = dayMs(k.attributes?.startDate);
  for (const e of episodes) {
    const t = dayMs(e.airdate);
    if (t <= now && e.number > n) {
      n = e.number;
      at = t;
    }
  }
  const planned = k.attributes?.episodeCount ?? 0;
  if (planned <= 0 || !Number.isFinite(at) || at > now) return n;
  return Math.min((n || 1) + Math.floor((now - at) / WEEK_MS), planned);
}

/** Episode count and the announced next episode, by the show's state. */
function episodePlan(
  p: Parts,
  state: State,
): { count: number | null; next: { episode: number; airingAt: number } | null } {
  const ka = p.kitsu.attributes;
  const nextAt = ka?.nextRelease ? Date.parse(ka.nextRelease) : NaN;
  const upcomingAt = nextAt > p.now ? nextAt : NaN;
  if (state === "airing") {
    const count = p.aired ?? estimateAired(p.kitsu, p.episodes, p.now);
    const next = Number.isFinite(upcomingAt)
      ? { episode: count + 1, airingAt: Math.floor(upcomingAt / 1000) }
      : null;
    return { count, next };
  }
  if (state === "upcoming") {
    // nothing has aired: at most the first episode, once its date is announced
    const start = dayMs(ka?.startDate);
    const at = Number.isFinite(upcomingAt) ? upcomingAt : start > p.now ? start : NaN;
    const next = Number.isFinite(at) ? { episode: 1, airingAt: Math.floor(at / 1000) } : null;
    return { count: 0, next };
  }
  return { count: p.mal?.episodes ?? ka?.episodeCount ?? null, next: null };
}

export function assemble(p: Parts): MetaDetail {
  const { kitsu: k, mal: m, q } = p;
  const ka = k.attributes;
  const start = ka?.startDate ?? null;
  const end = ka?.endDate ?? null;
  const y1 = yearOf(start);
  const name = withoutYear(m?.title || kitsuTitle(k), y1) || q.id;
  const kind = kitsuKind(ka?.subtype);
  const poster = ka?.posterImage?.large ?? ka?.posterImage?.original ?? undefined;
  const background = ka?.coverImage?.large ?? ka?.coverImage?.original ?? undefined;
  const description = plainText(ka?.synopsis);
  const y2 = yearOf(end);
  const state = stateOf(k, m);
  const isAiring = state === "airing";
  const releaseInfo = y1
    ? isAiring
      ? `${y1}–`
      : y2 && y2 !== y1
        ? `${y1}–${y2}`
        : `${y1}`
    : undefined;
  const minutes = ka?.episodeLength ?? null;
  const yt = ka?.youtubeVideoId ?? null;
  const genres = (m?.genres.length ? m.genres : (k.genres ?? [])).filter((g) => g !== "Hentai");
  const status = state ? STATUS_TEXT[state] : undefined;
  const age = malCertification(m?.rating) ?? ageRatingOf(k);
  const extras = {
    ...(p.cast.length ? { cast: p.cast } : {}),
    ...(age ? { certification: age } : {}),
  };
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
    ...(age ? { ageRating: age } : {}),
    ...(yt
      ? {
          trailers: [{ source: yt, type: "Trailer" as const }],
          trailerStreams: [{ ytId: yt, title: `${name} trailer` }],
        }
      : {}),
    ...(p.cast.length ? { cast: p.cast.map((c) => c.name) } : {}),
    ...(Object.keys(extras).length ? { app_extras: extras } : {}),
    links: links(p),
  };
  const kitsuBase = p.kitsuId ? `kitsu:${p.kitsuId}` : null;
  if (q.type === "movie" || kind === "movie") {
    const video = (kind === "movie" && p.ids?.imdbId) || kitsuBase || q.id;
    return { ...meta, behaviorHints: { defaultVideoId: video } };
  }
  const plan = episodePlan(p, state);
  const ids = p.ids;
  const videos = buildVideos({
    baseId: kitsuBase ?? (p.malId ? `mal:${p.malId}` : `anilist:${p.anilistId ?? p.id}`),
    count: plan.count,
    kitsu: p.episodes,
    streaming: [],
    startDate: start,
    next: plan.next,
    special: kind === "special" || ids?.tvdbSeason === 0,
    absoluteOffset: ids?.tvdbSeason === -1 && ids.episodeOffset > 0 ? ids.episodeOffset : null,
    now: p.now,
  });
  return {
    ...meta,
    videos,
    behaviorHints: { hasScheduledVideos: isAiring || state === "upcoming" },
  };
}

/** How long a built meta is kept: partial 5 min, airing 12 h, upcoming 1 day, else 3 days. */
export function metaTtl(p: Pick<Parts, "kitsu" | "mal" | "partial">): number {
  if (p.partial) return PARTIAL_META_S;
  const state = stateOf(p.kitsu, p.mal);
  if (state === "airing") return 12 * HOUR;
  if (state === "upcoming") return DAY;
  return 3 * DAY;
}

/** Kitsu's entry with genres and MyAnimeList id. */
function kitsuDetails(ctx: BrowseCtx, kitsuId: number | null): Promise<KitsuAnime | null> {
  if (!kitsuId) return Promise.resolve(null);
  const key = JSON.stringify(["ka", kitsuId]);
  return staleCached(ctx, key, { freshS: DAY, keepS: KEEP_S }, () =>
    kitsuAnime(ctx, kitsuId),
  ).catch((err: unknown) => {
    console.warn(`anime meta: Kitsu: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  });
}

/** MyAnimeList's entry (null without MAL_CLIENT_ID; rejects when MyAnimeList fails). */
function malOf(ctx: BrowseCtx, malId: number | null): Promise<MalDetails | null> {
  const clientId = ctx.keys.mal;
  if (!clientId || !malId) return Promise.resolve(null);
  return cachedMalDetails(ctx, clientId, malId);
}

/** Kitsu's characters (rejects when Kitsu fails: the build is partial). */
function castOf(ctx: BrowseCtx, kitsuId: number | null): Promise<AnimeCredit[]> {
  if (!kitsuId) return Promise.resolve([]);
  const key = JSON.stringify(["kc", kitsuId]);
  return staleCached(ctx, key, { freshS: KEEP_S, keepS: KEEP_S }, () => kitsuCast(ctx, kitsuId));
}

/**
 * TMDB's aired count for an airing long runner (no planned total) the index files as a whole
 * show (TVDB season -1 or 1, no offset), by TMDB's id or else its TVDB id (the index knows only
 * the TVDB id of One Piece); null otherwise or without TMDB_API_KEY.
 */
function airedOf(
  ctx: BrowseCtx,
  k: KitsuAnime | null,
  ids: AnimeIds | null,
  trace?: Trace,
): Promise<number | null> {
  const apiKey = ctx.keys.tmdb;
  const show = { tmdbShowId: ids?.tmdbShowId ?? null, tvdbId: ids?.tvdbId ?? null };
  const whole = (ids?.tvdbSeason === -1 || ids?.tvdbSeason === 1) && ids.episodeOffset === 0;
  const skip = !apiKey
    ? "no TMDB_API_KEY"
    : !k
      ? "no Kitsu entry"
      : !whole
        ? `not a whole show in the index (TVDB season ${ids?.tvdbSeason ?? "none"}, offset ${ids?.episodeOffset ?? "none"})`
        : k.attributes?.episodeCount
          ? `a planned total (${k.attributes.episodeCount})`
          : !show.tmdbShowId && !show.tvdbId
            ? "no TMDB or TVDB id"
            : k.attributes?.status !== "current"
              ? `not airing on Kitsu (${k.attributes?.status ?? "no status"})`
              : null;
  trace?.("aired count", skip ? `not asked: ${skip}` : { asked: "TMDB", ...show });
  if (skip || !apiKey) return Promise.resolve(null);
  // the count is our reading of TMDB's answer: per deploy
  const v = codeVersion(ctx);
  const key = JSON.stringify(
    show.tmdbShowId ? ["ta", v, show.tmdbShowId] : ["ta", v, "tvdb", show.tvdbId],
  );
  return staleCached(ctx, key, { freshS: 6 * HOUR, keepS: KEEP_S }, () =>
    tmdbAiredCount(ctx, apiKey, show),
  );
}

/**
 * An airing long runner (no planned total) whose index entry was not at hand (the index not
 * built or read yet: a kitsu: id gets only Kitsu's mappings, no TVDB season), so TMDB's count
 * could not be asked: the build lists Kitsu's dated episodes only and must not be kept long.
 */
function awaitsIndex(ctx: BrowseCtx, k: KitsuAnime, ids: AnimeIds | null): boolean {
  if (!ctx.keys.tmdb || k.attributes?.episodeCount || k.attributes?.status !== "current") {
    return false;
  }
  return (ids?.tvdbSeason ?? null) === null;
}

/**
 * Kitsu's episode details (refreshed after 12 h, kept while Kitsu fails; a list missing a page
 * is fresh for PARTIAL_META_S only).
 */
function episodesOf(ctx: BrowseCtx, kitsuId: number | null): Promise<KitsuEpisode[]> {
  if (!kitsuId) return Promise.resolve([]);
  const key = JSON.stringify(["ke", kitsuId]);
  let complete = true;
  const opts = {
    freshS: 12 * HOUR,
    keepS: KEEP_S,
    keep: (e: KitsuEpisode[]) => e.length > 0,
    freshFor: () => (complete ? 12 * HOUR : PARTIAL_META_S),
  };
  return staleCached(ctx, key, opts, async () => {
    const got = await kitsuEpisodes(ctx, kitsuId);
    complete = got.complete;
    return got.episodes;
  });
}

/** `p`'s value, or null when it is not in by `until` (ms since the epoch). */
function by<T>(p: Promise<T>, until: number): Promise<{ v: T } | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), Math.max(0, until - Date.now()));
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve({ v });
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/**
 * Every call starts at once: the index and Kitsu's entry (via Kitsu's mappings for a
 * mal:/anilist: id), its episodes and characters, MyAnimeList's entry as soon as its id is
 * known, and for an airing long runner TMDB's count. Only Kitsu's entry is waited for past
 * META_SOFT_MS, and the episodes (their titles), the id index (built now when missing) and
 * TMDB's count until META_EPISODES_MS.
 */
async function gather(
  q: MetaQuery,
  ctx: BrowseCtx,
  site: Site,
  id: number,
  trace?: Trace,
): Promise<Parts | null> {
  const until = Date.now() + META_SOFT_MS;
  const episodesUntil = until - META_SOFT_MS + META_EPISODES_MS;
  const series = q.type === "series";
  const kitsuIdP = site === "kitsu" ? Promise.resolve(id) : kitsuIdOf(ctx, site, id);
  const kitsuP = kitsuIdP.then((k) => kitsuDetails(ctx, k));
  const idsP =
    site === "kitsu"
      ? kitsuIndexIds(ctx, id, kitsuP, episodesUntil, trace)
      : indexIds(ctx, site, id, episodesUntil, trace);
  const malIdP =
    site === "mal"
      ? Promise.resolve(id)
      : idsP.then(async (ids) => ids?.malId ?? (await kitsuP)?.malId ?? null);
  const malP = malIdP.then((m) => malOf(ctx, m));
  const episodesP = series ? kitsuIdP.then((k) => episodesOf(ctx, k)) : Promise.resolve([]);
  const castP = kitsuIdP.then((k) => castOf(ctx, k));
  const airedP = series
    ? Promise.all([kitsuP, idsP]).then(([k, ids]) => airedOf(ctx, k, ids, trace))
    : Promise.resolve(null);
  // what is late is still stored (KV) for the next build
  ctx.background(() => Promise.allSettled([malP, episodesP, castP, airedP]));
  const [ids, kitsuId, kitsu] = await Promise.all([idsP, kitsuIdP, kitsuP]);
  if (!kitsu) return null;
  const isSeries = series && kitsuKind(kitsu.attributes?.subtype) !== "movie";
  const [episodes, cast, aired, malId, mal] = await Promise.all([
    isSeries ? by(episodesP, episodesUntil) : { v: [] },
    by(castP, until),
    isSeries ? by(airedP, episodesUntil) : { v: null },
    by(malIdP, until),
    by(malP, until),
  ]);
  trace?.("parts", {
    kitsuId,
    status: kitsu.attributes?.status ?? null,
    episodeCount: kitsu.attributes?.episodeCount ?? null,
    kitsuMalId: kitsu.malId ?? null,
    ids,
    aired: aired ? aired.v : "not in time",
    episodes: episodes ? episodes.v.length : "not in time",
    cast: cast ? cast.v.length : "not in time",
    mal: mal ? (mal.v?.status ?? null) : "not in time",
  });
  return {
    q,
    site,
    id,
    ids,
    kitsuId,
    malId: malId?.v ?? ids?.malId ?? kitsu.malId ?? null,
    anilistId: (site === "anilist" ? id : null) ?? ids?.anilistId ?? null,
    kitsu,
    mal: mal?.v ?? null,
    episodes: episodes?.v ?? [],
    cast: cast?.v ?? [],
    aired: aired?.v ?? null,
    partial:
      !episodes || !cast || !aired || !malId || !mal || (isSeries && awaitsIndex(ctx, kitsu, ids)),
    now: ctx.now,
  };
}

export async function buildAnimeMeta(q: MetaQuery, ctx: BrowseCtx): Promise<MetaResult | null> {
  const match = META_ID_RE.exec(q.id);
  if (!match) return null;
  const id = Number(match[2]);
  if (!(id > 0)) return null;
  const work = gather(q, ctx, match[1] as Site, id);
  // a cold meta can outlast the dispatcher's deadline: its remote answers are stored regardless
  ctx.background(() => work.catch(() => null));
  const parts = await work;
  return parts ? { meta: assemble(parts), ttlSeconds: metaTtl(parts) } : null;
}

/** One step of a diagnosed build, `ms` after it started. */
export interface AnimeMetaStep {
  ms: number;
  step: string;
  detail: unknown;
}

/**
 * The anime meta build of `q` with every step written down (admin diagnostic): ids from the
 * index (and how), the aired-count decision, which parts came in time, the result.
 */
export async function diagnoseAnimeMeta(
  q: MetaQuery,
  ctx: BrowseCtx,
): Promise<{ steps: AnimeMetaStep[]; result: MetaResult | null; partial: boolean | null }> {
  const started = Date.now();
  const steps: AnimeMetaStep[] = [];
  const trace: Trace = (step, detail) => steps.push({ ms: Date.now() - started, step, detail });
  const match = META_ID_RE.exec(q.id);
  if (!match)
    return {
      steps: [{ ms: 0, step: "id", detail: "not an anime id" }],
      result: null,
      partial: null,
    };
  const parts = await gather(q, ctx, match[1] as Site, Number(match[2]), trace);
  if (!parts) trace("result", "no Kitsu entry: 404");
  const result = parts ? { meta: assemble(parts), ttlSeconds: metaTtl(parts) } : null;
  return { steps, result, partial: parts?.partial ?? null };
}

export const animeMeta: MetaBuilder = {
  prefixes: ["kitsu:", "mal:", "anilist:"],
  build: buildAnimeMeta,
};
