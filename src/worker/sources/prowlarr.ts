/**
 * Prowlarr source: GET {url}/api/v1/search?query=&type=&limit= with X-Api-Key.
 * Verified against Prowlarr (develop) Prowlarr.Api.V1/Search/SearchController.cs +
 * SearchResource.cs (query, type, indexerIds, categories, limit, offset) and
 * IndexerSearch/NewznabRequest.cs: for type=movie|tvsearch, `{ImdbId:tt…}`,
 * `{TmdbId:…}`, `{TvdbId:…}` (tv), `{Season:n}`, `{Episode:n}` tokens in `query` are
 * lifted into id/season/ep parameters (case-insensitive) and removed from the text.
 */
import type {
  MediaMeta,
  MediaRequest,
  ProwlarrConfig,
  SourceProvider,
  SourceResult,
} from "../core/types.ts";
import { fetchJson, HttpError, MAX_OUTBOUND_CONNECTIONS, settledWithLimit } from "../lib/http.ts";
import { infoHashFromMagnet, normalizeInfoHash } from "./infohash.ts";
import { prowlarrBase, prowlarrHeaders, prowlarrSecrets } from "./prowlarr-http.ts";
import type { SourceFactory } from "./registry.ts";

export const PROWLARR_SEARCH_TIMEOUT_MS = 15_000;
/** per-query result cap passed to Prowlarr */
export const PROWLARR_LIMIT = 100;

export interface ProwlarrQuery {
  type: "search" | "movie" | "tvsearch";
  query: string;
}

