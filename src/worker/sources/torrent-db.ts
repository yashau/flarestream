/**
 * A shared torrent hash database server: hashes that other addon instances saw (DHT crawls,
 * debrid caches, indexers), keyed by Stremio id. Read without an account:
 *   GET {url}/v0/torrents?sid=<id>
 *   → {data: {items: [{hash, name, size (-1 = unknown), seeders (0 = also unknown), leechers,
 *      indexer, src, category ("movie" | "series"), private, files: [{p (path), n (name),
 *      i (file index, -1 = unknown), s (size), sid ("tt…", "tt…:S:E", "*" = no match)}]}],
 *      total_items}}
 *   errors: non-2xx with {error: {...}} (400 for a missing or unsupported sid).
 * `name` can be a placeholder ("noname", "Magnet"); a file name stands in for it then.
 * The episode form of the id ("tt…:1:2") is answered too slowly to use (minutes for a long
 * show), so a series is asked once by its show id, the whole list cached for every episode,
 * and each episode keeps the torrents whose files name it (with that file's index) plus
 * those whose files name no episode and whose titles may hold it; torrents known to hold
 * only other episodes are dropped. One request per search, none while cached.
 */
import { defaultSourceTimeoutMs } from "@shared/sources.ts";
import type { MediaMeta, SourceResult } from "../core/types.ts";
import { coversEpisode, isSeriesRelease } from "../engine/match.ts";
import { parseRelease } from "../engine/title.ts";
import { fetchJson } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { PUBLIC_SOURCE_USER_AGENT, sourceCooldown } from "./cooldown.ts";
import { normalizeInfoHash } from "./infohash.ts";
import type { SourceFactory } from "./registry.ts";
import { uniqueByHash } from "./unique.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const TORRENT_DB_CACHE_PREFIX = "torrent-db:v1:";

/** answers are cached this long */
export const TORRENT_DB_CACHE_TTL_S = 15 * 60;
const ORIGIN = "TorrentDB";
/** torrent names that say nothing (a file name is used instead) */
const PLACEHOLDER_NAME = /^(?:noname|magnet|invalid magnet|unknown)?$/i;

export interface TorrentDbFile {
  p?: string | null;
  n?: string | null;
  i?: number | null;
  s?: number | null;
  sid?: string | null;
}

export interface TorrentDbItem {
  hash?: string | null;
  name?: string | null;
  size?: number | null;
  seeders?: number | null;
  files?: TorrentDbFile[] | null;
}

interface TorrentDbAnswer {
  data?: { items?: TorrentDbItem[] | null } | null;
}

/** one torrent of a cached list: the result plus the episodes its files name */
export interface TorrentDbEntry {
  result: SourceResult;
  /** "S:E" → file index (-1 = unknown) for every file whose id names an episode */
  episodes: Record<string, number>;
}

const positive = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null;

const fileIndex = (f: TorrentDbFile): number =>
  typeof f.i === "number" && Number.isInteger(f.i) && f.i >= 0 ? f.i : -1;

function fileName(f: TorrentDbFile): string {
  const name = f.n?.trim() || f.p?.split("/").pop()?.trim() || "";
  return name.replace(/\s+/g, " ");
}

/** the item's name, or for a placeholder the first named file of `preferred`, else the largest file */
function releaseTitle(item: TorrentDbItem, preferred: readonly TorrentDbFile[]): string | null {
  const name = item.name?.replace(/\s+/g, " ").trim() ?? "";
  if (!PLACEHOLDER_NAME.test(name)) return name;
  const files = item.files ?? [];
  const named = preferred.find((f) => fileName(f));
  if (named) return fileName(named);
  const largest = [...files]
    .filter((f) => fileName(f))
    .sort((a, b) => (positive(b.s) ?? 0) - (positive(a.s) ?? 0))[0];
  return largest ? fileName(largest) : null;
}

/** the index of the one file with this id, when there is exactly one and its index is known */
function onlyIndex(files: readonly TorrentDbFile[]): number | null {
  const [only, ...rest] = files;
  if (!only || rest.length > 0) return null;
  const i = fileIndex(only);
  return i >= 0 ? i : null;
}

/**
 * Items → entries for the requested IMDb id (lowercase "tt…"). Items without a valid hash or
 * any usable name are dropped. A film's result carries the index of its file when exactly
 * one file is tagged with the film's id.
 */
