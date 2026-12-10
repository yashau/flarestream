/**
 * EZTV TV torrents through its JSON API: GET {url}/api/get-torrents?imdb_id=<digits>&limit=&page=.
 * Answer: {imdb_id, torrents_count, limit, page, torrents?: [{hash, filename, magnet_url, title
 * ("Show S01E02 720p WEB x264-GROUP EZTV"), season, episode (strings; episode "0" = a season
 * pack or a special), seeds, size_bytes}]}; `torrents` is absent past the last page.
 * Never ask without an IMDb id: the endpoint then lists the newest torrents of every show.
 * The show's list (up to EZTV_MAX_PAGES pages) is cached per IMDb id, so every episode of
 * a show shares it; each search keeps the requested episode and the season's packs.
 */
import { EZTV_DEFAULT_URL, SOURCE_TIMEOUT_DEFAULT_MS } from "@shared/sources.ts";
import type { SourceResult } from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { infoHashFromMagnet, normalizeInfoHash } from "./infohash.ts";
import type { SourceFactory } from "./registry.ts";
import { uniqueByHash } from "./unique.ts";

/** results per page (the API's maximum) */
export const EZTV_PAGE_SIZE = 100;
/** most pages read for one show; long-running shows list newest first */
export const EZTV_MAX_PAGES = 3;
/** a show's list is cached this long */
export const EZTV_CACHE_TTL_S = 15 * 60;
const ORIGIN = "EZTV";

export interface EztvTorrent {
  hash?: string | null;
  filename?: string | null;
  magnet_url?: string | null;
  title?: string | null;
  season?: string | number | null;
  episode?: string | number | null;
  seeds?: string | number | null;
  size_bytes?: string | number | null;
}

interface EztvPage {
  torrents_count?: number | string | null;
  torrents?: EztvTorrent[] | null;
}

/** an EZTV result plus the season/episode numbers EZTV assigned it (0 = none) */
export interface EztvResult extends SourceResult {
  season: number;
  episode: number;
}

const count = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/** "Show S01E02 720p WEB x264-GROUP EZTV" → without the site's trailing tag */
function releaseTitle(t: EztvTorrent): string | null {
  const title = t.title?.replace(/\s+EZTV\s*$/i, "").trim();
  if (title) return title;
  const file = t.filename?.replace(/\[eztv[^\]]*\]/gi, "").trim();
  return file || null;
}

export function mapEztvTorrent(t: EztvTorrent): EztvResult | null {
  const infoHash = normalizeInfoHash(t.hash) ?? infoHashFromMagnet(t.magnet_url);
  const title = releaseTitle(t);
  if (!infoHash || !title) return null;
  return {
    infoHash,
    title,
    sizeBytes: count(t.size_bytes) || null,
    seeders: count(t.seeds),
    origin: ORIGIN,
    // the hash is enough (magnets carry a long tracker list and the show list is cached)
    magnet: null,
    downloadUrl: null,
    season: count(t.season) ?? 0,
    episode: count(t.episode) ?? 0,
  };
}

/**
 * The requested episode plus packs: episode 0 in the requested season (season packs and
 * specials) and season 0 with episode 0 (complete-series packs). The engine checks the
 * titles; this only drops the rest of the show.
 */
export function filterEztvEpisode(
  results: readonly EztvResult[],
  season: number,
  episode: number,
): SourceResult[] {
  return results
    .filter(
      (r) =>
        (r.season === season && (r.episode === episode || r.episode === 0)) ||
        (r.season === 0 && r.episode === 0),
    )
    .map(({ season: _s, episode: _e, ...r }) => r);
}

/** Registry factory (see registry.ts); no secret. */
export const createEztvSource: SourceFactory<"eztv"> = (config, _secret, ctx, spec) => {
  const base = (config.url ?? EZTV_DEFAULT_URL).trim().replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;

  async function page(imdbDigits: string, n: number, signal: AbortSignal): Promise<EztvPage> {
    const url = new URL(`${base}/api/get-torrents`);
    url.searchParams.set("imdb_id", imdbDigits);
    url.searchParams.set("limit", String(EZTV_PAGE_SIZE));
    url.searchParams.set("page", String(n));
    const body = await fetchJson<EztvPage | null>(url.toString(), {
      fetch: ctx.fetch,
      signal,
      timeoutMs,
      retries: 1,
      label: spec.name,
    });
    if (!body || typeof body !== "object") throw new Error("EZTV sent an empty answer");
    return body;
  }

  /** every torrent EZTV lists for the show, up to EZTV_MAX_PAGES pages */
  async function show(imdbDigits: string, signal: AbortSignal): Promise<EztvResult[]> {
    const key = `eztv:v1:${(await sha256Hex(`${base}|${imdbDigits}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<EztvResult[]>(key);
    if (cached) return cached;
    const first = await page(imdbDigits, 1, signal);
    const torrents = [...(first.torrents ?? [])];
    // stop early: a short first page, or a total that fits in the pages already read
    const total = count(first.torrents_count) ?? 0;
    const pages =
      torrents.length < EZTV_PAGE_SIZE
        ? 1
        : Math.min(EZTV_MAX_PAGES, Math.max(1, Math.ceil(total / EZTV_PAGE_SIZE)));
    const rest = await Promise.all(
      Array.from({ length: pages - 1 }, (_, i) => page(imdbDigits, i + 2, signal)),
    );
    for (const p of rest) torrents.push(...(p.torrents ?? []));
    const results = torrents.map(mapEztvTorrent).filter((r): r is EztvResult => r !== null);
    await ctx.cache.put(key, results, EZTV_CACHE_TTL_S);
    return results;
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      if (req.type !== "series" || req.season === null || req.episode === null) return [];
      const imdb = (req.imdbId ?? meta.imdbId)?.trim().toLowerCase();
      const digits = imdb && /^tt\d+$/.test(imdb) ? imdb.slice(2) : null;
      if (!digits) return [];
      const all = await show(digits, signal);
      return uniqueByHash(filterEztvEpisode(all, req.season, req.episode));
    },
  };
};
