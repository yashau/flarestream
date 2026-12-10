/**
 * The TMDB meta builder for "tt…", "tmdb:N" and "tvdb:N" ids (movies and series). Nuvio
 * rewrites tmdb: ids to tt before it loads a meta, so tt must work as well as tmdb:.
 *
 * Cost: a tt/tvdb id is mapped to its TMDB id once (KV, 30 days); then a movie is one TMDB
 * call, a series one call plus up to four season calls in parallel, alongside one keyless
 * Cinemeta call for IMDb's episode list (started at once for a tt id; its rating and TVDB id
 * are kept for the enrichers). KV writes go to the background, off the response's path. The
 * dispatcher caches the built meta in KV and answers 404 (clients fall back to Cinemeta) when
 * this fails or is not done by its deadline; a cold build that runs past the deadline still
 * finishes in the background and fills the cache, so the next request is warm. The calls are
 * therefore not tied to the request's signal; their own timeouts bound them, and they are never
 * retried.
 */
import type { BrowseType } from "@shared/browse.ts";
import { fetchJson } from "../../lib/http.ts";
import { seedCinemetaFacts, type CinemetaFactFields } from "../ratings/cinemeta.ts";
import type { BrowseCtx, MetaBuilder, MetaQuery, MetaResult } from "../types.ts";
import { createTmdbApi, type TmdbApi } from "./api.ts";
import { dayOf, type EpisodeRef } from "./episode-map.ts";
import { fetchMovie, movieToMeta } from "./meta-movie.ts";
import { fetchSeasons, fetchSeries, seasonChunks, seriesToMeta } from "./meta-series.ts";
import { imdbIdOf } from "./to-stremio.ts";

/** one TMDB call may take this long (a cold build may outlive the response's deadline) */
export const META_CALL_TIMEOUT_MS = 8000;
export const CINEMETA_TIMEOUT_MS = 6000;
export const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
export const ID_KV_PREFIX = "browse:tmdbid:v1:";
export const ID_HIT_TTL_S = 30 * 86_400;
export const ID_MISS_TTL_S = 86_400;

export type MetaRef =
  | { kind: "tmdb"; id: number }
  | { kind: "imdb"; id: string }
  | { kind: "tvdb"; id: number };

/** The id of a meta request ("tt123", "tmdb:1", "tvdb:2"); episode suffixes are not meta ids. */
export function parseMetaId(id: string): MetaRef | null {
  const m = /^(?:(tt\d{1,10})|tmdb:(\d{1,10})|tvdb:(\d{1,10}))$/.exec(id.trim());
  if (!m) return null;
  if (m[1]) return { kind: "imdb", id: m[1] };
  const n = Number(m[2] ?? m[3]);
  if (!(n > 0)) return null;
  return m[2] ? { kind: "tmdb", id: n } : { kind: "tvdb", id: n };
}

interface FindResponse {
  movie_results?: { id?: number }[];
  tv_results?: { id?: number }[];
}

/**
 * The TMDB id for an IMDb/TVDB id, via /find, cached in KV (misses for a day). With
 * `background`, the KV write does not hold up the caller.
 */
export async function resolveTmdbId(
  api: TmdbApi,
  kv: KVNamespace,
  type: BrowseType,
  ref: MetaRef,
  background?: BrowseCtx["background"],
): Promise<number | null> {
  if (ref.kind === "tmdb") return ref.id;
  const key = `${ID_KV_PREFIX}${type}:${ref.kind}:${ref.id}`;
  try {
    const hit = await kv.get<{ id: number | null }>(key, "json");
    if (hit && "id" in hit) return hit.id;
  } catch {
    // KV unavailable: ask TMDB
  }
  const found = await api.get<FindResponse>(`/find/${encodeURIComponent(String(ref.id))}`, {
    external_source: ref.kind === "imdb" ? "imdb_id" : "tvdb_id",
  });
  const list = type === "movie" ? found?.movie_results : found?.tv_results;
  const id = list?.find((r) => typeof r.id === "number")?.id ?? null;
  const store = async () => {
    try {
      await kv.put(key, JSON.stringify({ id }), {
        expirationTtl: id ? ID_HIT_TTL_S : ID_MISS_TTL_S,
      });
    } catch {
      // best-effort
    }
  };
  if (background) background(store);
  else await store();
  return id;
}

