/**
 * The TMDB meta builder for "tt…", "tmdb:N" and "tvdb:N" ids (movies and series). Nuvio
 * rewrites tmdb: ids to tt before it loads a meta, so tt must work as well as tmdb:.
 *
 * Cost: a tt/tvdb id is mapped to its TMDB id once (KV, 30 days); then a movie is one TMDB
 * call, a series one call plus one per 20 seasons (in parallel, alongside one keyless Cinemeta
 * call that tells which seasons IMDb has). The dispatcher caches the built meta in KV and
 * answers 404 (clients fall back to Cinemeta) when this fails or takes longer than its budget;
 * each call here is short and never retried so a slow TMDB fails fast.
 */
import type { BrowseType } from "@shared/browse.ts";
import { fetchJson } from "../../lib/http.ts";
import type { BrowseCtx, MetaBuilder, MetaQuery, MetaResult } from "../types.ts";
import { createTmdbApi, type TmdbApi } from "./api.ts";
import { fetchMovie, movieToMeta } from "./meta-movie.ts";
import { fetchSeasons, fetchSeries, seasonChunks, seriesToMeta } from "./meta-series.ts";
import { imdbIdOf } from "./to-stremio.ts";

/** one TMDB call may take this long (the dispatcher's whole budget is 3 s) */
export const META_CALL_TIMEOUT_MS = 2500;
export const CINEMETA_TIMEOUT_MS = 2000;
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

/** The TMDB id for an IMDb/TVDB id, via /find, cached in KV (misses for a day). */
export async function resolveTmdbId(
  api: TmdbApi,
  kv: KVNamespace,
  type: BrowseType,
  ref: MetaRef,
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
  try {
    await kv.put(key, JSON.stringify({ id }), {
      expirationTtl: id ? ID_HIT_TTL_S : ID_MISS_TTL_S,
    });
  } catch {
    // best-effort
  }
  return id;
}

interface CinemetaMeta {
  meta?: { videos?: { season?: number; released?: string | null; firstAired?: string }[] } | null;
}

/**
 * Seasons (> 0) Cinemeta lists with at least one dated episode, or null when Cinemeta could not
 * be asked (then every season keeps the IMDb id).
 */
export async function imdbSeasons(
  imdbId: string,
  ctx: Pick<BrowseCtx, "fetch" | "signal">,
): Promise<Set<number> | null> {
  try {
    const res = await fetchJson<CinemetaMeta>(
      `${CINEMETA_BASE}/meta/series/${encodeURIComponent(imdbId)}.json`,
      {
        label: "Cinemeta",
        timeoutMs: CINEMETA_TIMEOUT_MS,
        retries: 0,
        fetch: ctx.fetch,
        signal: ctx.signal,
      },
    );
    const out = new Set<number>();
    for (const v of res?.meta?.videos ?? []) {
      if (typeof v.season === "number" && v.season > 0 && (v.released || v.firstAired)) {
        out.add(v.season);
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
): Promise<MetaResult | null> {
  const language = ctx.settings.language;
  const details = await fetchSeries(api, tmdbId, language);
  if (!details) return null;
  const imdbId = imdbIdOf(details) ?? (q.id.startsWith("tt") ? q.id : undefined);
  const [seasons, seasonsOnImdb] = await Promise.all([
    fetchSeasons(api, tmdbId, language, seasonChunks(details)),
    imdbId ? imdbSeasons(imdbId, ctx) : Promise.resolve(null),
  ]);
  const withImdb = imdbId && !imdbIdOf(details) ? { external_ids: { imdb_id: imdbId } } : {};
  return seriesToMeta(
    { details: { ...details, ...withImdb }, seasons, imdbSeasons: seasonsOnImdb },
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
      signal: ctx.signal,
      timeoutMs: META_CALL_TIMEOUT_MS,
      retries: 0,
    });
    const tmdbId = await resolveTmdbId(api, ctx.kv, q.type, ref);
    if (!tmdbId) return null;
    if (q.type === "series") return buildSeries(api, tmdbId, q, ctx);
    const d = await fetchMovie(api, tmdbId, ctx.settings.language);
    if (!d) return null;
    const fallbackImdb = ref.kind === "imdb" ? ref.id : null;
    return movieToMeta({ ...d, imdb_id: d.imdb_id ?? fallbackImdb }, q, {
      language: ctx.settings.language,
      now: ctx.now,
    });
  },
};
