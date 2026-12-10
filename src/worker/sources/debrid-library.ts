/**
 * Debrid library source: what the playing addon's own debrid account already holds
 * (TorBox mylist / Real-Debrid torrents), so it plays at once. Only finished downloads are
 * offered. The list is cached briefly (LIBRARY_CACHE_S) per account; items are pre-matched
 * by title here and precisely (season / episode / year) by the engine afterwards.
 */
import type { DebridProviderId } from "@shared/api.ts";
import type { MediaMeta, ResolveErrorCode, SourceCache, SourceResult } from "../core/types.ts";
import { isVideoName, toDebridError } from "../debrid/common.ts";
import { RD_BASE, readRealDebridError } from "../debrid/realdebrid.ts";
import { readTorboxError } from "../debrid/torbox-api.ts";
import { TORBOX_BASE } from "../debrid/torbox.ts";
import { fetchJson, HttpError, type HttpOptions } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { normalizeInfoHash } from "./infohash.ts";
import { normalizeTitle } from "./merge.ts";
import type { SourceFactory } from "./registry.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const LIBRARY_CACHE_PREFIX = "library:";

export const LIBRARY_CACHE_S = 120;
export const LIBRARY_DEFAULT_TIMEOUT_MS = 6_000;
/** Real-Debrid returns at most this many torrents per page; we read one page */
export const RD_LIBRARY_PAGE = 1000;
export const LIBRARY_ORIGIN = "library";

export interface LibraryItem {
  hash: string;
  name: string;
  size: number | null;
  /** when the torrent was added to the account (ISO 8601); absent/null = unknown */
  added?: string | null;
  /** Real-Debrid torrent id (for torrents/info); absent on TorBox and older cached listings */
  id?: string;
  /** video files in the torrent (TorBox lists files); absent = unknown */
  videos?: number;
  /** the largest video file's name, when files are listed */
  largestVideo?: string | null;
  /** the files are episodes: two or more, or the largest one, named like one (S01E02, 1x02, E02) */
  episodic?: boolean;
}

interface TorboxFile {
  name?: unknown;
  short_name?: unknown;
  size?: unknown;
  mimetype?: unknown;
}

interface TorboxItem {
  hash?: unknown;
  name?: unknown;
  size?: unknown;
  created_at?: unknown;
  files?: unknown;
  download_finished?: unknown;
  download_present?: unknown;
}

interface RdItem {
  id?: unknown;
  hash?: unknown;
  filename?: unknown;
  bytes?: unknown;
  added?: unknown;
  status?: unknown;
}

const num = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);

