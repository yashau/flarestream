/**
 * AnimeTosho (anime): a mirror and index of Nyaa, nekoBT and TokyoTosho (and AniDex's past
 * uploads) that tags every torrent with its AniDB anime id. JSON feed:
 *   GET {url}/json?aid=<AniDB anime id>&q=<words>&page=<n>
 * `aid` and `q` combine (AND); `q` also matches file names inside a torrent, so
 * `aid=18886&q=05` finds "S02E05", "- 33 (S02E05)" and the season's batches. 75 rows a page:
 * [{title, info_hash (hex, may be null), magnet_uri, total_size (bytes), seeders, status
 * ("complete", "processing", "skipped", "unknown"), anidb_aid, anidb_eid, nyaa_id, ...}].
 * No match: an empty array.
 * The original animetosho.org stopped adding torrents in May 2026 and shut its own feed
 * server down in October 2026; the default feed host belongs to animetosho.net, which carries
 * the index on (same JSON feed, still updated). Point `url` elsewhere if that changes.
 *
 * The AniDB id comes from the request (kitsu ids) or from the anime id dataset by TVDB id and
 * season, read-only (never downloads it). Without one, or when the id finds nothing for the
 * requested episode, the title is searched. Nyaa and The Pirate Bay refuse Cloudflare Worker
 * egress, so this is the Worker's main route to Nyaa's catalogue. HTTP 429/403 pause the
 * source (cooldown.ts) instead of retrying.
 */
import { ANIMETOSHO_DEFAULT_URL, SOURCE_TIMEOUT_DEFAULT_MS } from "@shared/sources.ts";
import { createAnimeIdResolver, entryForSeason, type AnimeEntry } from "../anime/ids.ts";
import type { MediaMeta, MediaRequest, SourceContext, SourceResult } from "../core/types.ts";
import { coversEpisode } from "../engine/match.ts";
import { parseRelease } from "../engine/title.ts";
import { fetchJson } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { PUBLIC_SOURCE_USER_AGENT, sourceCooldown } from "./cooldown.ts";
import { infoHashFromMagnet, normalizeInfoHash } from "./infohash.ts";
import type { SourceFactory } from "./registry.ts";
import { dedupeResults, latinTitles, pad2 } from "./source-helpers.ts";
import { fulfilledOrThrow } from "./unique.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const ANIMETOSHO_CACHE_PREFIX = "animetosho:v1:";

/** rows per page of the feed (fixed by the site) */
export const ANIMETOSHO_PAGE_SIZE = 75;
/** most pages read per query (the next page only when the previous one was full) */
export const ANIMETOSHO_MAX_PAGES = 2;
/** most queries per stage (AniDB id, then title) */
export const ANIMETOSHO_MAX_QUERIES = 3;
/** answers are cached this long */
export const ANIMETOSHO_CACHE_TTL_S = 15 * 60;
/**
 * Entry statuses kept. The status is AnimeTosho's own mirroring state, not the torrent's:
 * "skipped" (not mirrored, e.g. large batches) and "unknown" (older entries) are complete,
 * valid torrents; only "processing" (still being fetched) is left out.
 */
export const ANIMETOSHO_STATUSES: readonly string[] = ["complete", "skipped", "unknown"];
/** titles searched when there is no AniDB id */
const MAX_TITLES = 2;
const ORIGIN = "AnimeTosho";

export interface AnimeToshoRow {
  title?: string | null;
  torrent_name?: string | null;
  info_hash?: string | null;
  magnet_uri?: string | null;
  total_size?: number | string | null;
  seeders?: number | string | null;
  status?: string | null;
}

/** one feed search: by AniDB id, by words, or both */
export interface AnimeToshoQuery {
  aid: number | null;
  q: string | null;
}

/** the AniDB anime of a request and the episode number within it, when known */
export interface AnidbTarget {
  aid: number;
  episode: number | null;
}

