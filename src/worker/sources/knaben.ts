/**
 * Knaben (knaben.org): a meta-index that re-lists public trackers (The Pirate Bay, 1337x, YTS,
 * RuTracker, Nyaa, TokyoTosho, ...), searched through its JSON API:
 *   POST {url} {search_field: "title", query, categories, order_by: "seeders", size, ...}
 *   → {total: {value, relation}, hits: [{title, hash, magnetUrl, link, bytes, seeders,
 *      liveSeeders, tracker, categoryId, ...}]}
 * `hash` is uppercase hex and may be null (some 1337x rows carry only a magnet, or only a
 * `link` to a .torrent through Knaben's proxy). Every query word must appear in the title.
 * The API asks for at most one request every two seconds, so one search is one request
 * (a season query also finds that season's episodes and packs), answers are cached for hours,
 * and an HTTP 429 pauses the source for a while instead of retrying.
 */
import { KNABEN_DEFAULT_URL, SOURCE_TIMEOUT_DEFAULT_MS } from "@shared/sources.ts";
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { fetchJson, isHttpError } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { infoHashFromMagnet, normalizeInfoHash } from "./infohash.ts";
import { searchTitle } from "./source-helpers.ts";
import type { SourceFactory } from "./registry.ts";
import { uniqueByHash } from "./unique.ts";

/** Knaben's top-level categories (its search form): 3000000 Movies, 2000000 TV */
export const KNABEN_MOVIE_CATEGORIES: readonly number[] = [3_000_000];
export const KNABEN_TV_CATEGORIES: readonly number[] = [2_000_000];
/** the API's maximum page size; one page per query */
export const KNABEN_PAGE_SIZE = 300;
/** answers are cached this long (the API is rate-limited) */
export const KNABEN_CACHE_TTL_S = 3 * 3600;
/** after an HTTP 429 the source answers with an error, without asking, for this long */
export const KNABEN_COOLDOWN_MIN_S = 60;
export const KNABEN_COOLDOWN_MAX_S = 600;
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

interface CachedPage {
  results: SourceResult[];
  /** the query matched more than one page */
  truncated: boolean;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

const count = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;

/**
 * The query (title + year for films; title + Sxx for an episode or season, which also finds
 * that season's packs) and, for an episode, the narrower SxxEyy query used only when the
 * season query had more matches than one page. null without a usable title.
 */
export function buildKnabenQueries(
  meta: MediaMeta,
  req: MediaRequest,
): { query: string; episodeQuery: string | null } | null {
  const title = searchTitle(meta.title);
  if (!title) return null;
  if (req.type === "series") {
    if (req.season === null) return { query: title, episodeQuery: null };
    const season = `${title} S${pad2(req.season)}`;
    return {
      query: season,
      episodeQuery: req.episode === null ? null : `${season}E${pad2(req.episode)}`,
    };
  }
  return { query: meta.year ? `${title} ${meta.year}` : title, episodeQuery: null };
}

/** The POST body for one query. */
export function knabenBody(query: string, categories: readonly number[]) {
  return {
    search_field: "title",
    query,
    categories: [...categories],
    order_by: "seeders",
    order_direction: "desc",
    from: 0,
    size: KNABEN_PAGE_SIZE,
    hide_unsafe: true,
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
  const rateLimited = () => new Error(`${spec.name}: ${host} is rate-limiting (HTTP 429)`);
  const cooldownKey = async () => `knaben:v1:cooldown:${(await sha256Hex(url)).slice(0, 32)}`;

  /** One page for a query, from the cache or the API (`fetched` says which). */
  async function page(
    query: string,
    categories: readonly number[],
    signal: AbortSignal,
  ): Promise<CachedPage & { fetched: boolean }> {
    const key = `knaben:v1:${(await sha256Hex(`${url}|${categories.join(",")}|${query}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<CachedPage>(key);
    if (cached) return { ...cached, fetched: false };
    if (await ctx.cache.get<boolean>(await cooldownKey())) throw rateLimited();
    let answer: KnabenAnswer | null;
    try {
      answer = await fetchJson<KnabenAnswer | null>(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(knabenBody(query, categories)),
        fetch: ctx.fetch,
        signal,
        timeoutMs,
        retries: 0,
        label: spec.name,
      });
    } catch (err) {
      if (isHttpError(err) && err.status === 429) {
        const waitS = Math.min(
          KNABEN_COOLDOWN_MAX_S,
          Math.max(KNABEN_COOLDOWN_MIN_S, Math.ceil((err.retryAfterMs ?? 0) / 1000)),
        );
        await ctx.cache.put(await cooldownKey(), true, waitS);
        throw rateLimited();
      }
      throw err;
    }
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
      const queries = buildKnabenQueries(meta, req);
      if (!queries) return [];
      const categories = req.type === "series" ? KNABEN_TV_CATEGORIES : KNABEN_MOVIE_CATEGORIES;
      const first = await page(queries.query, categories, signal);
      if (!first.truncated || !queries.episodeQuery) return uniqueByHash(first.results);
      // the season had more matches than one page: also ask for the episode by name,
      // keeping to the API's pace; its failure keeps the season's results
      try {
        if (first.fetched) await sleep(KNABEN_MIN_INTERVAL_MS, signal);
        const episode = await page(queries.episodeQuery, categories, signal);
        return uniqueByHash([...episode.results, ...first.results]);
      } catch {
        return uniqueByHash(first.results);
      }
    },
  };
};