export function mapTorrentDbItems(
  items: readonly TorrentDbItem[],
  imdbId: string,
): TorrentDbEntry[] {
  const out: TorrentDbEntry[] = [];
  const prefix = `${imdbId}:`;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const infoHash = normalizeInfoHash(item.hash);
    if (!infoHash) continue;
    const files = Array.isArray(item.files) ? item.files : [];
    const own = files.filter((f) => f.sid?.toLowerCase() === imdbId);
    const episodes: Record<string, number> = {};
    for (const f of files) {
      const sid = f.sid?.toLowerCase() ?? "";
      if (!sid.startsWith(prefix)) continue;
      const m = /^(\d+):(\d+)$/.exec(sid.slice(prefix.length));
      if (!m) continue;
      const key = `${Number(m[1])}:${Number(m[2])}`;
      // two files for one episode: the index is not known
      episodes[key] = key in episodes ? -1 : fileIndex(f);
    }
    const title = releaseTitle(item, own);
    if (!title) continue;
    const onlyFile = files.length === 1 ? files[0] : undefined;
    const fileIdx = onlyIndex(own);
    out.push({
      result: {
        infoHash,
        title,
        sizeBytes: positive(item.size) ?? positive(onlyFile?.s),
        // the database stores 0 when it never saw a seed count
        seeders: positive(item.seeders),
        origin: ORIGIN,
        magnet: null,
        downloadUrl: null,
        ...(fileIdx !== null ? { fileIdx } : {}),
      },
      episodes,
    });
  }
  return out;
}

/**
 * The entries for one episode: those whose files name it (with that file's index when
 * known), and those whose files name no episode at all (no files, or files not matched to
 * one) unless their title names other seasons or episodes only (the engine's own coverage
 * check, so nothing it would keep is lost). Entries whose files name only other episodes
 * are dropped. A long show lists well over a thousand torrents, mostly other episodes.
 */
export function selectTorrentDbEpisode(
  entries: readonly TorrentDbEntry[],
  season: number,
  episode: number,
  meta: Pick<MediaMeta, "absoluteEpisode" | "airDate"> = {},
): SourceResult[] {
  const key = `${season}:${episode}`;
  const out: SourceResult[] = [];
  for (const { result, episodes } of entries) {
    const idx = episodes[key];
    if (idx !== undefined) {
      const { fileIdx: _f, ...rest } = result;
      out.push(idx >= 0 ? { ...rest, fileIdx: idx } : rest);
    } else if (Object.keys(episodes).length === 0) {
      const parsed = parseRelease(result.title);
      const covers =
        !isSeriesRelease(parsed) ||
        coversEpisode(parsed, season, episode, meta.absoluteEpisode, meta.airDate);
      if (covers) out.push(result);
    }
  }
  return out;
}

/** Registry factory (see registry.ts); no secret. */
export const createTorrentDbSource: SourceFactory<"torrent-db"> = (config, _secret, ctx, spec) => {
  const base = config.url.trim().replace(/\/+$/, "");
  const host = new URL(base).host;
  // a show's whole list is large: the default is the longest allowed
  const timeoutMs = config.timeoutMs ?? defaultSourceTimeoutMs("torrent-db");
  const cooldown = sourceCooldown(ctx, spec.name, host);

  /** the entries for an IMDb id (a film, or a whole show), cached */
  async function list(imdbId: string, signal: AbortSignal): Promise<TorrentDbEntry[]> {
    const key = `${TORRENT_DB_CACHE_PREFIX}${(await sha256Hex(`${base}|${imdbId}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<TorrentDbEntry[]>(key, { results: true });
    if (cached) return cached;
    const url = new URL(`${base}/v0/torrents`);
    url.searchParams.set("sid", imdbId);
    const answer = await cooldown.run(() =>
      fetchJson<TorrentDbAnswer | null>(url.toString(), {
        headers: { "user-agent": PUBLIC_SOURCE_USER_AGENT },
        fetch: ctx.fetch,
        signal,
        timeoutMs,
        retries: 0,
        label: spec.name,
      }),
    );
    const items = answer && typeof answer === "object" ? answer.data?.items : undefined;
    if (!Array.isArray(items)) throw new Error(`${spec.name}: ${host} sent an odd answer`);
    const entries = mapTorrentDbItems(items, imdbId);
    await ctx.cache.put(key, entries, TORRENT_DB_CACHE_TTL_S);
    return entries;
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const imdb = (req.imdbId ?? meta.imdbId)?.trim().toLowerCase();
      if (!imdb || !/^tt\d+$/.test(imdb)) return [];
      if (req.type === "series") {
        if (req.season === null || req.episode === null) return [];
        const entries = await list(imdb, signal);
        return uniqueByHash(selectTorrentDbEpisode(entries, req.season, req.episode, meta));
      }
      return uniqueByHash((await list(imdb, signal)).map((e) => e.result));
    },
  };
};