/** Shape of one item of Prowlarr's ReleaseResource list (fields we use). */
export interface ProwlarrRelease {
  guid?: string;
  title?: string;
  size?: number;
  indexer?: string;
  seeders?: number | null;
  infoHash?: string | null;
  magnetUrl?: string | null;
  downloadUrl?: string | null;
  protocol?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Title for free-text queries: punctuation that trips tracker search engines removed. */
export function searchTitle(title: string): string {
  return title
    .replace(/[:;'"!?,.()[\]{}]/g, " ")
    .replace(/&/g, " and ")
    .replace(/\s+/g, " ")
    .trim();
}

function idTokens(meta: MediaMeta, req: MediaRequest, series: boolean): string {
  const imdb = meta.imdbId ?? req.imdbId;
  const tmdb = meta.tmdbId ?? req.tmdbId;
  const tvdb = meta.tvdbId ?? req.tvdbId ?? null;
  let t = "";
  if (imdb) t += `{ImdbId:${imdb}}`;
  if (tmdb) t += `{TmdbId:${tmdb}}`;
  if (series && tvdb) t += `{TvdbId:${tvdb}}`;
  return t;
}

export function buildProwlarrQueries(meta: MediaMeta, req: MediaRequest): ProwlarrQuery[] {
  const queries: ProwlarrQuery[] = [];
  const title = searchTitle(meta.title);
  if (req.type === "movie") {
    const ids = idTokens(meta, req, false);
    if (ids) queries.push({ type: "movie", query: ids });
    if (title) queries.push({ type: "search", query: meta.year ? `${title} ${meta.year}` : title });
    return queries;
  }
  const s = req.season;
  const e = req.episode;
  if (s === null || e === null) return queries;
  const ids = idTokens(meta, req, true);
  if (ids) {
    queries.push({ type: "tvsearch", query: `${ids}{Season:${s}}{Episode:${e}}` });
    queries.push({ type: "tvsearch", query: `${ids}{Season:${s}}` });
  }
  if (title) {
    queries.push({ type: "search", query: `${title} S${pad(s)}E${pad(e)}` });
    queries.push({ type: "search", query: `${title} S${pad(s)}` });
    queries.push({ type: "search", query: `${title} Complete` });
  }
  return queries;
}

export function mapRelease(r: ProwlarrRelease): SourceResult | null {
  if (r.protocol && r.protocol.toLowerCase() !== "torrent") return null;
  const title = r.title?.trim();
  if (!title) return null;
  const magnet =
    (r.magnetUrl?.startsWith("magnet:") ? r.magnetUrl : null) ??
    (r.guid?.startsWith("magnet:") ? r.guid : null) ??
    (r.downloadUrl?.startsWith("magnet:") ? r.downloadUrl : null);
  const isHttp = (u: string | null | undefined): u is string => !!u && /^https?:\/\//i.test(u);
  // magnetUrl can be an http link (Prowlarr's proxy) that redirects to the magnet
  const downloadUrl = isHttp(r.downloadUrl)
    ? r.downloadUrl
    : isHttp(r.magnetUrl)
      ? r.magnetUrl
      : null;
  const infoHash = normalizeInfoHash(r.infoHash) ?? infoHashFromMagnet(magnet);
  if (!infoHash && !magnet && !downloadUrl) return null;
  return {
    infoHash,
    title,
    sizeBytes: typeof r.size === "number" && r.size > 0 ? r.size : null,
    seeders: typeof r.seeders === "number" && r.seeders >= 0 ? r.seeders : null,
    origin: r.indexer?.trim() || "Prowlarr",
    magnet,
    downloadUrl,
  };
}

/** Dedupe by info hash, else by title+size; keeps the first, with the highest seeders seen. */
export function dedupeResults(results: SourceResult[]): SourceResult[] {
  const byKey = new Map<string, SourceResult>();
  for (const r of results) {
    const key = r.infoHash ? `h:${r.infoHash}` : `t:${r.title.toLowerCase()}|${r.sizeBytes ?? "?"}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, r);
      continue;
    }
    if ((r.seeders ?? -1) > (prev.seeders ?? -1)) byKey.set(key, { ...prev, seeders: r.seeders });
  }
  return [...byKey.values()];
}

export interface ProwlarrSourceOptions {
  /** provider id (default "prowlarr") */
  id?: string;
  /** e.g. the search's pooled fetch (default: global fetch) */
  fetch?: typeof fetch;
  /** per-request timeout (default PROWLARR_SEARCH_TIMEOUT_MS) */
  timeoutMs?: number;
}

export function createProwlarrSource(
  cfg: ProwlarrConfig,
  opts: ProwlarrSourceOptions = {},
): SourceProvider {
  const base = prowlarrBase(cfg);
  const headers = prowlarrHeaders(cfg);
  const secrets = prowlarrSecrets(cfg);

  async function run(q: ProwlarrQuery, signal: AbortSignal): Promise<SourceResult[]> {
    const url = new URL(`${base}/api/v1/search`);
    url.searchParams.set("query", q.query);
    url.searchParams.set("type", q.type);
    url.searchParams.set("limit", String(PROWLARR_LIMIT));
    try {
      const data = await fetchJson<unknown>(url.toString(), {
        headers,
        signal,
        label: "Prowlarr",
        secrets,
        timeoutMs: opts.timeoutMs ?? PROWLARR_SEARCH_TIMEOUT_MS,
        fetch: opts.fetch,
        retries: 1,
      });
      if (!Array.isArray(data)) return [];
      return (data as ProwlarrRelease[])
        .map(mapRelease)
        .filter((r): r is SourceResult => r !== null);
    } catch (err) {
      if (err instanceof HttpError && (err.status === 401 || err.status === 403)) {
        throw new HttpError(`Prowlarr rejected the credentials (HTTP ${err.status})`, {
          kind: "status",
          status: err.status,
        });
      }
      throw err;
    }
  }

  return {
    id: opts.id ?? "prowlarr",
    async search(meta, req, signal) {
      const queries = buildProwlarrQueries(meta, req);
      const settled = await settledWithLimit(queries, MAX_OUTBOUND_CONNECTIONS, (q) =>
        run(q, signal),
      );
      const ok = settled.filter((s) => s.status === "fulfilled");
      if (ok.length === 0) {
        const failed = settled.find((s) => s.status === "rejected");
        if (failed) throw failed.reason;
        return [];
      }
      return dedupeResults(ok.flatMap((s) => s.value));
    },
  };
}

/** a Prowlarr configured in D1 (/api/sources): url in the config, API key as the secret */
export const createConfiguredProwlarrSource: SourceFactory<"prowlarr"> = (
  config,
  secret,
  ctx,
  spec,
) => {
  if (!secret) throw new Error(`${spec.name}: no API key configured`);
  return createProwlarrSource(
    { url: config.url, apiKey: secret },
    { id: spec.id, fetch: ctx.fetch, timeoutMs: config.timeoutMs },
  );
};
