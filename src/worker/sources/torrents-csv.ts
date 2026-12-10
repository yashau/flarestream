/**
 * Torrents-CSV (torrents-csv.com): an open database of public torrents that still have seeders,
 * searched through its JSON API:
 *   GET {url}/service/search?q=<query>&size=25[&after=<next>]
 *   → {torrents: [{infohash, name, size_bytes, seeders, leechers, created_unix, ...}],
 *      next: <cursor> | null}
 * Pages hold 25 rows, best-seeded first; `next` is the cursor for the following page. Every
 * query word must appear in the name, and "S01" does not match "S01E01", so an episode is
 * searched twice: by SxxEyy and by Sxx (season packs).
 */
import { SOURCE_TIMEOUT_DEFAULT_MS, TORRENTS_CSV_DEFAULT_URL } from "@shared/sources.ts";
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { PUBLIC_SOURCE_USER_AGENT, sourceCooldown } from "./cooldown.ts";
import { normalizeInfoHash } from "./infohash.ts";
import { searchTitle } from "./source-helpers.ts";
import type { SourceFactory } from "./registry.ts";
import { fulfilledOrThrow, uniqueByHash } from "./unique.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const TORRENTS_CSV_CACHE_PREFIX = "tcsv:v1:";

/** rows per page (the API's own page size) */
export const TORRENTS_CSV_PAGE_SIZE = 25;
/** pages read per query */
export const TORRENTS_CSV_MAX_PAGES = 2;
/** answers are cached this long */
export const TORRENTS_CSV_CACHE_TTL_S = 60 * 60;
const ORIGIN = "Torrents-CSV";

export interface TorrentsCsvRow {
  infohash?: string | null;
  name?: string | null;
  size_bytes?: number | null;
  seeders?: number | null;
}

interface TorrentsCsvAnswer {
  torrents?: TorrentsCsvRow[] | null;
  next?: number | string | null;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

const count = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;

/** Queries: title + year (films); title + SxxEyy then title + Sxx (episodes); else title. */
export function buildTorrentsCsvQueries(meta: MediaMeta, req: MediaRequest): string[] {
  const title = searchTitle(meta.title);
  if (!title) return [];
  if (req.type !== "series") return [meta.year ? `${title} ${meta.year}` : title];
  if (req.season === null) return [title];
  const season = `${title} S${pad2(req.season)}`;
  return req.episode === null ? [season] : [`${season}E${pad2(req.episode)}`, season];
}

/** Rows → results (rows without a valid hash or a name are dropped). */
export function mapTorrentsCsvRows(rows: readonly TorrentsCsvRow[]): SourceResult[] {
  const out: SourceResult[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const infoHash = normalizeInfoHash(row.infohash);
    const title = row.name?.replace(/\s+/g, " ").trim();
    if (!infoHash || !title) continue;
    out.push({
      infoHash,
      title,
      sizeBytes: count(row.size_bytes) || null,
      seeders: count(row.seeders),
      origin: ORIGIN,
      magnet: null,
      downloadUrl: null,
    });
  }
  return out;
}

/** Registry factory (see registry.ts); no secret. */
export const createTorrentsCsvSource: SourceFactory<"torrents-csv"> = (
  config,
  _secret,
  ctx,
  spec,
) => {
  const base = (config.url ?? TORRENTS_CSV_DEFAULT_URL).trim().replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;
  const cooldown = sourceCooldown(ctx, spec.name, new URL(base).host);

  async function search(q: string, signal: AbortSignal): Promise<SourceResult[]> {
    const key = `${TORRENTS_CSV_CACHE_PREFIX}${(await sha256Hex(`${base}|${q}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<SourceResult[]>(key, { results: true });
    if (cached) return cached;
    const results: SourceResult[] = [];
    let after: string | null = null;
    for (let p = 0; p < TORRENTS_CSV_MAX_PAGES; p++) {
      const url = new URL(`${base}/service/search`);
      url.searchParams.set("q", q);
      url.searchParams.set("size", String(TORRENTS_CSV_PAGE_SIZE));
      if (after !== null) url.searchParams.set("after", after);
      const answer = await cooldown.run(() =>
        fetchJson<TorrentsCsvAnswer | null>(url.toString(), {
          headers: { "user-agent": PUBLIC_SOURCE_USER_AGENT },
          fetch: ctx.fetch,
          signal,
          timeoutMs,
          // a refusal pauses the source (cooldown.ts); retries would only add to it
          retries: 0,
          label: spec.name,
        }),
      );
      if (!answer || typeof answer !== "object" || !Array.isArray(answer.torrents)) {
        throw new Error(`${spec.name}: ${url.host} sent an odd answer`);
      }
      results.push(...mapTorrentsCsvRows(answer.torrents));
      const next = answer.next;
      if (answer.torrents.length < TORRENTS_CSV_PAGE_SIZE || next === null || next === undefined)
        break;
      after = String(next);
    }
    await ctx.cache.put(key, results, TORRENTS_CSV_CACHE_TTL_S);
    return results;
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const queries = buildTorrentsCsvQueries(meta, req);
      // ctx.fetch is pool-limited: start everything, the pool queues
      const settled = await Promise.allSettled(queries.map((q) => search(q, signal)));
      return uniqueByHash(fulfilledOrThrow(settled));
    },
  };
};