const count = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/** Feed rows → results: unfinished entries and entries without an info hash skipped. */
export function mapAnimeToshoRows(rows: readonly AnimeToshoRow[]): SourceResult[] {
  const out: SourceResult[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    if (!ANIMETOSHO_STATUSES.includes(String(row.status ?? "").toLowerCase())) continue;
    const infoHash = normalizeInfoHash(row.info_hash) ?? infoHashFromMagnet(row.magnet_uri);
    const title = (row.title || row.torrent_name)?.replace(/\s+/g, " ").trim();
    if (!infoHash || !title) continue;
    out.push({
      infoHash,
      title,
      sizeBytes: count(row.total_size) || null,
      seeders: count(row.seeders),
      origin: ORIGIN,
      magnet: null,
      downloadUrl: null,
    });
  }
  return out;
}

/** the episode number within an AniDB entry (TVDB numbering minus the entry's offset) */
function entryEpisode(entry: AnimeEntry, meta: MediaMeta, req: MediaRequest): number | null {
  if (req.episode === null) return null;
  let n: number | null = null;
  if (entry.season === req.season) n = req.episode - entry.offset;
  else if (entry.season === -1) n = (meta.absoluteEpisode ?? req.episode) - entry.offset;
  return n !== null && n > 0 ? n : null;
}

/**
 * The AniDB anime of a request: the meta's AniDB id (kitsu requests), else the dataset
 * entry of the series' TVDB season. Read-only: a missing id index reads as "unknown".
 */
export async function anidbTarget(
  ctx: Pick<SourceContext, "fetch" | "cache">,
  meta: MediaMeta,
  req: MediaRequest,
): Promise<AnidbTarget | null> {
  const tvdbId = meta.tvdbId ?? req.tvdbId;
  const seasonal = req.type === "series" && req.season !== null;
  const entries =
    seasonal && tvdbId
      ? await createAnimeIdResolver({ store: ctx.cache, fetch: ctx.fetch }).byTvdb(tvdbId, {
          readOnly: true,
        })
      : [];
  if (meta.anidbId != null) {
    const entry = entries.find((e) => e.anidb === meta.anidbId);
    return { aid: meta.anidbId, episode: entry ? entryEpisode(entry, meta, req) : null };
  }
  if (!seasonal || req.season === null) return null;
  const entry = entryForSeason(entries, req.season, req.episode);
  return entry ? { aid: entry.anidb, episode: entryEpisode(entry, meta, req) } : null;
}

const unique = (ns: (number | null | undefined)[]): number[] => [
  ...new Set(ns.filter((n): n is number => n != null && n > 0)),
];

/**
 * By AniDB id: the episode number(s) as words ("05": the number within the AniDB entry, the
 * absolute number, the TVDB number), or the whole entry for films and season requests.
 */
export function buildAidQueries(
  target: AnidbTarget,
  meta: MediaMeta,
  req: MediaRequest,
): AnimeToshoQuery[] {
  if (req.type === "movie" || req.episode === null) return [{ aid: target.aid, q: null }];
  return unique([target.episode, meta.absoluteEpisode, req.episode])
    .slice(0, ANIMETOSHO_MAX_QUERIES)
    .map((n) => ({ aid: target.aid, q: pad2(n) }));
}

/** By title: "Show 05" (absolute) and "Show S01E05", or the bare title. */
export function buildTitleQueries(meta: MediaMeta, req: MediaRequest): AnimeToshoQuery[] {
  const titles = latinTitles(meta, MAX_TITLES);
  const queries: string[] = [];
  if (req.type === "movie" || req.season === null || req.episode === null) {
    queries.push(...titles);
  } else {
    const abs = meta.absoluteEpisode ?? (req.season === 1 ? req.episode : null);
    titles.forEach((t, i) => {
      if (abs !== null) queries.push(`${t} ${pad2(abs)}`);
      if (i === 0) queries.push(`${t} S${pad2(req.season ?? 0)}E${pad2(req.episode ?? 0)}`);
    });
  }
  return [...new Set(queries)].slice(0, ANIMETOSHO_MAX_QUERIES).map((q) => ({ aid: null, q }));
}