function date(v: unknown): string | null {
  const ms = typeof v === "string" ? Date.parse(v) : Number.NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function item(hash: unknown, name: unknown, size: unknown, added: unknown): LibraryItem | null {
  const h = normalizeInfoHash(typeof hash === "string" ? hash : null);
  if (!h || typeof name !== "string" || !name.trim()) return null;
  return { hash: h, name: name.trim(), size: num(size), added: date(added) };
}

const EPISODE_NAME = /\bS\d{1,2}\s?E\d{1,4}\b|\b\d{1,2}x\d{2,3}\b|\bE(?:p(?:isode)?)?\s?\d{2,4}\b/i;

/** a video file this small doesn't make a torrent a video by itself (intros, trailers) */
export const SMALL_VIDEO_BYTES = 100 * 1024 * 1024;

/**
 * A playable video file: by extension when the name has one (a game's ".bin" is not video
 * whatever its mime type says), else by mime type. Disc images (.iso) are not playable in
 * Stremio/Nuvio and are often not video at all.
 */
function isLibraryVideo(name: string, mimetype: unknown): boolean {
  if (/\.iso$/i.test(name)) return false;
  if (/\.[a-z0-9]{2,4}$/i.test(name)) return isVideoName(name);
  return typeof mimetype === "string" && mimetype.startsWith("video/");
}

/**
 * What a TorBox file list says about a torrent; {} when it has none. A torrent counts as
 * video only when its largest file is a video or video files make up most of its size; a
 * game or an installer with a few intro clips has videos: 0.
 */
export function videoFacts(
  files: unknown,
): Pick<LibraryItem, "videos" | "largestVideo" | "episodic"> {
  if (!Array.isArray(files)) return {};
  const all = (files as TorboxFile[]).map((f) => {
    const name =
      typeof f.short_name === "string" ? f.short_name : typeof f.name === "string" ? f.name : "";
    return {
      name,
      size: typeof f.size === "number" && f.size > 0 ? f.size : 0,
      video: name !== "" && isLibraryVideo(name, f.mimetype),
    };
  });
  const videos = all.filter((f) => f.video);
  const largestOf = <T extends { size: number }>(list: T[]) =>
    list.reduce<T | null>((best, f) => (!best || f.size > best.size ? f : best), null);
  const total = all.reduce((n, f) => n + f.size, 0);
  const videoBytes = videos.reduce((n, f) => n + f.size, 0);
  const isVideo =
    videos.length > 0 &&
    (total === 0 ||
      largestOf(all)?.video === true ||
      (videoBytes * 2 > total && videos.some((f) => f.size >= SMALL_VIDEO_BYTES)));
  if (!isVideo) return { videos: 0, largestVideo: null, episodic: false };
  const largest = largestOf(videos);
  return {
    videos: videos.length,
    largestVideo: largest ? (largest.name.split("/").pop() ?? largest.name) : null,
    episodic:
      videos.filter((f) => EPISODE_NAME.test(f.name)).length >= 2 ||
      (largest !== null && EPISODE_NAME.test(largest.name)),
  };
}

const LIBRARY_ACCOUNT_CODES: ReadonlySet<ResolveErrorCode> = new Set(["auth", "subscription"]);

/**
 * The account behind a library read is unusable (key rejected, plan expired): rethrown as a
 * DebridError so the stream list can say so (routes/status.ts). Other failures keep their
 * own error and only cost the library's results.
 */
function accountProblem(provider: DebridProviderId, apiKey: string, err: unknown): unknown {
  if (!(err instanceof HttpError) || err.kind !== "status") return err;
  const read = provider === "torbox" ? readTorboxError : readRealDebridError;
  const classified = toDebridError(provider, err, apiKey, read);
  return LIBRARY_ACCOUNT_CODES.has(classified.code) ? classified : err;
}

export async function fetchLibrary(
  provider: DebridProviderId,
  apiKey: string,
  opts: HttpOptions,
): Promise<LibraryItem[]> {
  try {
    return await readLibrary(provider, apiKey, opts);
  } catch (err) {
    throw accountProblem(provider, apiKey, err);
  }
}

async function readLibrary(
  provider: DebridProviderId,
  apiKey: string,
  opts: HttpOptions,
): Promise<LibraryItem[]> {
  const http: HttpOptions = {
    ...opts,
    headers: { Authorization: `Bearer ${apiKey}` },
    secrets: [apiKey],
    retries: 1,
  };
  if (provider === "torbox") {
    const body = await fetchJson<{ data?: unknown }>(`${TORBOX_BASE}/torrents/mylist`, {
      ...http,
      label: "TorBox library",
    });
    const list = Array.isArray(body?.data) ? (body.data as TorboxItem[]) : [];
    return list
      .filter((t) => t.download_finished === true && t.download_present === true)
      .map((t) => {
        const i = item(t.hash, t.name, t.size, t.created_at);
        return i && { ...i, ...videoFacts(t.files) };
      })
      .filter((i): i is LibraryItem => i !== null);
  }
  const list = await fetchJson<unknown>(`${RD_BASE}/torrents?limit=${RD_LIBRARY_PAGE}`, {
    ...http,
    label: "Real-Debrid library",
  });
  return (Array.isArray(list) ? (list as RdItem[]) : [])
    .filter((t) => t.status === "downloaded")
    .map((t) => {
      const i = item(t.hash, t.filename, t.bytes, t.added);
      return i && typeof t.id === "string" && /^\w{1,40}$/.test(t.id) ? { ...i, id: t.id } : i;
    })
    .filter((i): i is LibraryItem => i !== null);
}

/** cheap pre-match: the item's name contains the title or an alias (normalised) */
export function titleMatches(name: string, meta: MediaMeta): boolean {
  const n = ` ${normalizeTitle(name)} `;
  return [meta.title, ...meta.aliases]
    .map(normalizeTitle)
    .filter((t) => t.length >= 2)
    .some((t) => n.includes(` ${t} `));
}

/** cache key of an account's listing (by a hash of the key, never the key itself) */
export async function libraryCacheKey(provider: DebridProviderId, apiKey: string): Promise<string> {
  return `${LIBRARY_CACHE_PREFIX}${provider}:${(await sha256Hex(apiKey)).slice(0, 32)}`;
}

/**
 * The account's finished torrents, from the LIBRARY_CACHE_S cache or the provider. The
 * stream source and the library catalog (src/worker/library) share the cache entry.
 */
export async function loadLibrary(
  account: { provider: DebridProviderId; apiKey: string },
  cache: SourceCache,
  opts: HttpOptions,
): Promise<LibraryItem[]> {
  const key = await libraryCacheKey(account.provider, account.apiKey);
  const cached = await cache.get<LibraryItem[]>(key, { results: true });
  if (cached) return cached;
  const items = await fetchLibrary(account.provider, account.apiKey, opts);
  await cache.put(key, items, LIBRARY_CACHE_S);
  return items;
}

export const createDebridLibrarySource: SourceFactory<"debrid-library"> = (
  config,
  _secret,
  ctx,
  spec,
) => ({
  id: spec.id,
  async search(meta, _req, signal) {
    const account = ctx.debrid;
    if (!account) return [];
    const items = await loadLibrary(account, ctx.cache, {
      fetch: ctx.fetch,
      signal,
      timeoutMs: config.timeoutMs ?? LIBRARY_DEFAULT_TIMEOUT_MS,
    });
    // every hash the account holds, for the debrid tier (an indexer result whose library
    // name didn't pass the title pre-match still ranks as in the library)
    for (const i of items) ctx.libraryHashes?.add(i.hash);
    return (
      items
        // a torrent with no video file (an ISO, a game) is never a stream
        .filter((i) => i.videos !== 0 && titleMatches(i.name, meta))
        .map((i): SourceResult => ({
          infoHash: i.hash,
          title: i.name,
          sizeBytes: i.size,
          seeders: null,
          origin: LIBRARY_ORIGIN,
          magnet: null,
          downloadUrl: null,
        }))
    );
  },
});
