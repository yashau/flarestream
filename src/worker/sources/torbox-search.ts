/**
 * TorBox search API (https://search-api.torbox.app, Authorization: Bearer <TorBox API key>;
 * paid TorBox plans). Endpoints as TorBox's own clients and Prowlarr definition use them:
 * - GET /torrents/imdb:<tt>?season=&episode=&metadata=&check_cache=&check_owned=
 * - GET /torrents/search/<query>?… (free-text, used when there is no IMDb id)
 * Response: {success, data: {torrents: [{hash, raw_title, name, title, size, magnet,
 * last_known_seeders | seeders, tracker, cached?}], total_torrents}}. With check_cache=true
 * each torrent carries `cached` for the key's own TorBox account.
 * Rate limit: the TorBox per-key budget (300 requests/min).
 */
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { fetchJson, HttpError } from "../lib/http.ts";
import { normalizeInfoHash } from "./infohash.ts";
import type { SourceFactory } from "./registry.ts";
import { uniqueByHash } from "./unique.ts";

export const TORBOX_SEARCH_BASE = "https://search-api.torbox.app";
export const TORBOX_SEARCH_TIMEOUT_MS = 8000;
const ORIGIN = "TorBox";

interface SearchTorrent {
  hash?: string;
  raw_title?: string;
  name?: string;
  title?: string;
  size?: number | string | null;
  magnet?: string | null;
  last_known_seeders?: number | null;
  seeders?: number | null;
  tracker?: string | null;
  cached?: boolean | null;
}

interface SearchEnvelope {
  success?: boolean;
  error?: string | null;
  detail?: string;
  data?: { torrents?: SearchTorrent[] } | null;
}

/** TorBox's "no results" answer: "Could not find metadata. Please try again later." */
function noMetadata(body: unknown): boolean {
  const b = body as SearchEnvelope | null;
  const text = `${b?.detail ?? ""} ${b?.error ?? ""}`;
  return /could not find metadata/i.test(text);
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

export function mapTorboxTorrent(t: SearchTorrent): SourceResult | null {
  const infoHash = normalizeInfoHash(t.hash);
  const title = (t.raw_title ?? t.name ?? t.title)?.trim();
  if (!infoHash || !title) return null;
  const tracker = t.tracker?.trim();
  const out: SourceResult = {
    infoHash,
    title,
    sizeBytes: num(t.size) || null,
    seeders: num(t.last_known_seeders ?? t.seeders),
    origin: tracker ? tracker.slice(0, 40) : ORIGIN,
    magnet: t.magnet?.startsWith("magnet:") ? t.magnet : null,
    downloadUrl: null,
  };
  if (typeof t.cached === "boolean") out.cached = t.cached;
  return out;
}

/** Path + query for a request: by IMDb id when known, else free text. */
export function torboxSearchPath(
  meta: MediaMeta,
  req: MediaRequest,
  checkCache: boolean,
): string | null {
  const q = new URLSearchParams({
    metadata: "false",
    check_cache: String(checkCache),
    check_owned: "false",
  });
  const imdb = req.imdbId ?? meta.imdbId;
  if (imdb) {
    if (req.type === "series" && req.season !== null) {
      q.set("season", String(req.season));
      if (req.episode !== null) q.set("episode", String(req.episode));
    }
    return `/torrents/imdb:${encodeURIComponent(imdb)}?${q.toString()}`;
  }
  const title = meta.title.trim();
  if (!title) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const text =
    req.type === "series" && req.season !== null
      ? `${title} S${pad(req.season)}${req.episode !== null ? `E${pad(req.episode)}` : ""}`
      : `${title}${meta.year ? ` ${meta.year}` : ""}`;
  return `/torrents/search/${encodeURIComponent(text)}?${q.toString()}`;
}

/**
 * TorBox search; key = the playing addon's TorBox account, else the source's own secret.
 * Throws when neither is available.
 */
export const createTorboxSearchSource: SourceFactory<"torbox-search"> = (
  config,
  secret,
  ctx,
  spec,
) => {
  const addonKey = ctx.debrid?.provider === "torbox" ? ctx.debrid.apiKey.trim() : "";
  const key = addonKey || secret?.trim() || "";
  const checkCache = config.checkCache ?? true;
  // the cache flag is about the key's account: only meaningful when it is the addon's own
  const trustCached = addonKey !== "" && checkCache;

  return {
    id: spec.id,
    async search(meta, req, signal) {
      if (!key) throw new Error("TorBox search needs a TorBox API key");
      const path = torboxSearchPath(meta, req, trustCached);
      if (!path) return [];
      let env: SearchEnvelope | null;
      try {
        env = await fetchJson<SearchEnvelope>(TORBOX_SEARCH_BASE + path, {
          headers: { authorization: `Bearer ${key}` },
          signal,
          label: "TorBox search",
          secrets: [key],
          timeoutMs: config.timeoutMs ?? TORBOX_SEARCH_TIMEOUT_MS,
          retries: 1,
          fetch: ctx.fetch,
        });
      } catch (err) {
        if (err instanceof HttpError && (err.status === 401 || err.status === 403)) {
          throw new HttpError(
            `TorBox search rejected the API key (HTTP ${err.status}; needs a paid plan)`,
            { kind: "status", status: err.status },
          );
        }
        if (err instanceof HttpError && noMetadata(err.body)) return [];
        throw err;
      }
      if (env?.success === false) {
        if (noMetadata(env)) return [];
        throw new Error(`TorBox search error: ${env.error ?? "request failed"}`);
      }
      const torrents = env?.data?.torrents;
      if (!Array.isArray(torrents)) return [];
      const results = torrents.map(mapTorboxTorrent).filter((r): r is SourceResult => r !== null);
      if (!trustCached) for (const r of results) delete r.cached;
      return uniqueByHash(results);
    },
  };
};
