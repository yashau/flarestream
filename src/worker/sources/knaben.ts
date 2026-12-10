/**
 * Knaben (knaben.org): a meta-index that re-lists public trackers (The Pirate Bay, 1337x, YTS,
 * RuTracker, Nyaa, TokyoTosho, ...), searched through its JSON API:
 *   POST {url} {search_field: "title", query, categories, order_by: "seeders", size, ...}
 *   → {total: {value, relation}, hits: [{title, hash, magnetUrl, link, bytes, seeders,
 *      liveSeeders, tracker, categoryId, ...}]}
 * `hash` is uppercase hex and may be null (some 1337x rows carry only a magnet, or only a
 * `link` to a .torrent through Knaben's proxy). Every query word must appear in the title.
 * The API asks for at most one request every two seconds, so a search is one request (two,
 * paced, for anime or an overflowing season), answers are cached for hours,
 * and an HTTP 429 or 403 pauses the source for a while instead of retrying (cooldown.ts).
 */
import { KNABEN_DEFAULT_URL, SOURCE_TIMEOUT_DEFAULT_MS } from "@shared/sources.ts";
import type { MediaMeta, MediaRequest, SourceContext, SourceResult } from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { PUBLIC_SOURCE_USER_AGENT, sourceCooldown } from "./cooldown.ts";
import { infoHashFromMagnet, normalizeInfoHash } from "./infohash.ts";
import { searchTitle } from "./source-helpers.ts";
import type { SourceFactory } from "./registry.ts";
import { anilistIdFor } from "./seadex.ts";
import { uniqueByHash } from "./unique.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const KNABEN_CACHE_PREFIX = "knaben:v1:";

/** Knaben's top-level categories (its search form): 3000000 Movies, 2000000 TV, 6000000 Anime */
export const KNABEN_MOVIE_CATEGORIES: readonly number[] = [3_000_000];
export const KNABEN_TV_CATEGORIES: readonly number[] = [2_000_000];
export const KNABEN_ANIME_CATEGORIES: readonly number[] = [6_000_000];
/** the API's maximum page size; one page per query */
export const KNABEN_PAGE_SIZE = 300;
/** answers are cached this long (the API is rate-limited) */
export const KNABEN_CACHE_TTL_S = 3 * 3600;
/** the announced limit: one request per two seconds */
export const KNABEN_MIN_INTERVAL_MS = 2_000;
const ORIGIN = "Knaben";

export interface KnabenHit {
  title?: string | null;
  hash?: string | null;
  magnetUrl?: string | null;
  link?: string | null;
  bytes?: number | null;
  seeders?: number | null;
  liveSeeders?: number | null;
  tracker?: string | null;
}

interface KnabenAnswer {
  total?: { value?: number } | null;
  hits?: KnabenHit[] | null;
}

