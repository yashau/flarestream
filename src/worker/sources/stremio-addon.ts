/**
 * Stremio addon source: any Stremio stream addon. GET {base}/stream/{type}/{id}.json, where
 * id is the IMDb id ("tt…", "tt…:s:e" for episodes), else the request's own id. Only
 * torrent streams (with `infoHash`, optional `fileIdx`) are used; url-only streams (already
 * resolved links) are ignored. Size, seeders and the tracker name are read heuristically
 * from the stream's texts, since every addon formats them its own way.
 *
 * The addon URL often carries private configuration, so it is the source's secret: it never
 * appears in errors or logs. Responses are cached in KV for the addon's cacheMaxAge (at
 * most ADDON_CACHE_MAX_S, ADDON_CACHE_DEFAULT_S when it sends none).
 */
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { fetchJson, HttpError } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { normalizeInfoHash } from "./infohash.ts";
import type { SourceFactory } from "./registry.ts";
import { readDisplaySize, sizeFields, type DisplaySize } from "./size.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const STREMIO_ADDON_CACHE_PREFIX = "addon:";

export const ADDON_DEFAULT_TIMEOUT_MS = 8_000;
export const ADDON_CACHE_DEFAULT_S = 30 * 60;
export const ADDON_CACHE_MAX_S = 30 * 60;

export interface AddonStream {
  name?: unknown;
  title?: unknown;
  description?: unknown;
  infoHash?: unknown;
  fileIdx?: unknown;
  url?: unknown;
  behaviorHints?: { filename?: unknown; videoSize?: unknown } | null;
}

interface AddonResponse {
  streams?: unknown;
  cacheMaxAge?: unknown;
}

/** "https://x/abc/manifest.json" → "https://x/abc"; throws on a non-http(s) URL */
export function addonBase(url: string): string {
  const u = new URL(url.trim());
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("not an http(s) URL");
  u.search = "";
  u.hash = "";
  return u
    .toString()
    .replace(/\/manifest\.json$/i, "")
    .replace(/\/+$/, "");
}

