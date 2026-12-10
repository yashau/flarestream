/**
 * EZTV TV torrents through its JSON API: GET {url}/api/get-torrents?imdb_id=<digits>&limit=&page=.
 * Answer: {imdb_id, torrents_count, limit, page, torrents?: [{hash, filename, magnet_url, title
 * ("Show S01E02 720p WEB x264-GROUP EZTV"), season, episode (strings; episode "0" = a season
 * pack or a special), seeds, size_bytes}]}; `torrents` is absent past the last page.
 * Never ask without an IMDb id: the endpoint then lists the newest torrents of every show.
 * The show's list is read newest first until the requested season is covered (see
 * EZTV_MAX_PAGES) and cached per IMDb id, so every episode of a show shares it; each search
 * keeps the requested episode and the season's packs.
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
/**
 * Most new pages one search reads (1000 torrents). The list is newest first by upload date,
 * so an old season of a long-running show sits deep in it; reading stops as soon as a page
 * lists only older seasons. Every page is a subrequest (two if retried), and a stream
 * request shares the Worker's per-request subrequest limit (50 on the free plan) with
 * metadata, the other sources and the debrid checks, so the cap stays at a fifth of that.
 * A list longer than this is read on over the following searches (see show()).
 */
export const EZTV_MAX_PAGES = 10;
/** the API's last page number (10,000 torrents) */
export const EZTV_LAST_PAGE = 100;
/** pages fetched together after the first (leaves the shared connection pool to others) */
export const EZTV_PAGES_AT_ONCE = 2;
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

/** what has been read of a show's list (cached per show) */
interface EztvShow {
  results: EztvResult[];
  /** pages read so far */
  pages: number;
  /** true when the list has no more pages */
  done: boolean;
  /** the newest season on the last page read (null: none seen yet) */
  lastSeason: number | null;
  /** torrents the API reports for the show (from page 1) */
  total: number | null;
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

  /** adds one page to the state; the list ends at a short page or the reported total */
  function absorb(state: EztvShow, p: EztvPage): void {
    const torrents = p.torrents ?? [];
    state.pages++;
    const mapped = torrents.map(mapEztvTorrent).filter((r): r is EztvResult => r !== null);
    state.results.push(...mapped);
    const seasons = mapped.map((r) => r.season).filter((n) => n > 0);
    if (seasons.length > 0) state.lastSeason = Math.max(...seasons);
    const total = count(p.torrents_count);
    if (state.total === null && total !== null) state.total = total;
    if (
      torrents.length < EZTV_PAGE_SIZE ||
      (state.total !== null && state.pages * EZTV_PAGE_SIZE >= state.total)
    ) {
      state.done = true;
    }
  }

  /**
   * The show's torrents, read newest first until the requested season is covered: the last
   * page read lists only older seasons, or the list has no more pages. One search reads at
   * most EZTV_MAX_PAGES new pages; what was read is cached per show, and the next search
   * (another episode, or the stream refresh) continues where this one stopped.
   */
  async function show(
    imdbDigits: string,
    season: number,
    signal: AbortSignal,
  ): Promise<EztvResult[]> {
    const key = `eztv:v2:${(await sha256Hex(`${base}|${imdbDigits}`)).slice(0, 32)}`;
    const state: EztvShow = (await ctx.cache.get<EztvShow>(key)) ?? {
      results: [],
      pages: 0,
      done: false,
      lastSeason: null,
      total: null,
    };
    const covered = () => state.done || (state.lastSeason !== null && state.lastSeason < season);
    const stopAt = Math.min(EZTV_LAST_PAGE, state.pages + EZTV_MAX_PAGES);
    let read = false;
    while (!covered() && state.pages < stopAt) {
      // page 1 alone (it reports the total), then a few at a time
      const want = state.pages === 0 ? 1 : EZTV_PAGES_AT_ONCE;
      const knownPages = state.total === null ? stopAt : Math.ceil(state.total / EZTV_PAGE_SIZE);
      const upTo = Math.min(stopAt, knownPages, state.pages + want);
      const numbers = Array.from({ length: upTo - state.pages }, (_, i) => state.pages + i + 1);
      if (numbers.length === 0) break;
      const pages = await Promise.all(numbers.map((n) => page(imdbDigits, n, signal)));
      read = true;
      for (const p of pages) {
        if (state.done) break;
        absorb(state, p);
      }
    }
    if (read) await ctx.cache.put(key, state, EZTV_CACHE_TTL_S);
    return state.results;
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      if (req.type !== "series" || req.season === null || req.episode === null) return [];
      const imdb = (req.imdbId ?? meta.imdbId)?.trim().toLowerCase();
      const digits = imdb && /^tt\d+$/.test(imdb) ? imdb.slice(2) : null;
      if (!digits) return [];
      const all = await show(digits, req.season, signal);
      return uniqueByHash(filterEztvEpisode(all, req.season, req.episode));
    },
  };
};
