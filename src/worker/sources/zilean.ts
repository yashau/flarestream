/**
 * Zilean: a self-hosted index of Debrid Media Manager shared hash lists.
 * API (from its source, Zilean.ApiService/Features/Search):
 * - GET /dmm/filtered?Query=&Season=&Episode=&Year=&ImdbId=&Language=&Resolution=&Category=
 *   → TorrentInfo[] (anonymous; returns [] on any server-side error)
 * - TorrentInfo JSON: info_hash, raw_title, size (bytes as a string), imdb_id, year,
 *   seasons[], episodes[], complete, …
 * - X-API-KEY guards only admin endpoints; we send it when configured (for instances placed
 *   behind a gateway that wants it).
 * Two lookups per request: by IMDb id (exact, but only for titles Zilean has matched to IMDb)
 * and by title (+ year for movies). Episodes are not passed so season packs come back too;
 * the engine filters to the requested episode.
 */
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { fetchJson, HttpError, settledWithLimit } from "../lib/http.ts";
import { normalizeInfoHash } from "./infohash.ts";
import type { SourceFactory } from "./registry.ts";
import { fulfilledOrThrow, uniqueByHash } from "./unique.ts";

export const ZILEAN_TIMEOUT_MS = 8000;
export const ZILEAN_ORIGIN = "Zilean";

interface TorrentInfo {
  info_hash?: string;
  raw_title?: string;
  size?: string | number | null;
}

function toBytes(size: string | number | null | undefined): number | null {
  const n = typeof size === "string" ? Number(size.trim()) : size;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

export function mapZilean(t: TorrentInfo): SourceResult | null {
  const infoHash = normalizeInfoHash(t.info_hash);
  const title = t.raw_title?.trim();
  if (!infoHash || !title) return null;
  return {
    infoHash,
    title,
    sizeBytes: toBytes(t.size),
    seeders: null,
    origin: ZILEAN_ORIGIN,
    magnet: null,
    downloadUrl: null,
  };
}

/** Query strings for /dmm/filtered: IMDb id lookup first, then title. */
export function zileanQueries(meta: MediaMeta, req: MediaRequest): URLSearchParams[] {
  const series = req.type === "series" && req.season !== null;
  const scope = (p: URLSearchParams) => {
    if (series) p.set("Season", String(req.season));
    return p;
  };
  const out: URLSearchParams[] = [];
  const imdb = req.imdbId ?? meta.imdbId;
  if (imdb) out.push(scope(new URLSearchParams({ ImdbId: imdb })));
  const title = meta.title.trim();
  if (title) {
    const p = scope(new URLSearchParams({ Query: title }));
    if (!series && meta.year) p.set("Year", String(meta.year));
    out.push(p);
  }
  return out;
}

/** Zilean instance; `secret` = optional API key. */
export const createZileanSource: SourceFactory<"zilean"> = (config, secret, ctx, spec) => {
  const base = config.url.trim().replace(/\/+$/, "");
  const apiKey = secret?.trim() || null;
  const headers: Record<string, string> = apiKey ? { "X-API-KEY": apiKey } : {};
  const secrets = apiKey ? [apiKey] : [];

  async function run(params: URLSearchParams, signal: AbortSignal): Promise<SourceResult[]> {
    try {
      const data = await fetchJson<unknown>(`${base}/dmm/filtered?${params.toString()}`, {
        headers,
        signal,
        label: "Zilean",
        secrets,
        timeoutMs: config.timeoutMs ?? ZILEAN_TIMEOUT_MS,
        retries: 1,
        fetch: ctx.fetch,
      });
      if (!Array.isArray(data)) return [];
      return (data as TorrentInfo[]).map(mapZilean).filter((r): r is SourceResult => r !== null);
    } catch (err) {
      if (err instanceof HttpError && (err.status === 401 || err.status === 403)) {
        throw new HttpError(`Zilean rejected the request (HTTP ${err.status}): check the API key`, {
          kind: "status",
          status: err.status,
        });
      }
      throw err;
    }
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const queries = zileanQueries(meta, req);
      const settled = await settledWithLimit(queries, queries.length, (q) => run(q, signal));
      return uniqueByHash(fulfilledOrThrow(settled));
    },
  };
};