export interface CachedPage {
  results: SourceResult[];
  /** the query matched more than one page */
  truncated: boolean;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

const count = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;

export interface KnabenQueries {
  query: string;
  /** a second query, sent 2 s later: when the first overflowed its page, or always (anime) */
  followUp: string | null;
  followUpAlways: boolean;
}

/** First Latin-script alias that differs from the title (fansub names are romanised). */
function otherLatinTitle(meta: MediaMeta, title: string): string | null {
  for (const alias of meta.aliases) {
    const s = searchTitle(alias);
    if (s && /^[\x20-\x7e]+$/.test(s) && s.toLowerCase() !== title.toLowerCase()) return s;
  }
  return null;
}

/**
 * Queries, null without a usable title.
 * - films: title + year;
 * - series: title + Sxx (Knaben splits "S02E03" into words, so this also finds the season's
 *   episodes and packs), with title + SxxEyy as the follow-up when that overflows a page;
 * - anime: title + episode number ("Show 05" matches "Show - 05" and "Show S02E05"), the
 *   absolute number when known; films by title alone. The follow-up is the same query
 *   under the first other Latin title (e.g. the romanised one).
 */
export function buildKnabenQueries(
  meta: MediaMeta,
  req: MediaRequest,
  anime = false,
): KnabenQueries | null {
  const title = searchTitle(meta.title);
  if (!title) return null;
  if (anime) {
    const ep = req.type === "series" ? (meta.absoluteEpisode ?? req.episode) : null;
    const q = (t: string) => (ep === null ? t : `${t} ${pad2(ep)}`);
    const other = otherLatinTitle(meta, title);
    return { query: q(title), followUp: other ? q(other) : null, followUpAlways: true };
  }
  if (req.type === "series") {
    if (req.season === null) return { query: title, followUp: null, followUpAlways: false };
    const season = `${title} S${pad2(req.season)}`;
    return {
      query: season,
      followUp: req.episode === null ? null : `${season}E${pad2(req.episode)}`,
      followUpAlways: false,
    };
  }
  const query = meta.year ? `${title} ${meta.year}` : title;
  return { query, followUp: null, followUpAlways: false };
}

/** Categories: films or TV, plus Anime for anime (Knaben files Nyaa's items there). */
export function knabenCategories(req: MediaRequest, anime: boolean): number[] {
  const base = req.type === "series" ? KNABEN_TV_CATEGORIES : KNABEN_MOVIE_CATEGORIES;
  return anime ? [...KNABEN_ANIME_CATEGORIES, ...base] : [...base];
}

/** Whether the request is anime: anime ids on it, or its show is in the anime id index. */
export async function isAnimeRequest(
  ctx: Pick<SourceContext, "fetch" | "cache">,
  meta: MediaMeta,
  req: MediaRequest,
): Promise<boolean> {
  const ids = [meta.anilistId, meta.malId, meta.kitsuId, meta.anidbId, req.kitsuId];
  if (ids.some((id) => id != null) || req.anime) return true;
  return (await anilistIdFor(ctx, meta, req)) != null;
}

/**
 * The POST body for one query. `hide_unsafe` stays off: besides very old and likely-malware
 * rows it hides whole trackers (RuTracker, 1337x, LimeTorrents were missing with it on).
 */
export function knabenBody(query: string, categories: readonly number[]) {
  return {
    search_field: "title",
    query,
    categories: [...categories],
    order_by: "seeders",
    order_direction: "desc",
    from: 0,
    size: KNABEN_PAGE_SIZE,
    hide_unsafe: false,
    hide_xxx: true,
  };
}

/**
 * Hits → results. The hash comes from `hash`, else the magnet; rows with neither keep an
 * http(s) `link` for the pipeline to resolve, others are dropped. The per-hit tracker is
 * the origin; live seeders win over the indexed count.
 */
export function mapKnabenHits(hits: readonly KnabenHit[]): SourceResult[] {
  const out: SourceResult[] = [];
  for (const hit of hits) {
    if (!hit || typeof hit !== "object") continue;
    const title = hit.title?.replace(/\s+/g, " ").trim();
    if (!title) continue;
    const infoHash = normalizeInfoHash(hit.hash) ?? infoHashFromMagnet(hit.magnetUrl);
    const link = hit.link?.trim() ?? "";
    const downloadUrl = !infoHash && /^https?:\/\//i.test(link) ? link : null;
    if (!infoHash && !downloadUrl) continue;
    out.push({
      infoHash,
      title,
      sizeBytes: count(hit.bytes) || null,
      seeders: count(hit.liveSeeders) ?? count(hit.seeders),
      origin: hit.tracker?.trim() || ORIGIN,
      magnet: null,
      downloadUrl,
    });
  }
  return out;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Registry factory (see registry.ts); no secret. */
export const createKnabenSource: SourceFactory<"knaben"> = (config, _secret, ctx, spec) => {
  const url = (config.url ?? KNABEN_DEFAULT_URL).trim();
  const host = new URL(url).host;
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;
  const cooldown = sourceCooldown(ctx, spec.name, host);

  /** One page for a query, from the cache or the API (`fetched` says which). */
  async function page(
    query: string,
    categories: readonly number[],
    signal: AbortSignal,
  ): Promise<CachedPage & { fetched: boolean }> {
    const key = `${KNABEN_CACHE_PREFIX}${(await sha256Hex(`${url}|${categories.join(",")}|${query}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<CachedPage>(key, { results: true });
    if (cached) return { ...cached, fetched: false };
    const answer = await cooldown.run(() =>
      fetchJson<KnabenAnswer | null>(url, {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": PUBLIC_SOURCE_USER_AGENT },
        body: JSON.stringify(knabenBody(query, categories)),
        fetch: ctx.fetch,
        signal,
        timeoutMs,
        retries: 0,
        label: spec.name,
      }),
    );
    if (!answer || typeof answer !== "object" || !Array.isArray(answer.hits)) {
      throw new Error(`${spec.name}: ${host} sent an odd answer`);
    }
    const total = count(answer.total?.value) ?? answer.hits.length;
    const result: CachedPage = {
      results: mapKnabenHits(answer.hits),
      truncated: total > answer.hits.length,
    };
    await ctx.cache.put(key, result, KNABEN_CACHE_TTL_S);
    return { ...result, fetched: true };
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const anime = await isAnimeRequest(ctx, meta, req);
      const queries = buildKnabenQueries(meta, req, anime);
      if (!queries) return [];
      const categories = knabenCategories(req, anime);
      const first = await page(queries.query, categories, signal);
      const { followUp } = queries;
      if (!followUp || !(queries.followUpAlways || first.truncated)) {
        return uniqueByHash(first.results);
      }
      // keeping to the API's pace; a failed follow-up keeps the first query's results
      try {
        if (first.fetched) await sleep(KNABEN_MIN_INTERVAL_MS, signal);
        const more = await page(followUp, categories, signal);
        return uniqueByHash([...more.results, ...first.results]);
      } catch {
        return uniqueByHash(first.results);
      }
    },
  };
};