export function addonStreamId(req: MediaRequest, meta: MediaMeta | null): string {
  const imdb = req.imdbId ?? meta?.imdbId;
  if (!imdb) return req.rawId;
  if (req.type === "series" && req.season !== null && req.episode !== null) {
    return `${imdb}:${req.season}:${req.episode}`;
  }
  return imdb;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** the first "12.3 GB" style size in the text (the 💾 field when there is one), with its margin */
export function parseDisplaySize(text: string): DisplaySize | null {
  // the 💾 marker, when present, labels the size
  const marked = /💾\s*(\d+(?:[.,]\d+)?)\s*([kmgt]i?b)\b/i.exec(text);
  const m = marked ?? /(\d+(?:[.,]\d+)?)\s*([kmgt]i?b)\b/i.exec(text);
  return m ? readDisplaySize(m[1] ?? "", m[2] ?? "") : null;
}

/** parseDisplaySize's byte count */
export function parseSize(text: string): number | null {
  return parseDisplaySize(text)?.bytes ?? null;
}

export function parseSeeders(text: string): number | null {
  const m =
    /(?:👤|🌱|👥|⬆️|⬆)\s*(\d+)/u.exec(text) ??
    /\b(?:seeders?|seeds?|peers?|S)\s*[:=]\s*(\d+)/i.exec(text) ??
    /\b(\d+)\s*(?:seeders?|seeds?|peers?)\b/i.exec(text);
  return m ? Number(m[1]) : null;
}

export function parseTracker(text: string): string | null {
  const m =
    /(?:⚙️|⚙|🔗|🌐)\s*([^\n|💾👤🌱]+)/u.exec(text) ??
    /\b(?:source|tracker|indexer|provider)\s*[:=]\s*([^\n|]+)/i.exec(text);
  const name = m?.[1]?.trim();
  return name ? name.slice(0, 40) : null;
}

const RELEASE_HINTS =
  /(2160p|1440p|1080p|720p|576p|480p|\b4k\b|x26[45]|h\.?26[45]|hevc|av1|web-?dl|web-?rip|blu-?ray|remux|hdtv|\bS\d{1,2}E\d{1,3}\b|\bS\d{1,2}\b)/gi;

function releaseScore(line: string): number {
  const hints = line.match(RELEASE_HINTS)?.length ?? 0;
  const dotted = (line.match(/\./g)?.length ?? 0) >= 3 ? 1 : 0;
  return hints * 2 + dotted;
}

/** the line that looks most like a release name (first wins ties) */
export function releaseName(s: AddonStream): string | null {
  const lines = [str(s.title), str(s.description), str(s.behaviorHints?.filename)]
    .flatMap((t) => t.split("\n"))
    .map((l) =>
      l
        .replace(/[\p{Extended_Pictographic}️]/gu, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((l) => l.length >= 3);
  let best: string | null = null;
  let bestScore = 0;
  for (const l of lines) {
    const score = releaseScore(l);
    if (best === null || score > bestScore) {
      best = l;
      bestScore = score;
    }
  }
  return best;
}

export function mapAddonStream(s: AddonStream, fallbackOrigin: string): SourceResult | null {
  const infoHash = normalizeInfoHash(str(s.infoHash));
  if (!infoHash) return null;
  const title = releaseName(s);
  if (!title) return null;
  const text = [str(s.name), str(s.title), str(s.description)].join("\n");
  const hinted = s.behaviorHints?.videoSize;
  const fileIdx = s.fileIdx;
  return {
    infoHash,
    title,
    // videoSize is an exact byte count; a size read from the text is rounded
    ...(typeof hinted === "number" && hinted > 0
      ? { sizeBytes: hinted }
      : sizeFields(parseDisplaySize(text))),
    seeders: parseSeeders(text),
    origin: parseTracker(text) ?? fallbackOrigin,
    magnet: null,
    downloadUrl: null,
    fileIdx:
      typeof fileIdx === "number" && Number.isInteger(fileIdx) && fileIdx >= 0 ? fileIdx : null,
  };
}

function cacheTtl(maxAge: unknown): number {
  if (typeof maxAge !== "number" || !Number.isFinite(maxAge)) return ADDON_CACHE_DEFAULT_S;
  return Math.min(Math.max(0, Math.floor(maxAge)), ADDON_CACHE_MAX_S);
}

export const createStremioAddonSource: SourceFactory<"stremio-addon"> = (
  config,
  secret,
  ctx,
  spec,
) => {
  const label = spec.name;
  return {
    id: spec.id,
    async search(meta, req, signal) {
      if (!secret) throw new Error(`${label}: no addon URL configured`);
      let base: string;
      try {
        base = addonBase(secret);
      } catch {
        throw new Error(`${label}: the addon URL is not valid`);
      }
      const id = addonStreamId(req, meta);
      const url = `${base}/stream/${req.type}/${encodeURIComponent(id)}.json`;
      const key = `${STREMIO_ADDON_CACHE_PREFIX}${(await sha256Hex(url)).slice(0, 40)}`;
      let body = await ctx.cache.get<AddonResponse>(key, { results: true });
      if (!body) {
        body = await fetchJson<AddonResponse>(url, {
          fetch: ctx.fetch,
          signal,
          timeoutMs: config.timeoutMs ?? ADDON_DEFAULT_TIMEOUT_MS,
          retries: 1,
          label,
          secrets: [secret, base],
        }).catch((err: unknown) => {
          if (err instanceof HttpError && err.status === 404) return { streams: [] };
          throw err;
        });
        const ttl = cacheTtl(body?.cacheMaxAge);
        if (body && ttl > 0) await ctx.cache.put(key, { streams: body.streams }, ttl);
      }
      const streams = Array.isArray(body?.streams) ? (body.streams as AddonStream[]) : [];
      return streams
        .map((s) => (s && typeof s === "object" ? mapAddonStream(s, label) : null))
        .filter((r): r is SourceResult => r !== null);
    },
  };
};
