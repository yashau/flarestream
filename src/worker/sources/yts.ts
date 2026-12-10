/**
 * YTS films through its JSON list API: GET {url}/api/v2/list_movies.json?query_term=<tt id>.
 * Answer: {status: "ok" | "error", status_message, data: {movie_count, movies: [{imdb_code,
 * title, year, torrents: [{hash, quality ("720p" | "1080p" | "2160p" | "3D"), type ("bluray" |
 * "web"), video_codec ("x264" | "x265"), bit_depth, audio_channels, is_repack, seeds,
 * size_bytes}]}]}}; `movies` is absent when nothing matches.
 * YTS has no release names, so one is built from those fields in the usual scene shape
 * ("Title 1994 1080p BluRay x264 5.1-YTS") for the engine's parser. Films only.
 */
import { SOURCE_TIMEOUT_DEFAULT_MS, YTS_DEFAULT_URL } from "@shared/sources.ts";
import type { SourceResult } from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { normalizeInfoHash } from "./infohash.ts";
import type { SourceFactory } from "./registry.ts";
import { uniqueByHash } from "./unique.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const YTS_CACHE_PREFIX = "yts:v1:";

/** answers are cached this long (the API asks clients to cache) */
export const YTS_CACHE_TTL_S = 60 * 60;
/** a query_term with an IMDb id names one film; a few rows cover odd duplicates */
const YTS_LIMIT = 5;
const ORIGIN = "YTS";

export interface YtsTorrent {
  hash?: string | null;
  quality?: string | null;
  type?: string | null;
  video_codec?: string | null;
  bit_depth?: string | number | null;
  audio_channels?: string | null;
  is_repack?: string | number | null;
  seeds?: number | string | null;
  size_bytes?: number | string | null;
}

export interface YtsMovie {
  imdb_code?: string | null;
  title?: string | null;
  title_english?: string | null;
  year?: number | string | null;
  torrents?: YtsTorrent[] | null;
}

interface YtsEnvelope {
  status?: string;
  status_message?: string;
  data?: { movie_count?: number; movies?: YtsMovie[] | null } | null;
}

const count = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

const SOURCE_NAMES: Record<string, string> = {
  bluray: "BluRay",
  web: "WEBRip",
  webrip: "WEBRip",
  "web-dl": "WEB-DL",
};

/** "The Shawshank Redemption 1994 1080p BluRay x264 5.1-YTS" from the API's fields */
export function ytsReleaseTitle(movie: YtsMovie, t: YtsTorrent): string {
  const name = (movie.title_english ?? movie.title ?? "").replace(/\s+/g, " ").trim();
  const year = count(movie.year);
  const parts = [name];
  if (year) parts.push(String(year));
  const quality = t.quality?.trim();
  if (quality) parts.push(quality);
  if (String(t.is_repack ?? "") === "1") parts.push("REPACK");
  const type = t.type?.trim().toLowerCase();
  if (type) parts.push(SOURCE_NAMES[type] ?? type);
  const codec = t.video_codec?.trim();
  if (codec) parts.push(codec);
  if (String(t.bit_depth ?? "") === "10") parts.push("10bit");
  const channels = t.audio_channels?.trim();
  if (channels && /^\d\.\d$/.test(channels)) parts.push(channels);
  return `${parts.join(" ")}-${ORIGIN}`;
}

/**
 * Movies → results. Films whose IMDb id differs from the requested one are skipped (the
 * term is matched as text too); torrents without a valid hash are skipped.
 */
export function mapYtsMovies(movies: YtsMovie[], imdbId: string): SourceResult[] {
  const out: SourceResult[] = [];
  for (const movie of movies) {
    if (movie.imdb_code && movie.imdb_code.toLowerCase() !== imdbId.toLowerCase()) continue;
    for (const t of movie.torrents ?? []) {
      const infoHash = normalizeInfoHash(t.hash);
      if (!infoHash) continue;
      out.push({
        infoHash,
        title: ytsReleaseTitle(movie, t),
        sizeBytes: count(t.size_bytes) || null,
        seeders: count(t.seeds),
        origin: ORIGIN,
        magnet: null,
        downloadUrl: null,
      });
    }
  }
  return uniqueByHash(out);
}

/** Registry factory (see registry.ts); no secret. */
export const createYtsSource: SourceFactory<"yts"> = (config, _secret, ctx, spec) => {
  const base = (config.url ?? YTS_DEFAULT_URL).trim().replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;

  return {
    id: spec.id,
    async search(meta, req, signal) {
      if (req.type !== "movie") return [];
      const imdb = (req.imdbId ?? meta.imdbId)?.trim().toLowerCase();
      if (!imdb || !/^tt\d+$/.test(imdb)) return [];
      const key = `${YTS_CACHE_PREFIX}${(await sha256Hex(`${base}|${imdb}`)).slice(0, 32)}`;
      const cached = await ctx.cache.get<SourceResult[]>(key, { results: true });
      if (cached) return cached;
      const url = new URL(`${base}/api/v2/list_movies.json`);
      url.searchParams.set("query_term", imdb);
      url.searchParams.set("limit", String(YTS_LIMIT));
      const env = await fetchJson<YtsEnvelope | null>(url.toString(), {
        fetch: ctx.fetch,
        signal,
        timeoutMs,
        retries: 1,
        label: spec.name,
      });
      if (!env || typeof env !== "object") throw new Error("YTS sent an empty answer");
      if (env.status !== "ok") {
        const why = (env.status_message ?? "request failed").replace(/https?:\/\/\S+/g, "");
        throw new Error(`YTS error: ${why.slice(0, 120)}`);
      }
      const movies = env.data?.movies;
      const results = Array.isArray(movies) ? mapYtsMovies(movies, imdb) : [];
      await ctx.cache.put(key, results, YTS_CACHE_TTL_S);
      return results;
    },
  };
};
