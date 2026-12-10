/**
 * EZTV TV torrents through its JSON API: GET {url}/api/get-torrents?imdb_id=<digits>&limit=&page=.
 * Answer: {imdb_id, torrents_count, limit, page, torrents?: [{hash, filename, magnet_url, title
 * ("Show S01E02 720p WEB x264-GROUP EZTV"), season, episode (strings; episode "0" = a season
 * pack or a special), seeds, size_bytes}]}; `torrents` is absent past the last page.
 * Never ask without an IMDb id: the endpoint then lists the newest torrents of every show.
 * The show's list (newest upload first) is read to its end over one or more searches (see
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

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const EZTV_CACHE_PREFIX = "eztv:v3:";

/** results per page (the API's maximum) */
export const EZTV_PAGE_SIZE = 100;
/**
 * Most pages one search reads (1000 torrents). The list is newest first by upload date, and
 * old seasons are often uploaded in bulk later, so a season can sit anywhere in it. Every page is a subrequest (two if retried), and a stream
 * request shares the Worker's per-request subrequest limit (50 on the free plan) with
 * metadata, the other sources and the debrid checks, so the cap stays at a fifth of that.
 * A list longer than this is read on over the following searches (see show()).
 */
export const EZTV_MAX_PAGES = 10;
/** the API's last page number (10,000 torrents) */
export const EZTV_LAST_PAGE = 100;
/** pages fetched together after the first (leaves the shared connection pool to others) */
export const EZTV_PAGES_AT_ONCE = 2;
/** page 1 of a show (new uploads land there) is cached this long */
export const EZTV_HEAD_TTL_S = 15 * 60;
/** the rest of a show's list (older uploads, rarely changing) is cached this long */
export const EZTV_TAIL_TTL_S = 6 * 60 * 60;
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

/** a cached part of a show's list: page 1 (the head), or the pages read after it (the tail) */
export interface EztvList {
  results: EztvResult[];
  /** the last page number read */
  pages: number;
  /** true when the list has no more pages */
  done: boolean;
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

  /** adds one page to a list; the list ends at a short page or the reported total */
  function absorb(list: EztvList, p: EztvPage): void {
    const torrents = p.torrents ?? [];
    list.pages++;
    list.results.push(...torrents.map(mapEztvTorrent).filter((r): r is EztvResult => r !== null));
    const total = count(p.torrents_count);
    if (list.total === null && total !== null) list.total = total;
    if (
      torrents.length < EZTV_PAGE_SIZE ||
      (list.total !== null && list.pages * EZTV_PAGE_SIZE >= list.total)
    ) {
      list.done = true;
    }
  }

  /**
   * The show's torrents. Page 1 (the head) is cached for EZTV_HEAD_TTL_S; the pages after
   * it (the tail) for EZTV_TAIL_TTL_S, since old uploads rarely change. Upload order is not
   * season order, so the tail is read to its end: at most EZTV_MAX_PAGES pages per search
   * (page 1 included), the next search (another episode, or the stream refresh) reading on
   * from where the cached tail stops.
   */
  async function show(imdbDigits: string, signal: AbortSignal): Promise<EztvResult[]> {
    const id = (await sha256Hex(`${base}|${imdbDigits}`)).slice(0, 32);
    const headKey = `${EZTV_CACHE_PREFIX}head:${id}`;
    const tailKey = `${EZTV_CACHE_PREFIX}tail:${id}`;
    let budget = EZTV_MAX_PAGES;
    let head = await ctx.cache.get<EztvList>(headKey, { results: true });
    if (!head) {
      head = { results: [], pages: 0, done: false, total: null };
      absorb(head, await page(imdbDigits, 1, signal));
      budget--;
      await ctx.cache.put(headKey, head, EZTV_HEAD_TTL_S);
    }
    if (head.done) return head.results;

    const tail: EztvList = (await ctx.cache.get<EztvList>(tailKey)) ?? {
      results: [],
      pages: 1,
      done: false,
      total: null,
    };
    // the head's total is the freshest
    if (head.total !== null) tail.total = head.total;
    const stopAt = Math.min(EZTV_LAST_PAGE, tail.pages + budget);
    let read = false;
    while (!tail.done && tail.pages < stopAt) {
      const knownPages = tail.total === null ? stopAt : Math.ceil(tail.total / EZTV_PAGE_SIZE);
      const upTo = Math.min(stopAt, knownPages, tail.pages + EZTV_PAGES_AT_ONCE);
      if (upTo <= tail.pages) {
        tail.done = true;
        break;
      }
      const numbers = Array.from({ length: upTo - tail.pages }, (_, i) => tail.pages + i + 1);
      const pages = await Promise.all(numbers.map((n) => page(imdbDigits, n, signal)));
      read = true;
      for (const p of pages) {
        if (tail.done) break;
        absorb(tail, p);
      }
    }
    if (read) await ctx.cache.put(tailKey, tail, EZTV_TAIL_TTL_S);
    return [...head.results, ...tail.results];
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