/**
 * Whether a release can hold the requested episode: the engine's own season/episode test,
 * and, within an AniDB entry (`target`), also the entry's own episode numbering and
 * number-less batches of the entry.
 */
export function coversAnimeRequest(
  title: string,
  meta: MediaMeta,
  req: MediaRequest,
  target: AnidbTarget | null,
): boolean {
  if (req.type === "movie" || req.season === null) return true;
  const p = parseRelease(title);
  if (coversEpisode(p, req.season, req.episode, meta.absoluteEpisode, meta.airDate)) return true;
  if (!target || p.seasons.length > 0) return false;
  if (p.episodes.length === 0) return true;
  return target.episode !== null && p.episodes.includes(target.episode);
}

export interface CachedPage {
  results: SourceResult[];
  /** the page was full: a next page may exist */
  full: boolean;
}

/** Registry factory (see registry.ts); no secret. */
export const createAnimeToshoSource: SourceFactory<"animetosho"> = (config, _secret, ctx, spec) => {
  const base = (config.url ?? ANIMETOSHO_DEFAULT_URL).trim().replace(/\/+$/, "");
  const host = new URL(base).host;
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;
  const cooldown = sourceCooldown(ctx, spec.name, host);

  async function page(query: AnimeToshoQuery, n: number, signal: AbortSignal) {
    const id = `${base}|${query.aid ?? ""}|${query.q ?? ""}|${n}`;
    const key = `${ANIMETOSHO_CACHE_PREFIX}${(await sha256Hex(id)).slice(0, 32)}`;
    const cached = await ctx.cache.get<CachedPage>(key, { results: true });
    if (cached) return cached;
    const url = new URL(`${base}/json`);
    if (query.aid !== null) url.searchParams.set("aid", String(query.aid));
    if (query.q !== null) url.searchParams.set("q", query.q);
    if (n > 1) url.searchParams.set("page", String(n));
    const rows = await cooldown.run(() =>
      fetchJson<AnimeToshoRow[] | null>(url.toString(), {
        fetch: ctx.fetch,
        signal,
        timeoutMs,
        retries: 0,
        label: spec.name,
        headers: { "user-agent": PUBLIC_SOURCE_USER_AGENT },
      }),
    );
    if (rows !== null && !Array.isArray(rows))
      throw new Error(`${spec.name}: odd answer from ${host}`);
    const result: CachedPage = {
      results: mapAnimeToshoRows(rows ?? []),
      full: (rows?.length ?? 0) >= ANIMETOSHO_PAGE_SIZE,
    };
    await ctx.cache.put(key, result, ANIMETOSHO_CACHE_TTL_S);
    return result;
  }

  async function run(query: AnimeToshoQuery, signal: AbortSignal): Promise<SourceResult[]> {
    const out: SourceResult[] = [];
    for (let n = 1; n <= ANIMETOSHO_MAX_PAGES; n++) {
      const p = await page(query, n, signal);
      out.push(...p.results);
      if (!p.full) break;
    }
    return out;
  }

  async function stage(
    queries: AnimeToshoQuery[],
    keep: (r: SourceResult) => boolean,
    signal: AbortSignal,
  ): Promise<SourceResult[]> {
    // ctx.fetch is pool-limited: start everything, the pool queues
    const settled = await Promise.allSettled(queries.map((q) => run(q, signal)));
    return dedupeResults(fulfilledOrThrow(settled).filter(keep));
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const target = await anidbTarget(ctx, meta, req);
      if (target) {
        const byId = await stage(
          buildAidQueries(target, meta, req),
          (r) => coversAnimeRequest(r.title, meta, req, target),
          signal,
        );
        if (byId.length > 0) return byId;
      }
      const queries = buildTitleQueries(meta, req);
      if (queries.length === 0) return [];
      return stage(queries, (r) => coversAnimeRequest(r.title, meta, req, null), signal);
    },
  };
};