interface CinemetaMeta {
  meta?:
    | (CinemetaFactFields & {
        videos?: {
          season?: number;
          episode?: number;
          released?: string | null;
          firstAired?: string | null;
        }[];
      })
    | null;
}

/**
 * IMDb's episodes as Cinemeta lists them, or null when Cinemeta could not be asked (an empty
 * list: Cinemeta knows the title but lists no episodes). The rest of Cinemeta's answer (IMDb
 * rating, TVDB id) is kept for the art and ratings enrichers, which would otherwise ask again.
 */
export async function imdbEpisodes(imdbId: string, ctx: BrowseCtx): Promise<EpisodeRef[] | null> {
  try {
    const res = await fetchJson<CinemetaMeta>(
      `${CINEMETA_BASE}/meta/series/${encodeURIComponent(imdbId)}.json`,
      { label: "Cinemeta", timeoutMs: CINEMETA_TIMEOUT_MS, retries: 0, fetch: ctx.fetch },
    );
    seedCinemetaFacts("series", imdbId, res?.meta, ctx);
    const out: EpisodeRef[] = [];
    for (const v of res?.meta?.videos ?? []) {
      if (typeof v.season === "number" && v.season >= 0 && typeof v.episode === "number") {
        out.push({ season: v.season, episode: v.episode, day: dayOf(v.released ?? v.firstAired) });
      }
    }
    return out;
  } catch {
    return null;
  }
}

async function buildSeries(
  api: TmdbApi,
  tmdbId: number,
  q: MetaQuery,
  ctx: BrowseCtx,
  early: { imdbId: string; episodes: Promise<EpisodeRef[] | null> } | null,
): Promise<MetaResult | null> {
  const language = ctx.settings.language;
  const details = await fetchSeries(api, tmdbId, language);
  if (!details) return null;
  const imdbId = imdbIdOf(details) ?? early?.imdbId;
  const episodesOnImdb = !imdbId
    ? Promise.resolve(null)
    : early?.imdbId === imdbId
      ? early.episodes
      : imdbEpisodes(imdbId, ctx);
  const [seasons, imdbList] = await Promise.all([
    fetchSeasons(api, tmdbId, language, seasonChunks(details)),
    episodesOnImdb,
  ]);
  const withImdb = imdbId && !imdbIdOf(details) ? { external_ids: { imdb_id: imdbId } } : {};
  return seriesToMeta(
    { details: { ...details, ...withImdb }, seasons, imdbEpisodes: imdbList },
    q,
    { language, now: ctx.now },
  );
}

export const tmdbMetaBuilder: MetaBuilder = {
  prefixes: ["tt", "tmdb:", "tvdb:"],
  async build(q, ctx) {
    if (!ctx.keys.tmdb) return null;
    const ref = parseMetaId(q.id);
    if (!ref) return null;
    const api = createTmdbApi(ctx.keys.tmdb, {
      fetch: ctx.fetch,
      timeoutMs: META_CALL_TIMEOUT_MS,
      retries: 0,
    });
    // IMDb's episode list does not wait for the TMDB lookups
    const early =
      q.type === "series" && ref.kind === "imdb"
        ? { imdbId: ref.id, episodes: imdbEpisodes(ref.id, ctx) }
        : null;
    const tmdbId = await resolveTmdbId(api, ctx.kv, q.type, ref, (work) => ctx.background(work));
    if (!tmdbId) return null;
    if (q.type === "series") return buildSeries(api, tmdbId, q, ctx, early);
    const d = await fetchMovie(api, tmdbId, ctx.settings.language);
    if (!d) return null;
    const fallbackImdb = ref.kind === "imdb" ? ref.id : null;
    return movieToMeta({ ...d, imdb_id: d.imdb_id ?? fallbackImdb }, q, {
      language: ctx.settings.language,
      now: ctx.now,
    });
  },
};
