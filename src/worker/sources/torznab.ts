/**
 * Torznab source: any Torznab endpoint (Jackett, BitMagnet, other Torznab services).
 *
 * - `t=caps` tells which search modes and parameters the endpoint supports; it is cached in
 *   KV (TORZNAB_CAPS_TTL_S). Without caps we assume plain `t=search` only.
 * - ID searches (`t=movie` / `t=tvsearch` with imdbid, tvdbid, season, ep) when supported,
 *   plus free-text `t=search` queries (title + year / SxxEyy / Sxx).
 * - Items: title, size, seeders / infohash / magneturl from torznab:attr, else the magnet or
 *   .torrent link (resolved later by the pipeline's hash resolution).
 * The API key travels in the query string, so it never appears in errors (lib/http.ts).
 */
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { fetchText, HttpError } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { infoHashFromMagnet, normalizeInfoHash } from "./infohash.ts";
import { searchTitle } from "./source-helpers.ts";
import type { SourceFactory } from "./registry.ts";
import {
  parseTorznabCaps,
  parseTorznabItems,
  torznabError,
  type TorznabCaps,
  type TorznabItem,
} from "./torznab-xml.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const TORZNAB_CAPS_CACHE_PREFIX = "torznab-caps:";

export const TORZNAB_CAPS_TTL_S = 24 * 3600;
export const TORZNAB_DEFAULT_TIMEOUT_MS = 8_000;
/** result cap asked of the endpoint per query */
export const TORZNAB_LIMIT = 100;
/**
 * Send IMDb ids with their "tt" prefix. The Newznab spec uses bare digits, but Jackett
 * and BitMagnet accept the prefixed form and some only that one.
 */
export const TORZNAB_IMDB_WITH_TT = true;

export interface TorznabQuery {
  t: "search" | "movie" | "tvsearch";
  params: Record<string, string>;
}

const pad = (n: number) => String(n).padStart(2, "0");
const has = (params: string[], p: string) => params.includes(p);

export function buildTorznabQueries(
  caps: TorznabCaps | null,
  meta: MediaMeta,
  req: MediaRequest,
): TorznabQuery[] {
  const queries: TorznabQuery[] = [];
  const imdb = meta.imdbId ?? req.imdbId;
  const imdbParam = imdb ? (TORZNAB_IMDB_WITH_TT ? imdb : imdb.replace(/^tt/, "")) : null;
  const tvdb = meta.tvdbId ?? req.tvdbId ?? null;
  const title = searchTitle(meta.title);
  const textSearch = caps === null || caps.search.available;

  if (req.type === "movie") {
    const movie = caps?.movieSearch;
    if (movie?.available && imdbParam && has(movie.params, "imdbid")) {
      queries.push({ t: "movie", params: { imdbid: imdbParam } });
    }
    if (title && textSearch) {
      queries.push({ t: "search", params: { q: meta.year ? `${title} ${meta.year}` : title } });
    }
    return queries;
  }
  const s = req.season;
  const e = req.episode;
  if (s === null || e === null) return queries;
  const tv = caps?.tvSearch;
  if (tv?.available && has(tv.params, "season")) {
    const id: Record<string, string> = {};
    if (imdbParam && has(tv.params, "imdbid")) id.imdbid = imdbParam;
    else if (tvdb && has(tv.params, "tvdbid")) id.tvdbid = String(tvdb);
    if (Object.keys(id).length > 0) {
      if (has(tv.params, "ep")) {
        queries.push({ t: "tvsearch", params: { ...id, season: String(s), ep: String(e) } });
      }
      queries.push({ t: "tvsearch", params: { ...id, season: String(s) } });
    }
  }
  if (title && textSearch) {
    queries.push({ t: "search", params: { q: `${title} S${pad(s)}E${pad(e)}` } });
    queries.push({ t: "search", params: { q: `${title} S${pad(s)}` } });
  }
  return queries;
}

export function mapTorznabItem(item: TorznabItem, fallbackOrigin: string): SourceResult | null {
  const a = item.attrs;
  const magnetAttr = a.get("magneturl") ?? null;
  const candidates = [magnetAttr, item.link, item.guid, item.enclosureUrl];
  const magnet = candidates.find((u) => u?.startsWith("magnet:")) ?? null;
  const httpLink = candidates.find((u) => !!u && /^https?:\/\//i.test(u)) ?? null;
  const infoHash = normalizeInfoHash(a.get("infohash")) ?? infoHashFromMagnet(magnet);
  if (!infoHash && !magnet && !httpLink) return null;
  const seeders = Number(a.get("seeders"));
  return {
    infoHash,
    title: item.title,
    sizeBytes: item.size !== null && item.size > 0 ? item.size : null,
    seeders: a.has("seeders") && Number.isFinite(seeders) && seeders >= 0 ? seeders : null,
    origin: item.indexer?.trim() || fallbackOrigin,
    magnet,
    downloadUrl: infoHash || magnet ? null : httpLink,
  };
}

function endpoint(url: string, secret: string | null, params: Record<string, string>): string {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (secret) u.searchParams.set("apikey", secret);
  return u.toString();
}

export const createTorznabSource: SourceFactory<"torznab"> = (config, secret, ctx, spec) => {
  const timeoutMs = config.timeoutMs ?? TORZNAB_DEFAULT_TIMEOUT_MS;
  const secrets = secret ? [secret] : [];
  const label = spec.name;

  async function get(params: Record<string, string>, signal: AbortSignal): Promise<string> {
    const xml = await fetchText(endpoint(config.url, secret, params), {
      fetch: ctx.fetch,
      signal,
      timeoutMs,
      retries: 1,
      label,
      secrets,
      headers: { accept: "application/rss+xml, application/xml, text/xml" },
    }).catch((err: unknown) => {
      if (err instanceof HttpError && (err.status === 401 || err.status === 403)) {
        throw new HttpError(`${label} rejected the API key (HTTP ${err.status})`, {
          kind: "status",
          status: err.status,
        });
      }
      throw err;
    });
    const error = torznabError(xml);
    if (error) throw new Error(`${label}: ${error}`);
    return xml;
  }

  async function caps(signal: AbortSignal): Promise<TorznabCaps | null> {
    const key = `${TORZNAB_CAPS_CACHE_PREFIX}${(await sha256Hex(`${config.url}|${secret ?? ""}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<TorznabCaps>(key);
    if (cached) return cached;
    try {
      const parsed = parseTorznabCaps(await get({ t: "caps" }, signal));
      if (parsed) await ctx.cache.put(key, parsed, TORZNAB_CAPS_TTL_S);
      return parsed;
    } catch (err) {
      // a rejected key fails every search too: say so instead of returning nothing
      if (err instanceof HttpError && err.kind === "status") throw err;
      return null;
    }
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const queries = buildTorznabQueries(await caps(signal), meta, req);
      const cats: Record<string, string> = config.categories?.length
        ? { cat: config.categories.join(",") }
        : {};
      const settled = await Promise.allSettled(
        queries.map((q) =>
          get({ t: q.t, ...q.params, ...cats, limit: String(TORZNAB_LIMIT) }, signal),
        ),
      );
      const ok = settled.filter((s) => s.status === "fulfilled");
      if (ok.length === 0) {
        const failed = settled.find((s) => s.status === "rejected");
        if (failed) throw failed.reason;
        return [];
      }
      return ok
        .flatMap((s) => parseTorznabItems(s.value))
        .map((item) => mapTorznabItem(item, label))
        .filter((r): r is SourceResult => r !== null);
    },
  };
};
